from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List


@dataclass
class SolveResult:
    task_id: str
    output: str
    applied_skills: List[str]
    workspace_version: str
    observations_path: str
    memory_entries_written: int
    metadata: Dict[str, object]
