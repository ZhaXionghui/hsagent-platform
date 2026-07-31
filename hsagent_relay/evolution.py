from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List

from hsagent.evolve.evolution_controller import EvolutionController
from hsagent_relay.bundle import AgentBundle
from hsagent_relay.telemetry import TelemetryCollector


class BundleEvolutionService:
    def __init__(self, bundle: AgentBundle, telemetry: TelemetryCollector, persist_dir: Path):
        self.bundle = bundle
        self.telemetry = telemetry
        self.persist_dir = persist_dir
        self.persist_dir.mkdir(parents=True, exist_ok=True)
        self.controller = EvolutionController(
            workspace_dir=self.bundle.root,
            persist_dir=self.persist_dir / "evolution",
            gate_threshold=0.5,
        )
        self.tasks_path = persist_dir / "agent_bundle_tasks.json"
        if not self.tasks_path.exists():
            self.tasks_path.write_text(
                json.dumps(
                    [
                        {
                            "target_skill": "connect-to-hpc",
                            "required_keywords": ["otp", "password", "socket", "ControlMaster"],
                            "recommended_sections": ["Instructions", "Examples"],
                        },
                        {
                            "target_skill": "submit-hpc-job",
                            "required_keywords": ["sbatch", "login node", "test", "partition"],
                            "recommended_sections": ["Instructions", "Examples", "Warnings"],
                        },
                    ],
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )

    def benchmark(self) -> Dict[str, Any]:
        tasks = json.loads(self.tasks_path.read_text(encoding="utf-8"))
        results: List[Dict[str, Any]] = []
        total_score = 0.0
        for task in tasks:
            skill_name = task["target_skill"]
            content = self.bundle.read_skill(skill_name).lower() if skill_name in self.bundle.list_skills() else ""
            keywords = [kw.lower() for kw in task["required_keywords"]]
            sections = [sec.lower() for sec in task["recommended_sections"]]
            keyword_score = sum(1 for kw in keywords if kw in content) / len(keywords) if keywords else 1.0
            section_score = sum(1 for sec in sections if sec in content) / len(sections) if sections else 1.0
            score = round((keyword_score + section_score) / 2, 4)
            total_score += score
            results.append({"skill_name": skill_name, "score": score, "required_keywords": keywords, "recommended_sections": sections})
        final_score = round(total_score / len(results), 4) if results else 0.0
        payload = {"final_score": final_score, "results": results}
        self.telemetry.record_benchmark(payload)
        return payload

    def self_improve(self, skill_name: str = "", failure_patterns: List[Dict[str, Any]] | None = None) -> Dict[str, Any]:
        benchmark_before = self.benchmark()
        run_id = self.controller.begin_run(metadata={"skill_name": skill_name or "all"})
        candidate = self.controller.snapshot_candidate(run_id, cycle=1)
        patterns = failure_patterns or self.telemetry.get_failure_patterns(limit=10)

        tasks = json.loads(self.tasks_path.read_text(encoding="utf-8"))
        selected_tasks = [task for task in tasks if not skill_name or task["target_skill"] == skill_name]
        updated_skills: List[str] = []
        for task in selected_tasks:
            target_skill = task["target_skill"]
            if target_skill not in self.bundle.list_skills():
                continue
            content = self.bundle.read_skill(target_skill)
            improved = self._improve_content(
                content=content,
                required_keywords=task["required_keywords"],
                recommended_sections=task["recommended_sections"],
                patterns=patterns,
            )
            if improved != content:
                self.bundle.write_skill(target_skill, improved)
                updated_skills.append(target_skill)

        benchmark_after = self.benchmark()
        evaluation = self.controller.evaluate_candidate(
            candidate.candidate_id,
            score=benchmark_after["final_score"],
            summary=f"updated {', '.join(updated_skills) if updated_skills else 'none'}",
            detail=json.dumps({"before": benchmark_before, "after": benchmark_after}, ensure_ascii=False),
            metadata={"updated_skills": updated_skills},
        )
        self.controller.finalize_run(run_id, final_score=benchmark_after["final_score"])
        return {
            "run_id": run_id,
            "candidate_id": candidate.candidate_id,
            "updated_skills": updated_skills,
            "benchmark_before": benchmark_before,
            "benchmark_after": benchmark_after,
            "promoted": evaluation.promoted,
            "rolled_back": evaluation.rolled_back,
            "lineage_path": str((self.persist_dir / "evolution" / "lineage.jsonl").resolve()),
        }

    @staticmethod
    def _improve_content(
        *,
        content: str,
        required_keywords: List[str],
        recommended_sections: List[str],
        patterns: List[Dict[str, Any]],
    ) -> str:
        lower = content.lower()
        missing_keywords = [kw for kw in required_keywords if kw.lower() not in lower]
        missing_sections = [sec for sec in recommended_sections if sec.lower() not in lower]
        if not missing_keywords and not missing_sections:
            return content
        lines = [content.rstrip(), "", "## HSAgent Improvement Notes"]
        for kw in missing_keywords:
            lines.append(f"- Explicitly cover: {kw}")
        if patterns:
            lines.append("")
            lines.append("## Failure Patterns")
            for pattern in patterns[:3]:
                lines.append(f"- {pattern['tool_name']}: failure_rate={pattern['failure_rate']}")
        if missing_sections:
            lines.append("")
            lines.append("## Recommended Structure")
            for sec in missing_sections:
                lines.append(f"- Include a `{sec}` section.")
        return "\n".join(lines).strip() + "\n"
