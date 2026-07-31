from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from hsagent_mcp.envelope import fail, ok


def register(mcp, hsagent_core):
    @mcp.tool()
    def hsagent_reload_workspace():
        try:
            hsagent_core.reload_from_fs()
            return ok("HSAgent workspace reloaded.", data={"workspace_dir": str(hsagent_core.workspace.root)})
        except Exception as exc:
            return fail("Failed to reload HSAgent workspace.", error=str(exc))

    @mcp.tool()
    def hsagent_solve_task(task: str, task_id: str = "", context: str = ""):
        try:
            result = hsagent_core.solve(task=task, task_id=task_id, context=context)
            return ok("HSAgent task solved.", data=result)
        except Exception as exc:
            return fail("HSAgent solve failed.", error=str(exc))

    @mcp.tool()
    def hsagent_export_memory(limit: int = 100):
        try:
            return ok("HSAgent memory exported.", data=hsagent_core.export_memory(limit=limit))
        except Exception as exc:
            return fail("Failed to export HSAgent memory.", error=str(exc))

    @mcp.tool()
    def hsagent_self_improve_roo_skills(
        provider: str = "none",
        model: str = "gpt-4.1-mini",
        cycles: int = 1,
        gate_threshold: float = 0.5,
    ):
        """
        触发 Roo Skills 自改进流程（a-evolve + EvolutionController gate/rollback）。

        参数：
            provider: LLM 提供商（"none" = 启发式本地演化，"openai" / "anthropic" = LLM驱动）
            model: 模型名称（仅 provider != "none" 时有效）
            cycles: 演化轮次
            gate_threshold: benchmark 分数阈值，低于此值自动 rollback（0.0~1.0）
        """
        try:
            root = Path(__file__).resolve().parents[3]
            script = root / "hsagent" / "evolve" / "run_roo_skill_self_improvement.py"
            result = subprocess.run(
                [
                    sys.executable, str(script),
                    "--provider", provider,
                    "--model", model,
                    "--cycles", str(cycles),
                    "--gate-threshold", str(gate_threshold),
                ],
                cwd=str(root),
                capture_output=True,
                text=True,
                timeout=3600,
                env=None,  # 继承当前环境变量
            )
            data = {
                "provider": provider,
                "model": model,
                "cycles": cycles,
                "gate_threshold": gate_threshold,
                "stdout": result.stdout.strip(),
                "stderr": result.stderr.strip(),
                "exit_code": result.returncode,
            }
            if result.returncode == 0:
                return ok("Roo skills self-improvement completed.", data=data)
            return fail("Roo skills self-improvement failed.", error=result.stderr.strip() or "non-zero exit", data=data)
        except Exception as exc:
            return fail("Failed to launch Roo skills self-improvement.", error=str(exc))

    @mcp.tool()
    def hsagent_evolution_history(limit: int = 20):
        """
        查询 evolution lineage 历史：所有 candidate 的 gate 结果与分数。
        """
        try:
            root = Path(__file__).resolve().parents[3]
            from hsagent.evolve.evolution_controller import EvolutionController
            from dataclasses import asdict

            persist_dir = root / "var" / "hsagent" / "evolution" / "roo_skills"
            workspace_dir = root / "workspace" / ".roo"
            ctrl = EvolutionController(workspace_dir=workspace_dir, persist_dir=persist_dir)

            runs = ctrl.list_runs(limit=10)
            candidates = ctrl.list_candidates(limit=limit)
            return ok(
                f"Evolution history: {len(runs)} runs, {len(candidates)} candidates.",
                data={
                    "runs": [asdict(r) for r in runs],
                    "candidates": [asdict(c) for c in candidates],
                },
            )
        except Exception as exc:
            return fail("Failed to query evolution history.", error=str(exc))
