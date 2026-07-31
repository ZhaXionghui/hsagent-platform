from __future__ import annotations

from pathlib import Path
from typing import Any

from agent_evolve.config import EvolveConfig
from agent_evolve.contract.workspace import AgentWorkspace
from agent_evolve.engine.base import EvolutionEngine
from agent_evolve.llm.base import LLMMessage, LLMProvider
from agent_evolve.types import Observation, StepResult


def _append_missing_concepts(content: str, missing_keywords: list[str], recommended_sections: list[str]) -> str:
    lines = [content.rstrip(), "", "## Self-Improvement Notes"]
    for keyword in missing_keywords:
        lines.append(f"- Explicitly cover: {keyword}")
    if recommended_sections:
        lines.append("")
        lines.append("## Recommended Structure")
        for section in recommended_sections:
            lines.append(f"- Include a `{section}` section.")
    return "\n".join(lines).strip() + "\n"


class RooSkillEvolutionEngine(EvolutionEngine):
    """A-Evolve compatible engine specialized for Roo skill mutation."""

    def __init__(self, config: EvolveConfig, llm: LLMProvider | None = None):
        self.config = config
        self.llm = llm

    def step(
        self,
        workspace: AgentWorkspace,
        observations: list[Observation],
        history: Any,
        trial: Any,
    ) -> StepResult:
        del history, trial
        mutated = False
        summaries: list[str] = []

        for observation in observations:
            feedback = observation.feedback
            target_skill = str(feedback.raw.get("target_skill", "")).strip()
            if feedback.success or not target_skill:
                continue

            current = workspace.read_skill(target_skill)
            if not current:
                continue

            missing_keywords = list(feedback.raw.get("missing_keywords", []))
            recommended_sections = list(observation.task.metadata.get("recommended_sections", []))
            improved = self._rewrite_skill(
                skill_name=target_skill,
                current_content=current,
                missing_keywords=missing_keywords,
                recommended_sections=recommended_sections,
                task_input=observation.task.input,
                feedback_detail=feedback.detail,
            )
            if improved and improved != current:
                workspace.write_skill(target_skill, improved)
                summaries.append(f"updated {target_skill}")
                mutated = True

        return StepResult(
            mutated=mutated,
            summary=", ".join(summaries) if summaries else "no Roo skill mutation",
            metadata={"updated_skills": summaries},
        )

    def _rewrite_skill(
        self,
        *,
        skill_name: str,
        current_content: str,
        missing_keywords: list[str],
        recommended_sections: list[str],
        task_input: str,
        feedback_detail: str,
    ) -> str:
        if self.llm is None:
            return _append_missing_concepts(current_content, missing_keywords, recommended_sections)

        prompt = "\n".join(
            [
                "Rewrite this Roo skill so it remains directly usable by Roo-Code.",
                f"Skill name: {skill_name}",
                f"Task: {task_input}",
                f"Feedback: {feedback_detail}",
                f"Missing keywords: {missing_keywords}",
                f"Recommended sections: {recommended_sections}",
                "Constraints:",
                "- keep YAML frontmatter if present",
                "- keep the skill focused on real HPC workflows",
                "- do not remove existing useful instructions",
                "- make the missing concepts explicit",
                "",
                current_content,
            ]
        )
        response = self.llm.complete(
            [LLMMessage(role="user", content=prompt)],
            max_tokens=self.config.evolver_max_tokens,
            temperature=0.2,
        )
        return response.content.strip() or current_content
