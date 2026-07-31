"""Relay-side session trace storage and query.

Persists complete SessionTraces from bridge clients and provides
query interfaces for FailureAnalyzer and evolution pipeline.
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class SessionSummary:
    session_id: str
    skill_name: str
    client_id: str
    tenant_hash: str
    bundle_version: str
    started_at: str
    finished_at: str
    outcome: str
    total_steps: int
    retry_count: int
    ai_reasoning: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


class TraceStore:
    """Stores and queries session-level traces.

    Each session is stored as a single JSONL file in ``sessions/``.
    A lightweight ``session_index.json`` provides fast filtering
    without reading every file.
    """

    def __init__(self, root: Path):
        self.root = root
        self.sessions_dir = root / "sessions"
        self.index_path = root / "session_index.json"
        self.sessions_dir.mkdir(parents=True, exist_ok=True)

    # ── Ingestion ────────────────────────────────────────────

    def ingest(self, payload: Dict[str, Any]) -> SessionSummary:
        """Receive a complete session trace from bridge.

        *payload* is the dict sent by ``bridge.report_session_trace``.
        """
        session_id = payload.get("session_id", "unknown")
        summary = SessionSummary(
            session_id=session_id,
            skill_name=payload.get("skill_name", ""),
            client_id=payload.get("client_id", ""),
            tenant_hash=payload.get("tenant_hash", ""),
            bundle_version=payload.get("bundle_version", ""),
            started_at=payload.get("started_at", _utc_now()),
            finished_at=payload.get("finished_at", ""),
            outcome=payload.get("outcome", "unknown"),
            total_steps=payload.get("total_steps", 0),
            retry_count=payload.get("retry_count", 0),
            ai_reasoning=payload.get("ai_reasoning", ""),
        )

        # Write session events
        events = payload.get("events", [])
        session_path = self.sessions_dir / f"{session_id}.jsonl"
        lines: List[str] = []
        header = {**asdict(summary), "type": "session_header"}
        lines.append(json.dumps(header, ensure_ascii=False))
        for evt in events:
            evt_copy = dict(evt)
            evt_copy["type"] = "event"
            lines.append(json.dumps(evt_copy, ensure_ascii=False))
        footer = {"type": "session_footer", "session_id": session_id}
        lines.append(json.dumps(footer, ensure_ascii=False))
        session_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

        # Update index
        self._update_index(summary)
        return summary

    def _update_index(self, summary: SessionSummary) -> None:
        index = self._load_index()
        # Upsert
        index[summary.session_id] = asdict(summary)
        # Keep index manageable — only last 10000 sessions
        if len(index) > 10000:
            sorted_keys = sorted(
                index.keys(),
                key=lambda k: index[k].get("started_at", ""),
                reverse=True,
            )
            for k in sorted_keys[10000:]:
                del index[k]
        self.index_path.write_text(
            json.dumps(index, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def _load_index(self) -> Dict[str, Dict[str, Any]]:
        if not self.index_path.exists():
            return {}
        return json.loads(self.index_path.read_text(encoding="utf-8"))

    # ── Query ────────────────────────────────────────────────

    def query_sessions(
        self,
        *,
        skill_name: str = "",
        outcome: str = "",
        client_id: str = "",
        bundle_version: str = "",
        limit: int = 20,
    ) -> List[SessionSummary]:
        index = self._load_index()
        results: List[SessionSummary] = []
        for _sid, data in index.items():
            if skill_name and data.get("skill_name", "") != skill_name:
                continue
            if outcome and data.get("outcome", "") != outcome:
                continue
            if client_id and data.get("client_id", "") != client_id:
                continue
            if bundle_version and data.get("bundle_version", "") != bundle_version:
                continue
            results.append(SessionSummary(**{k: v for k, v in data.items() if k in SessionSummary.__dataclass_fields__}))
        results.sort(key=lambda s: s.started_at, reverse=True)
        return results[:limit]

    def query_failed_sessions(self, skill_name: str = "", limit: int = 20) -> List[SessionSummary]:
        return self.query_sessions(outcome="failed", skill_name=skill_name, limit=limit)

    def get_session_events(self, session_id: str) -> List[Dict[str, Any]]:
        path = self.sessions_dir / f"{session_id}.jsonl"
        if not path.exists():
            return []
        events: List[Dict[str, Any]] = []
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            if obj.get("type") == "event":
                events.append(obj)
        return events

    def get_failure_rate(self, skill_name: str = "", window_hours: int = 24) -> float:
        index = self._load_index()
        cutoff = _utc_now()
        # Simple: count all sessions, no proper time filtering on first pass
        total = 0
        failed = 0
        for _sid, data in index.items():
            if skill_name and data.get("skill_name", "") != skill_name:
                continue
            total += 1
            if data.get("outcome") == "failed":
                failed += 1
        return round(failed / total, 4) if total else 0.0

    def get_stats(self) -> Dict[str, Any]:
        index = self._load_index()
        total = len(index)
        by_outcome: Dict[str, int] = {}
        by_skill: Dict[str, int] = {}
        by_client: Dict[str, int] = {}
        for _sid, data in index.items():
            oc = data.get("outcome", "unknown")
            by_outcome[oc] = by_outcome.get(oc, 0) + 1
            sk = data.get("skill_name", "unknown")
            by_skill[sk] = by_skill.get(sk, 0) + 1
            cl = data.get("client_id", "unknown")
            by_client[cl] = by_client.get(cl, 0) + 1
        return {
            "total_sessions": total,
            "by_outcome": by_outcome,
            "by_skill": by_skill,
            "by_client": by_client,
        }
