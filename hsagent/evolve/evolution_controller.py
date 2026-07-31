"""
HSAgent Evolution Controller
=============================
负责从 workspace 生成候选版本、执行 benchmark gate、处理 rollback 与 lineage 追踪。

设计原则：
- 演化对象只有 workspace 软状态（prompts/skills/policies），不改核心 Python 代码。
- 每轮演化生成 candidate 快照，通过 gate 评分决定是否 promote。
- 失败自动 rollback，所有尝试均记录到 lineage.jsonl。
- 持久化到 var/hsagent/evolution/<run_id>/ 目录。
"""

from __future__ import annotations

import hashlib
import json
import shutil
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sha256_dir(path: Path) -> str:
    """计算目录内容的哈希，用于追踪 workspace 版本。"""
    hasher = hashlib.sha256()
    for child in sorted(path.rglob("*")):
        if child.is_file():
            hasher.update(str(child.relative_to(path)).encode())
            hasher.update(child.read_bytes())
    return hasher.hexdigest()[:16]


@dataclass
class CandidateRecord:
    candidate_id: str
    run_id: str
    cycle: int
    snapshot_path: str
    workspace_hash: str
    gate_score: float
    gate_passed: bool
    promoted: bool
    rolled_back: bool
    summary: str
    detail: str
    metadata: Dict[str, Any] = field(default_factory=dict)
    created_at: str = field(default_factory=_utc_now)
    updated_at: str = field(default_factory=_utc_now)


@dataclass
class EvolutionRunRecord:
    run_id: str
    workspace_root: str
    initial_hash: str
    final_hash: str
    cycles_completed: int
    candidates_generated: int
    candidates_promoted: int
    candidates_rolled_back: int
    final_score: float
    status: str          # running / completed / failed
    metadata: Dict[str, Any] = field(default_factory=dict)
    started_at: str = field(default_factory=_utc_now)
    completed_at: Optional[str] = None


