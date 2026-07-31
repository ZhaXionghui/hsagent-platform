from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

from hsagent.types import SolveResult
from hsagent.workspace import WorkspaceContract


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class HSAgent:
    def __init__(self, workspace: WorkspaceContract, state_dir: Path):
        self.workspace = workspace
        self.state_dir = state_dir
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.reload_from_fs()

    def reload_from_fs(self) -> None:
        self.workspace.ensure_layout()
        self.system_prompt = self.workspace.read_system_prompt()
        self.skills = self.workspace.list_skills()
        self.workspace_version = hashlib.sha256(self.system_prompt.encode("utf-8")).hexdigest()[:12]

    def solve(self, task: str, task_id: str = "", context: str = "") -> Dict[str, object]:
        task_id = task_id or str(uuid.uuid4())
        observation_payload = {
            "ts": _utc_now(),
            "task_id": task_id,
            "task": task,
            "context": context,
            "workspace_version": self.workspace_version,
            "system_prompt_preview": self.system_prompt[:200],
            "skills": self.skills,
        }
        observation_path = self.workspace.observations_dir / f"{task_id}.json"
        observation_path.write_text(json.dumps(observation_payload, indent=2, ensure_ascii=False), encoding="utf-8")

        memory_entry = {
            "ts": _utc_now(),
            "task_id": task_id,
            "kind": "solve",
            "task": task,
            "context": context,
            "workspace_version": self.workspace_version,
        }
        self.workspace.append_jsonl(self.workspace.episodic_memory_path, memory_entry)

        result = SolveResult(
            task_id=task_id,
            output=(
                f"HSAgent accepted task '{task}'. "
                f"Workspace version {self.workspace_version} loaded with {len(self.skills)} skills."
            ),
            applied_skills=self.skills,
            workspace_version=self.workspace_version,
            observations_path=str(observation_path),
            memory_entries_written=1,
            metadata={"context": context, "system_prompt_path": str(self.workspace.system_prompt_path)},
        )
        return asdict(result)

    def export_memory(self, limit: int = 100) -> Dict[str, object]:
        lines = self.workspace.episodic_memory_path.read_text(encoding="utf-8").splitlines()
        entries: List[Dict[str, object]] = []
        for line in lines[-limit:]:
            if line.strip():
                entries.append(json.loads(line))
        return {"workspace_version": self.workspace_version, "episodic_entries": entries, "count": len(entries)}
