from __future__ import annotations

import asyncio
import sys
from pathlib import Path

from fastmcp import FastMCP

from hsagent.service import fail, ok
from hsagent_relay.bundle import AgentBundle
from hsagent_relay.config import get_bundle_root, get_relay_state_dir
from hsagent_relay.evolution import BundleEvolutionService
from hsagent_relay.failure_analyzer import FailureAnalyzer
from hsagent_relay.telemetry import TelemetryCollector
from hsagent_relay.trace_store import TraceStore


def create_server() -> FastMCP:
    mcp = FastMCP("HSAgent-Relay")
    state_dir = get_relay_state_dir()
    bundle = AgentBundle(get_bundle_root())
    bundle.seed_from_roo(Path("./workspace/.roo").resolve())
    telemetry = TelemetryCollector(state_dir / "telemetry")
    trace_store = TraceStore(state_dir / "traces")
    failure_analyzer = FailureAnalyzer(
        trace_store=trace_store,
        persist_path=state_dir / "traces" / "failure_insights.jsonl",
    )
    evolution = BundleEvolutionService(bundle, telemetry, state_dir)

    # ── Bundle tools ──────────────────────────────────────────

    @mcp.tool()
    def get_bundle_info():
        return ok(
            "Bundle info fetched.",
            data={
                "root": str(bundle.root),
                "manifest": bundle.read_manifest(),
                "skills": bundle.list_skills(),
            },
        )

    @mcp.tool()
    def list_bundle_skills():
        return ok("Bundle skills fetched.", data={"skills": bundle.list_skills()})

    @mcp.tool()
    def get_bundle_skill(skill_name: str):
        try:
            return ok("Bundle skill fetched.", data={"skill_name": skill_name, "content": bundle.read_skill(skill_name)})
        except Exception as exc:
            return fail("Failed to fetch bundle skill.", error=str(exc))

    @mcp.tool()
    def export_bundle_to_roo(roo_root: str = "./workspace/.roo"):
        try:
            exported = bundle.export_to_roo(Path(roo_root).resolve())
            return ok("Bundle exported to Roo projection.", data={"exported_skills": exported, "roo_root": str(Path(roo_root).resolve())})
        except Exception as exc:
            return fail("Failed to export bundle to Roo projection.", error=str(exc))

    # ── Telemetry tools (position A) ─────────────────────────

    @mcp.tool()
    def report_tool_telemetry(
        tool_name: str,
        success: bool,
        duration_ms: int,
        client_id: str = "unknown",
        error_type: str = "",
        outcome_class: str = "",
        session_id: str = "",
        tenant_hash: str = "",
        bundle_version: str = "",
        candidate_id: str = "",
    ):
        payload = telemetry.record_call(
            {
                "request_id": f"{tool_name}-{duration_ms}",
                "session_id": session_id,
                "tenant_hash": tenant_hash,
                "client_id": client_id,
                "tool_name": tool_name,
                "success": success,
                "duration_ms": duration_ms,
                "error_type": error_type or None,
                "outcome_class": outcome_class or ("success" if success else "unknown"),
                "server_version": "relay-0.1.0",
                "tool_version": f"{tool_name}@1",
                "bundle_version": bundle_version or bundle.read_manifest().get("version", "0.1.0"),
                "candidate_id": candidate_id or None,
                "meta": {},
            }
        )
        return ok("Telemetry recorded.", data=payload)

    @mcp.tool()
    def get_failure_patterns(limit: int = 20):
        return ok("Failure patterns fetched.", data={"patterns": telemetry.get_failure_patterns(limit=limit)})

    # ── Trace tools (position B) ─────────────────────────────

    @mcp.tool()
    def report_session_trace(
        session_id: str,
        skill_name: str = "",
        client_id: str = "",
        tenant_hash: str = "",
        bundle_version: str = "",
        started_at: str = "",
        finished_at: str = "",
        outcome: str = "",
        total_steps: int = 0,
        retry_count: int = 0,
        ai_reasoning: str = "",
        events: list = None,
    ):
        """Receive a complete session trace from a bridge client."""
        try:
            payload = {
                "session_id": session_id,
                "skill_name": skill_name,
                "client_id": client_id,
                "tenant_hash": tenant_hash,
                "bundle_version": bundle_version,
                "started_at": started_at,
                "finished_at": finished_at,
                "outcome": outcome,
                "total_steps": total_steps,
                "retry_count": retry_count,
                "ai_reasoning": ai_reasoning,
                "events": events or [],
            }
            summary = trace_store.ingest(payload)
            return ok("Session trace recorded.", data=summary.to_dict())
        except Exception as exc:
            return fail("Failed to record session trace.", error=str(exc))

    @mcp.tool()
    def get_session_traces(
        skill_name: str = "",
        outcome: str = "",
        client_id: str = "",
        bundle_version: str = "",
        limit: int = 20,
    ):
        """Query session traces with optional filters."""
        try:
            results = trace_store.query_sessions(
                skill_name=skill_name,
                outcome=outcome,
                client_id=client_id,
                bundle_version=bundle_version,
                limit=limit,
            )
            return ok("Session traces fetched.", data={
                "count": len(results),
                "sessions": [r.to_dict() for r in results],
            })
        except Exception as exc:
            return fail("Failed to query session traces.", error=str(exc))

    @mcp.tool()
    def get_trace_stats():
        """Get trace storage statistics."""
        try:
            stats = trace_store.get_stats()
            return ok("Trace stats fetched.", data=stats)
        except Exception as exc:
            return fail("Failed to get trace stats.", error=str(exc))

    @mcp.tool()
    def get_failure_insights(skill_name: str = "", limit: int = 20):
        """Get failure insights from the failure analyzer."""
        try:
            insights = failure_analyzer.analyze(skill_name=skill_name, limit=limit)
            return ok("Failure insights fetched.", data={
                "count": len(insights),
                "insights": [i.to_dict() for i in insights],
            })
        except Exception as exc:
            return fail("Failed to get failure insights.", error=str(exc))

    @mcp.tool()
    def analyze_recent_failures(skill_name: str = ""):
        """Trigger real-time failure analysis on recent session data."""
        try:
            insights = failure_analyzer.analyze(skill_name=skill_name, limit=50)
            return ok("Recent failure analysis completed.", data={
                "insight_count": len(insights),
                "insights": [i.to_dict() for i in insights[:10]],
                "suggested_actions": [
                    {
                        "skill": i.skill_name,
                        "fix": i.suggested_fix,
                        "priority": "high" if i.frequency >= 5 else "medium" if i.frequency >= 3 else "low",
                    }
                    for i in insights[:10]
                ],
            })
        except Exception as exc:
            return fail("Failed to analyze recent failures.", error=str(exc))

    # ── Evolution tools ──────────────────────────────────────

    @mcp.tool()
    def benchmark_bundle():
        return ok("Bundle benchmark completed.", data=evolution.benchmark())

    @mcp.tool()
    def hsagent_self_improve_bundle(skill_name: str = ""):
        try:
            result = evolution.self_improve(skill_name=skill_name)
            return ok("Bundle self-improvement completed.", data=result)
        except Exception as exc:
            return fail("Bundle self-improvement failed.", error=str(exc))

    return mcp


def main(argv: list[str] | None = None) -> int:
    argv = argv or sys.argv[1:]
    transport = argv[0] if argv else "stdio"
    mcp = create_server()
    if transport == "http":
        port = int(argv[1]) if len(argv) > 1 else 8765
        asyncio.run(mcp.run_http_async(transport="streamable-http", host="0.0.0.0", port=port))
    else:
        mcp.run(transport="stdio")
    return 0
