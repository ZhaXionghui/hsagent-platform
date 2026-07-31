from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List


class WorkspaceContract:
    def __init__(self, root: Path):
        self.root = root
        self.prompts_dir = self.root / "prompts"
        self.fragments_dir = self.prompts_dir / "fragments"
        self.skills_dir = self.root / "skills"
        self.policies_dir = self.root / "policies"
        self.memory_dir = self.root / "memory"
        self.observations_dir = self.root / "observations"
        self.benchmarks_dir = self.root / "benchmarks"
        self.artifacts_dir = self.root / "artifacts"
        self.runtime_dir = self.root / "runtime"
        self.manifest_path = self.root / "manifest.yaml"
        self.system_prompt_path = self.prompts_dir / "system.md"
        self.episodic_memory_path = self.memory_dir / "episodic.jsonl"
        self.semantic_memory_path = self.memory_dir / "semantic.jsonl"
        self.ensure_layout()

    def ensure_layout(self) -> None:
        for path in [
            self.root,
            self.prompts_dir,
            self.fragments_dir,
            self.skills_dir,
            self.policies_dir,
            self.memory_dir,
            self.observations_dir,
            self.benchmarks_dir,
            self.artifacts_dir,
            self.runtime_dir,
        ]:
            path.mkdir(parents=True, exist_ok=True)

        if not self.manifest_path.exists():
            self.manifest_path.write_text(
                "\n".join(
                    [
                        "name: HSAgent",
                        "version: 0.1.0",
                        "entrypoint: hsagent.core.agent.HSAgent",
                        "evolvable_layers:",
                        "  - prompts",
                        "  - skills",
                        "  - policies",
                        "  - memory",
                    ]
                ),
                encoding="utf-8",
            )
        if not self.system_prompt_path.exists():
            self.system_prompt_path.write_text(
                "You are HSAgent, a production-safe HPC software and operations agent.\n"
                "Prefer explicit plans, safe execution, and persistent observations.\n",
                encoding="utf-8",
            )
        for path in [self.episodic_memory_path, self.semantic_memory_path]:
            if not path.exists():
                path.write_text("", encoding="utf-8")

    def list_skills(self) -> List[str]:
        return sorted(skill.parent.name for skill in self.skills_dir.glob("*/SKILL.md"))

    def read_system_prompt(self) -> str:
        return self.system_prompt_path.read_text(encoding="utf-8")

    def append_jsonl(self, path: Path, payload: Dict[str, object]) -> None:
        with path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(payload, ensure_ascii=False) + "\n")
