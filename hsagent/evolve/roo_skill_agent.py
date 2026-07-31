from __future__ import annotations

import json
import re
from pathlib import Path
from typing import List

import yaml

from agent_evolve.protocol.base_agent import BaseAgent
from agent_evolve.types import SkillMeta, Task, Trajectory


_FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---", re.DOTALL)


class Utf8RooWorkspace:
    def __init__(self, root: str | Path):
        self.root = Path(root).resolve()
        self.prompts_dir = self.root / "prompts"
        self.skills_dir = self.root / "skills"
        self.memory_dir = self.root / "memory"
        self.evolution_dir = self.root / "evolution"

    def read_prompt(self) -> str:
        path = self.prompts_dir / "system.md"
        return path.read_text(encoding="utf-8") if path.exists() else ""

    def list_skills(self) -> list[SkillMeta]:
        if not self.skills_dir.exists():
            return []
        skills: list[SkillMeta] = []
        for skill_dir in sorted(self.skills_dir.iterdir()):
            if not skill_dir.is_dir() or skill_dir.name.startswith("_"):
                continue
            skill_path = skill_dir / "SKILL.md"
            if not skill_path.exists():
                continue
            text = skill_path.read_text(encoding="utf-8", errors="replace")
            match = _FRONTMATTER_RE.match(text)
            if match:
                try:
                    meta = yaml.safe_load(match.group(1)) or {}
                except yaml.YAMLError:
                    meta = {}
            else:
                meta = {}
            skills.append(
                SkillMeta(
                    name=meta.get("name", skill_dir.name),
                    description=meta.get("description", ""),
                    path=str(skill_dir.relative_to(self.root)),
                )
            )
        return skills

    def read_all_memories(self, limit: int = 100) -> list[dict]:
        if not self.memory_dir.exists():
            return []
        entries: list[dict] = []
        for jsonl in sorted(self.memory_dir.glob("*.jsonl")):
            for line in jsonl.read_text(encoding="utf-8", errors="replace").splitlines():
                if line.strip():
                    item = json.loads(line)
                    item.setdefault("_category", jsonl.stem)
                    entries.append(item)
        return entries[-limit:]

    def add_memory(self, entry: dict, category: str = "episodic") -> None:
        self.memory_dir.mkdir(parents=True, exist_ok=True)
        path = self.memory_dir / f"{category}.jsonl"
        with path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def read_skill(self, name: str) -> str:
        path = self.skills_dir / name / "SKILL.md"
        return path.read_text(encoding="utf-8", errors="replace") if path.exists() else ""

    def write_skill(self, name: str, content: str) -> None:
        skill_dir = self.skills_dir / name
        skill_dir.mkdir(parents=True, exist_ok=True)
        (skill_dir / "SKILL.md").write_text(content, encoding="utf-8")


class RooSkillAgent(BaseAgent):
    """A-Evolve compatible agent that operates only on Roo skills."""

    def __init__(self, workspace_dir: str | Path):
        self.workspace = Utf8RooWorkspace(workspace_dir)
        self.system_prompt: str = ""
        self.skills: list[SkillMeta] = []
        self.memories: list[dict] = []
        self._new_memories: list[dict] = []
        self.reload_from_fs()

    def reload_from_fs(self) -> None:
        self.system_prompt = self.workspace.read_prompt()
        self.skills = self.workspace.list_skills()
        self.memories = self.workspace.read_all_memories(limit=200)
        self._new_memories = []

    def export_to_fs(self) -> None:
        for mem in self._new_memories:
            self.workspace.add_memory(mem, category=mem.pop("_category", "episodic"))
        self._new_memories = []

    def remember(self, content: str, category: str = "episodic", **extra) -> None:
        entry = {"content": content, "_category": category, **extra}
        self._new_memories.append(entry)

    def get_skill_content(self, name: str) -> str:
        return self.workspace.read_skill(name)

    def solve(self, task: Task) -> Trajectory:
        target_skill = str(task.metadata.get("target_skill", "")).strip()
        selected_skills: List[str] = []
        output_parts: List[str] = [self.system_prompt.strip()]

        if target_skill:
            selected_skills.append(target_skill)
        else:
            lowered = task.input.lower()
            for skill in self.skills:
                if skill.name.lower() in lowered:
                    selected_skills.append(skill.name)

        if not selected_skills:
            selected_skills = [skill.name for skill in self.skills[:2]]

        for skill_name in selected_skills:
            content = self.get_skill_content(skill_name)
            if content:
                output_parts.append(f"\n## SKILL: {skill_name}\n{content}")

        self.remember(
            f"Solved Roo skills task {task.id} with skills {selected_skills}.",
            task_id=task.id,
            selected_skills=selected_skills,
        )

        return Trajectory(
            task_id=task.id,
            output="\n".join(part for part in output_parts if part).strip(),
            steps=[{"selected_skills": selected_skills}],
            conversation=[
                {"role": "system", "content": self.system_prompt},
                {"role": "user", "content": task.input},
            ],
        )
