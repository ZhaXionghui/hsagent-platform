from __future__ import annotations

import json
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class TaskRecord:
    task_id: str
    task_type: str
    status: str
    summary: str
    detail: str = ""
    metadata: Dict[str, Any] = field(default_factory=dict)
    created_at: str = field(default_factory=_utc_now)
    updated_at: str = field(default_factory=_utc_now)
    completed_at: Optional[str] = None


class TaskStore:
    def __init__(self, state_dir: Path):
        self.base_dir = state_dir / "tasks"
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.index_path = self.base_dir / "tasks.json"
        if not self.index_path.exists():
            self.index_path.write_text("[]", encoding="utf-8")

    def _load(self) -> List[TaskRecord]:
        raw = json.loads(self.index_path.read_text(encoding="utf-8"))
        return [TaskRecord(**item) for item in raw]

    def _save(self, records: List[TaskRecord]) -> None:
        self.index_path.write_text(
            json.dumps([asdict(record) for record in records], indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    def create(
        self,
        *,
        task_type: str,
        status: str,
        summary: str,
        detail: str = "",
        metadata: Optional[Dict[str, Any]] = None,
    ) -> TaskRecord:
        records = self._load()
        record = TaskRecord(
            task_id=str(uuid.uuid4()),
            task_type=task_type,
            status=status,
            summary=summary,
            detail=detail,
            metadata=metadata or {},
        )
        records.append(record)
        self._save(records)
        return record

    def update(self, task_id: str, **fields: Any) -> Optional[TaskRecord]:
        records = self._load()
        for index, record in enumerate(records):
            if record.task_id != task_id:
                continue
            for key, value in fields.items():
                setattr(record, key, value)
            record.updated_at = _utc_now()
            if record.status in {"completed", "failed", "cancelled"}:
                record.completed_at = record.completed_at or _utc_now()
            records[index] = record
            self._save(records)
            return record
        return None

    def get(self, task_id: str) -> Optional[TaskRecord]:
        for record in self._load():
            if record.task_id == task_id:
                return record
        return None

    def list(self, limit: int = 50) -> List[TaskRecord]:
        records = self._load()
        return list(reversed(records))[:limit]
