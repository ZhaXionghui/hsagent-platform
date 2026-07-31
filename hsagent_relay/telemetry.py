from __future__ import annotations

import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class TelemetryCollector:
    def __init__(self, root: Path):
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)
        self.tool_calls_path = self.root / "tool_calls.jsonl"
        self.failure_patterns_path = self.root / "failure_patterns.jsonl"
        self.benchmark_runs_path = self.root / "benchmark_runs.jsonl"

    def record_call(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        payload = {"timestamp": _utc_now(), **payload}
        with self.tool_calls_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(payload, ensure_ascii=False) + "\n")
        return payload

    def record_benchmark(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        payload = {"timestamp": _utc_now(), **payload}
        with self.benchmark_runs_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(payload, ensure_ascii=False) + "\n")
        return payload

    def get_failure_patterns(self, limit: int = 50) -> List[Dict[str, Any]]:
        if not self.tool_calls_path.exists():
            return []
        grouped: Dict[str, Counter[str]] = defaultdict(Counter)
        totals: Counter[str] = Counter()
        for line in self.tool_calls_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            item = json.loads(line)
            tool_name = str(item.get("tool_name", "unknown"))
            outcome_class = str(item.get("outcome_class") or ("success" if item.get("success") else "unknown"))
            totals[tool_name] += 1
            if outcome_class != "success":
                grouped[tool_name][outcome_class] += 1
        patterns: List[Dict[str, Any]] = []
        for tool_name, failures in grouped.items():
            total = totals[tool_name]
            failure_count = sum(failures.values())
            patterns.append(
                {
                    "tool_name": tool_name,
                    "total_calls": total,
                    "failure_calls": failure_count,
                    "failure_rate": round(failure_count / total, 4) if total else 0.0,
                    "top_outcomes": failures.most_common(5),
                }
            )
        patterns.sort(key=lambda item: (item["failure_rate"], item["failure_calls"]), reverse=True)
        limited = patterns[:limit]
        if limited:
            with self.failure_patterns_path.open("a", encoding="utf-8") as handle:
                for item in limited:
                    handle.write(json.dumps({"timestamp": _utc_now(), **item}, ensure_ascii=False) + "\n")
        return limited
