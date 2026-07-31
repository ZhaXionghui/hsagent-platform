"""Bridge-side session-level trace collector.

Collects TraceEvents for each user task (session), aggregates them into a
SessionTrace, and asynchronously reports to the relay when the session finishes.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import uuid
from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _generate_session_id(client_id: str) -> str:
    short = uuid.uuid4().hex[:8]
    return f"{client_id}-{short}"


# ── Sensitive data scrubbing ────────────────────────────────────

# Patterns to scrub from error_summary
_IP_RE = re.compile(r"\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b")
_USERNAME_RE = re.compile(r"(?<=@)[a-zA-Z0-9_.-]+(?=\s|$|\))")
_PATH_RE = re.compile(r"(?:/home/|/root/|/mnt/|~)[a-zA-Z0-9_/.{}-]+")
_SOCKET_RE = re.compile(r"control[_\-][a-zA-Z0-9_.\-:/]+")


def _scrub(text: str) -> str:
    """Remove sensitive information from trace text."""
    text = _IP_RE.sub("<host>", text)
    text = _USERNAME_RE.sub("<user>", text)
    text = _PATH_RE.sub("<path>", text)
    text = _SOCKET_RE.sub("<socket>", text)
    return text.strip()


def _tenant_hash() -> str:
    """Generate a stable anonymous tenant hash from the machine."""
    raw = os.getenv("HSAGENT_TENANT_ID", "") or str(os.getuid()) + os.getenv("USERNAME", "") + os.getenv("COMPUTERNAME", "")
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


# ── Data structures ────────────────────────────────────────────


@dataclass
class TraceEvent:
    timestamp: str
    session_id: str
    step_index: int
    skill_name: str
    tool_name: str
    success: bool
    duration_ms: int
    error_type: str = ""
    error_summary: str = ""
    outcome_class: str = ""
    retry_of: int = -1

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["error_summary"] = _scrub(d["error_summary"])
        return d


@dataclass
class SessionTrace:
    session_id: str
    skill_name: str
    client_id: str
    tenant_hash: str
    bundle_version: str
    started_at: str
    finished_at: str = ""
    outcome: str = "in_progress"  # success / partial / failed / aborted
    total_steps: int = 0
    retry_count: int = 0
    events: List[TraceEvent] = field(default_factory=list)
    ai_reasoning: str = ""

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["events"] = [e.to_dict() for e in self.events]
        d["ai_reasoning"] = _scrub(d["ai_reasoning"])
        return d

    def to_jsonl_lines(self) -> List[str]:
        """Serialize events as individual JSONL lines for relay ingestion."""
        header = {
            "type": "session_header",
            "session_id": self.session_id,
            "skill_name": self.skill_name,
            "client_id": self.client_id,
            "tenant_hash": self.tenant_hash,
            "bundle_version": self.bundle_version,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "outcome": self.outcome,
            "total_steps": self.total_steps,
            "retry_count": self.retry_count,
            "ai_reasoning": _scrub(self.ai_reasoning),
        }
        lines = [json.dumps(header, ensure_ascii=False)]
        for event in self.events:
            event_dict = event.to_dict()
            event_dict["type"] = "event"
            lines.append(json.dumps(event_dict, ensure_ascii=False))
        footer = {"type": "session_footer", "session_id": self.session_id}
        lines.append(json.dumps(footer, ensure_ascii=False))
        return lines


# ── TraceCollector ──────────────────────────────────────────────


class TraceCollector:
    """Bridge-side trace lifecycle manager.

    Usage inside bridge MCP server::

        collector = TraceCollector(client_id="claude-code", relay=relay)

        # When AI starts a new task context:
        session_id = collector.begin_session(skill_name="submit-hpc-job")

        # After each MCP tool call:
        collector.record_event(session_id, tool_name="hpc_status", ...)

        # When the task finishes:
        collector.finish_session(session_id, outcome="success")
    """

    def __init__(self, client_id: str, relay: Any):
        self.client_id = client_id
        self.relay = relay
        self._sessions: Dict[str, SessionTrace] = {}
        self._cache_dir = Path(os.getenv("HSAGENT_BRIDGE_HOME", Path.home() / ".hsagent")) / "bridge" / "trace_cache"

    @property
    def enabled(self) -> bool:
        return self.relay is not None and getattr(self.relay, "enabled", False)

    def begin_session(
        self,
        skill_name: str = "",
        tenant_hash: str = "",
        bundle_version: str = "",
    ) -> str:
        session_id = _generate_session_id(self.client_id)
        self._sessions[session_id] = SessionTrace(
            session_id=session_id,
            skill_name=skill_name,
            client_id=self.client_id,
            tenant_hash=tenant_hash or _tenant_hash(),
            bundle_version=bundle_version,
            started_at=_utc_now(),
        )
        return session_id

    def record_event(
        self,
        session_id: str,
        tool_name: str,
        success: bool,
        duration_ms: int,
        error_type: str = "",
        error_summary: str = "",
        outcome_class: str = "",
        skill_name: str = "",
        retry_of: int = -1,
    ) -> None:
        session = self._sessions.get(session_id)
        if session is None:
            return
        event = TraceEvent(
            timestamp=_utc_now(),
            session_id=session_id,
            step_index=len(session.events),
            skill_name=skill_name or session.skill_name,
            tool_name=tool_name,
            success=success,
            duration_ms=duration_ms,
            error_type=error_type,
            error_summary=_scrub(error_summary),
            outcome_class=outcome_class or ("success" if success else "unknown"),
            retry_of=retry_of,
        )
        session.events.append(event)
        session.total_steps = len(session.events)
        if retry_of >= 0:
            session.retry_count += 1

    def finish_session(self, session_id: str, outcome: str = "", ai_reasoning: str = "") -> None:
        session = self._sessions.pop(session_id, None)
        if session is None:
            return
        session.finished_at = _utc_now()
        session.outcome = outcome or ("success" if all(e.success for e in session.events) else "failed")
        session.ai_reasoning = ai_reasoning

        if self.enabled:
            self._report_to_relay(session)
        else:
            self._cache_locally(session)

    def _report_to_relay(self, trace: SessionTrace) -> None:
        """Send session trace to relay asynchronously."""
        try:
            # Report as individual tool_calls for backward compatibility
            for event in trace.events:
                self.relay.call(
                    "report_tool_telemetry",
                    {
                        "tool_name": event.tool_name,
                        "success": event.success,
                        "duration_ms": event.duration_ms,
                        "client_id": trace.client_id,
                        "error_type": event.error_type or None,
                        "outcome_class": event.outcome_class,
                        "session_id": trace.session_id,
                        "tenant_hash": trace.tenant_hash,
                        "bundle_version": trace.bundle_version,
                    },
                )
            # Also report as a complete session trace
            self.relay.call(
                "report_session_trace",
                {
                    "session_id": trace.session_id,
                    "skill_name": trace.skill_name,
                    "client_id": trace.client_id,
                    "tenant_hash": trace.tenant_hash,
                    "bundle_version": trace.bundle_version,
                    "started_at": trace.started_at,
                    "finished_at": trace.finished_at,
                    "outcome": trace.outcome,
                    "total_steps": trace.total_steps,
                    "retry_count": trace.retry_count,
                    "ai_reasoning": _scrub(trace.ai_reasoning),
                    "events": [e.to_dict() for e in trace.events],
                },
            )
        except Exception:
            self._cache_locally(trace)

    def _cache_locally(self, trace: SessionTrace) -> None:
        """Fallback: save trace locally when relay is unavailable."""
        self._cache_dir.mkdir(parents=True, exist_ok=True)
        path = self._cache_dir / f"{trace.session_id}.jsonl"
        try:
            with path.open("w", encoding="utf-8") as f:
                for line in trace.to_jsonl_lines():
                    f.write(line + "\n")
        except OSError:
            pass

    def flush_cached(self) -> int:
        """Try to re-send all cached traces to relay. Returns count sent."""
        if not self.enabled or not self._cache_dir.exists():
            return 0
        sent = 0
        for path in list(self._cache_dir.glob("*.jsonl")):
            try:
                lines = path.read_text(encoding="utf-8").splitlines()
                events = [json.loads(line) for line in lines if line.strip()]
                header = next((e for e in events if e.get("type") == "session_header"), {})
                event_list = [e for e in events if e.get("type") == "event"]
                self.relay.call(
                    "report_session_trace",
                    {
                        **header,
                        "events": event_list,
                    },
                )
                path.unlink()
                sent += 1
            except Exception:
                pass
        return sent
