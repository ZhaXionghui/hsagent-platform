from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from agent_evolve.benchmarks.base import BenchmarkAdapter
from agent_evolve.types import Feedback, Task, Trajectory


class RooSkillsBenchmark(BenchmarkAdapter):
    def __init__(self, tasks_path: str | Path | None = None):
        self.tasks_path = Path(tasks_path or Path(__file__).resolve().parent.parent / "bench" / "roo_skills_tasks.json")
        self._tasks = json.loads(self.tasks_path.read_text(encoding="utf-8"))

    def get_tasks(self, split: str = "train", limit: int = 10) -> list[Task]:
        del split
        return [
            Task(id=item["id"], input=item["input"], metadata=item.get("metadata", {}))
            for item in self._tasks[:limit]
        ]

    def evaluate(self, task: Task, trajectory: Trajectory) -> Feedback:
        output_lower = trajectory.output.lower()
        required_keywords = [str(item) for item in task.metadata.get("required_keywords", [])]
        recommended_sections = [str(item) for item in task.metadata.get("recommended_sections", [])]

        matched = [keyword for keyword in required_keywords if keyword.lower() in output_lower]
        missing = [keyword for keyword in required_keywords if keyword.lower() not in output_lower]
        section_hits = [section for section in recommended_sections if section.lower() in output_lower]

        keyword_score = len(matched) / len(required_keywords) if required_keywords else 1.0
        section_score = len(section_hits) / len(recommended_sections) if recommended_sections else 1.0
        score = round(keyword_score * 0.8 + section_score * 0.2, 3)
        success = len(missing) == 0 and len(section_hits) == len(recommended_sections)

        detail_lines = [
            f"Target skill: {task.metadata.get('target_skill', '')}",
            f"Matched keywords: {matched}",
            f"Missing keywords: {missing}",
            f"Matched sections: {section_hits}",
            "Improve the Roo skill content so the missing concepts are explicit and directly actionable.",
        ]
        return Feedback(
            success=success,
            score=score,
            detail="\n".join(detail_lines),
            raw={
                "matched_keywords": matched,
                "missing_keywords": missing,
                "matched_sections": section_hits,
                "target_skill": task.metadata.get("target_skill", ""),
            },
        )
