from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Dict, List


class AgentBundle:
    def __init__(self, root: Path):
        self.root = root
        self.prompts_dir = self.root / "prompts"
        self.skills_dir = self.root / "skills"
        self.policies_dir = self.root / "policies"
        self.memory_dir = self.root / "memory"
        self.manifest_path = self.root / "manifest.json"
        self.system_prompt_path = self.prompts_dir / "system.md"
        self.ensure_layout()

    def ensure_layout(self) -> None:
        for path in [self.root, self.prompts_dir, self.skills_dir, self.policies_dir, self.memory_dir]:
            path.mkdir(parents=True, exist_ok=True)
        if not self.manifest_path.exists():
            self.manifest_path.write_text(
                json.dumps(
                    {
                        "name": "hsagent-agent-bundle",
                        "version": "0.1.0",
                        "schema_version": 1,
                        "evolvable_layers": ["skills", "prompts", "policies"],
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )
        if not self.system_prompt_path.exists():
            self.system_prompt_path.write_text(
                "You are HSAgent. Prefer safe, explicit, reusable HPC workflows.\n",
                encoding="utf-8",
            )

    def seed_from_roo(self, roo_root: Path) -> None:
        roo_skills = roo_root / "skills"
        if not roo_skills.exists():
            return
        for skill in roo_skills.glob("*/SKILL.md"):
            target = self.skills_dir / skill.parent.name / "SKILL.md"
            if target.exists():
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(skill, target)

    def read_manifest(self) -> Dict[str, object]:
        return json.loads(self.manifest_path.read_text(encoding="utf-8"))

    def write_manifest(self, manifest: Dict[str, object]) -> None:
        self.manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    def list_skills(self) -> List[str]:
        return sorted(path.parent.name for path in self.skills_dir.glob("*/SKILL.md"))

    def read_skill(self, skill_name: str) -> str:
        return (self.skills_dir / skill_name / "SKILL.md").read_text(encoding="utf-8")

    def write_skill(self, skill_name: str, content: str) -> None:
        path = self.skills_dir / skill_name / "SKILL.md"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def export_to_roo(self, roo_root: Path) -> List[str]:
        exported: List[str] = []
        for skill_name in self.list_skills():
            source = self.skills_dir / skill_name / "SKILL.md"
            target = roo_root / "skills" / skill_name / "SKILL.md"
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            exported.append(skill_name)
        prompt_target = roo_root / "prompts" / "system.md"
        prompt_target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(self.system_prompt_path, prompt_target)
        return exported
