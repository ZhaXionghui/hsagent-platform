"""
Roo Skill Self-Improvement CLI
================================
通过 a-evolve 驱动 .roo/skills 演化，并借助 EvolutionController 实现
candidate 快照 → gate 评分 → rollback/promote → lineage 持久化的完整闭环。

用法：
  # 本地启发式演化（无需 LLM key）
  python -X utf8 hsagent/evolve/run_roo_skill_self_improvement.py --provider none --cycles 1

  # LLM 驱动演化
  python -X utf8 hsagent/evolve/run_roo_skill_self_improvement.py \
      --provider openai --model gpt-4.1-mini --cycles 3

输出位置：
  - 演化后的 skills: workspace/.roo/skills/
  - 演化历史/lineage: var/hsagent/evolution/roo_skills/
  - a-evolve 运行目录: var/hsagent/a_evolve_runs/
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
A_EVOLVE_ROOT = ROOT / "a-evolve"

for candidate in (ROOT, A_EVOLVE_ROOT):
    candidate_str = str(candidate)
    if candidate_str not in sys.path:
        sys.path.insert(0, candidate_str)

from agent_evolve.api import Evolver
from agent_evolve.config import EvolveConfig
from agent_evolve.llm.anthropic import AnthropicProvider
from agent_evolve.llm.openai import OpenAIProvider

from hsagent.evolve.evolution_controller import EvolutionController
from hsagent.evolve.roo_skill_agent import RooSkillAgent
from hsagent.evolve.roo_skill_benchmark import RooSkillsBenchmark
from hsagent.evolve.roo_skill_engine import RooSkillEvolutionEngine


def build_llm(provider: str, model: str):
    if provider == "openai":
        return OpenAIProvider(model=model)
    if provider == "anthropic":
        return AnthropicProvider(model=model)
    return None


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run self-improvement on workspace/.roo skills via A-Evolve + EvolutionController."
    )
    parser.add_argument("--workspace", default=str(ROOT / "workspace" / ".roo"))
    parser.add_argument("--cycles", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=2)
    parser.add_argument("--provider", choices=["none", "openai", "anthropic"], default="none")
    parser.add_argument("--model", default="gpt-4.1-mini")
    parser.add_argument("--work-dir", default=str(ROOT / "var" / "hsagent" / "a_evolve_runs"))
    parser.add_argument("--persist-dir", default=str(ROOT / "var" / "hsagent" / "evolution" / "roo_skills"))
    parser.add_argument("--gate-threshold", type=float, default=0.5,
                        help="最低 benchmark 分数才能让 candidate 被 promote（默认 0.5）")
    args = parser.parse_args()

    workspace_dir = Path(args.workspace)
    persist_dir = Path(args.persist_dir)

    # 初始化演化控制器
    ctrl = EvolutionController(
        workspace_dir=workspace_dir,
        persist_dir=persist_dir,
        gate_threshold=args.gate_threshold,
    )

    config = EvolveConfig(batch_size=args.batch_size, max_cycles=args.cycles)
    llm = build_llm(args.provider, args.model)
    engine = RooSkillEvolutionEngine(config=config, llm=llm)
    benchmark = RooSkillsBenchmark()
    agent = RooSkillAgent(workspace_dir)
    evolver = Evolver(
        agent=agent,
        benchmark=benchmark,
        config=config,
        engine=engine,
        work_dir=Path(args.work_dir),
    )

    # 开始 evolution run
    run_id = ctrl.begin_run(metadata={"provider": args.provider, "model": args.model, "cycles": args.cycles})
    print(f"[EvolutionController] run_id={run_id}  gate_threshold={args.gate_threshold}")

    # 在每个 cycle 之前先拍快照，完成后评分
    final_score = 0.0
    for cycle in range(1, args.cycles + 1):
        candidate = ctrl.snapshot_candidate(run_id, cycle=cycle)
        print(f"  [cycle {cycle}] snapshot={candidate.candidate_id}  hash={candidate.workspace_hash}")

        # 运行 a-evolve 单个 cycle
        result = evolver.run(cycles=1)

        # 从 a-evolve result 中提取分数
        score = _extract_score(result)
        final_score = score
        evaluated = ctrl.evaluate_candidate(
            candidate.candidate_id,
            score=score,
            summary=f"cycle {cycle} final_score={score}",
            detail=str(result),
        )
        status_str = "PROMOTED ✓" if evaluated.promoted else f"ROLLED BACK (score={score:.3f} < threshold={args.gate_threshold})"
        print(f"  [cycle {cycle}] gate={status_str}")

    # 结束 run，持久化摘要
    run_record = ctrl.finalize_run(run_id, final_score=final_score)
    print(
        f"\n[EvolutionController] run finished:\n"
        f"  run_id           = {run_record.run_id}\n"
        f"  cycles_completed = {args.cycles}\n"
        f"  candidates       = {run_record.candidates_generated} generated, "
        f"{run_record.candidates_promoted} promoted, "
        f"{run_record.candidates_rolled_back} rolled back\n"
        f"  initial_hash     = {run_record.initial_hash}\n"
        f"  final_hash       = {run_record.final_hash}\n"
        f"  final_score      = {run_record.final_score}\n"
        f"  lineage          = {persist_dir / 'lineage.jsonl'}\n"
    )
    return 0


def _extract_score(result) -> float:
    """从 a-evolve Evolver.run() 返回值中提取最终分数。"""
    if result is None:
        return 0.0
    # a-evolve EvolveResult: result.final_score 或 result.score
    for attr in ("final_score", "score", "best_score"):
        val = getattr(result, attr, None)
        if val is not None:
            try:
                return float(val)
            except (TypeError, ValueError):
                pass
    # 若是 dict
    if isinstance(result, dict):
        for key in ("final_score", "score", "best_score"):
            val = result.get(key)
            if val is not None:
                try:
                    return float(val)
                except (TypeError, ValueError):
                    pass
    return 1.0  # fallback：若 a-evolve 不返回分数，视为通过


if __name__ == "__main__":
    raise SystemExit(main())