class EvolutionController:
    """
    Gate-保护的演化控制器。

    用法示例：
        ctrl = EvolutionController(
            workspace_dir=Path("workspace/.roo"),
            persist_dir=Path("var/hsagent/evolution"),
            gate_threshold=0.6,
        )
        run_id = ctrl.begin_run()
        snap = ctrl.snapshot_candidate(run_id, cycle=1)
        # ... 执行 benchmark，得到 score ...
        ctrl.evaluate_candidate(snap.candidate_id, score=0.8, summary="improved keywords")
        ctrl.finalize_run(run_id)
    """

    def __init__(
        self,
        workspace_dir: Path,
        persist_dir: Path,
        gate_threshold: float = 0.5,
    ):
        self.workspace_dir = Path(workspace_dir).resolve()
        self.persist_dir = Path(persist_dir).resolve()
        self.gate_threshold = gate_threshold
        self.persist_dir.mkdir(parents=True, exist_ok=True)
        self._lineage_path = self.persist_dir / "lineage.jsonl"
        self._runs_path = self.persist_dir / "runs.jsonl"

    # ------------------------------------------------------------------
    # Run lifecycle
    # ------------------------------------------------------------------

    def begin_run(self, metadata: Optional[Dict[str, Any]] = None) -> str:
        run_id = str(uuid.uuid4())[:12]
        initial_hash = _sha256_dir(self.workspace_dir) if self.workspace_dir.exists() else "empty"
        record = EvolutionRunRecord(
            run_id=run_id,
            workspace_root=str(self.workspace_dir),
            initial_hash=initial_hash,
            final_hash="",
            cycles_completed=0,
            candidates_generated=0,
            candidates_promoted=0,
            candidates_rolled_back=0,
            final_score=0.0,
            status="running",
            metadata=metadata or {},
        )
        self._append_run(record)
        return run_id

    def finalize_run(self, run_id: str, final_score: float = 0.0, metadata: Optional[Dict[str, Any]] = None) -> EvolutionRunRecord:
        record = self._load_run(run_id)
        final_hash = _sha256_dir(self.workspace_dir) if self.workspace_dir.exists() else "empty"
        record.final_hash = final_hash
        record.final_score = final_score
        record.status = "completed"
        record.completed_at = _utc_now()
        if metadata:
            record.metadata.update(metadata)
        self._update_run(record)
        return record

    # ------------------------------------------------------------------
    # Candidate snapshot / gate / rollback
    # ------------------------------------------------------------------

    def snapshot_candidate(self, run_id: str, cycle: int, metadata: Optional[Dict[str, Any]] = None) -> CandidateRecord:
        """拍摄当前 workspace 快照，返回 CandidateRecord。"""
        candidate_id = f"{run_id}-c{cycle}-{uuid.uuid4().hex[:6]}"
        snap_dir = self.persist_dir / "snapshots" / candidate_id
        snap_dir.mkdir(parents=True, exist_ok=True)

        if self.workspace_dir.exists():
            shutil.copytree(str(self.workspace_dir), str(snap_dir / "workspace"), dirs_exist_ok=True)
        workspace_hash = _sha256_dir(snap_dir / "workspace") if (snap_dir / "workspace").exists() else "empty"

        record = CandidateRecord(
            candidate_id=candidate_id,
            run_id=run_id,
            cycle=cycle,
            snapshot_path=str(snap_dir),
            workspace_hash=workspace_hash,
            gate_score=0.0,
            gate_passed=False,
            promoted=False,
            rolled_back=False,
            summary="pending",
            detail="",
            metadata=metadata or {},
        )
        self._append_lineage(record)
        self._increment_run_field(run_id, "candidates_generated")
        return record

    def evaluate_candidate(
        self,
        candidate_id: str,
        score: float,
        summary: str = "",
        detail: str = "",
        metadata: Optional[Dict[str, Any]] = None,
    ) -> CandidateRecord:
        """
        评分并决定是否 promote。
        score >= gate_threshold → promote（保留当前 workspace 变更）
        score < gate_threshold → rollback（从快照恢复 workspace）
        """
        record = self._load_candidate(candidate_id)
        record.gate_score = round(score, 4)
        record.gate_passed = score >= self.gate_threshold
        record.summary = summary
        record.detail = detail
        record.updated_at = _utc_now()
        if metadata:
            record.metadata.update(metadata)

        if record.gate_passed:
            record.promoted = True
            self._increment_run_field(record.run_id, "candidates_promoted")
        else:
            # Rollback: restore workspace from snapshot
            snap_ws = Path(record.snapshot_path) / "workspace"
            if snap_ws.exists():
                if self.workspace_dir.exists():
                    shutil.rmtree(str(self.workspace_dir))
                shutil.copytree(str(snap_ws), str(self.workspace_dir))
            record.rolled_back = True
            self._increment_run_field(record.run_id, "candidates_rolled_back")

        self._update_lineage(record)
        return record

    # ------------------------------------------------------------------
    # Query helpers
    # ------------------------------------------------------------------

    def list_candidates(self, run_id: Optional[str] = None, limit: int = 50) -> List[CandidateRecord]:
        records = self._load_all_lineage()
        if run_id:
            records = [r for r in records if r.run_id == run_id]
        return list(reversed(records))[:limit]

    def list_runs(self, limit: int = 20) -> List[EvolutionRunRecord]:
        records = self._load_all_runs()
        return list(reversed(records))[:limit]

    def get_best_candidate(self, run_id: str) -> Optional[CandidateRecord]:
        candidates = [c for c in self._load_all_lineage() if c.run_id == run_id and c.promoted]
        if not candidates:
            return None
        return max(candidates, key=lambda c: c.gate_score)

    # ------------------------------------------------------------------
    # Persistence internals
    # ------------------------------------------------------------------

    def _append_lineage(self, record: CandidateRecord) -> None:
        with self._lineage_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(asdict(record), ensure_ascii=False) + "\n")

    def _update_lineage(self, record: CandidateRecord) -> None:
        lines = []
        if self._lineage_path.exists():
            for line in self._lineage_path.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                item = json.loads(line)
                if item.get("candidate_id") == record.candidate_id:
                    item = asdict(record)
                lines.append(json.dumps(item, ensure_ascii=False))
        self._lineage_path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")

    def _load_candidate(self, candidate_id: str) -> CandidateRecord:
        if self._lineage_path.exists():
            for line in self._lineage_path.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                item = json.loads(line)
                if item.get("candidate_id") == candidate_id:
                    return CandidateRecord(**item)
        raise KeyError(f"Candidate not found: {candidate_id}")

    def _load_all_lineage(self) -> List[CandidateRecord]:
        if not self._lineage_path.exists():
            return []
        results = []
        for line in self._lineage_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                results.append(CandidateRecord(**json.loads(line)))
        return results

    def _append_run(self, record: EvolutionRunRecord) -> None:
        with self._runs_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(asdict(record), ensure_ascii=False) + "\n")

    def _update_run(self, record: EvolutionRunRecord) -> None:
        lines = []
        if self._runs_path.exists():
            for line in self._runs_path.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                item = json.loads(line)
                if item.get("run_id") == record.run_id:
                    item = asdict(record)
                lines.append(json.dumps(item, ensure_ascii=False))
        self._runs_path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")

    def _load_run(self, run_id: str) -> EvolutionRunRecord:
        if self._runs_path.exists():
            for line in self._runs_path.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                item = json.loads(line)
                if item.get("run_id") == run_id:
                    return EvolutionRunRecord(**item)
        raise KeyError(f"Run not found: {run_id}")

    def _load_all_runs(self) -> List[EvolutionRunRecord]:
        if not self._runs_path.exists():
            return []
        results = []
        for line in self._runs_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                results.append(EvolutionRunRecord(**json.loads(line)))
        return results

    def _increment_run_field(self, run_id: str, field_name: str) -> None:
        try:
            record = self._load_run(run_id)
            current = getattr(record, field_name, 0)
            setattr(record, field_name, current + 1)
            record.updated_at = _utc_now()  # type: ignore[attr-defined]
            self._update_run(record)
        except KeyError:
            pass
