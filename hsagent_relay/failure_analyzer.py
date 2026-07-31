"""Relay-side failure analyzer.

Analyzes failed session traces from TraceStore to produce structured
FailureInsight objects that can drive SKILL evolution.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from hsagent_relay.trace_store import TraceStore


@dataclass
class FailureInsight:
    skill_name: str
    step_index: int
    tool_name: str
    error_type: str
    error_summary: str
    retry_resolved: bool
    frequency: int
    suggested_fix: str
    affected_bundle_version: str
    affected_session_ids: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


class FailureAnalyzer:
    """Analyzes failed session traces to produce actionable insights.

    The analysis pipeline:

    1. Load failed sessions from TraceStore
    2. Group failure events by (skill_name, step_index, tool_name, error_type)
    3. Check retry resolution rates
    4. Generate suggested_fix for each pattern
    5. Persist to failure_insights.jsonl
    """

    def __init__(self, trace_store: TraceStore, persist_path: Optional[Path] = None):
        self.trace_store = trace_store
        self.persist_path = persist_path

    def analyze(self, skill_name: str = "", limit: int = 50) -> List[FailureInsight]:
        """Analyze recent failed sessions and return structured insights."""
        failed_sessions = self.trace_store.query_failed_sessions(skill_name=skill_name, limit=limit)

        # Group failure events
        # Key: (skill_name, step_index, tool_name, error_type)
        groups: Dict[Tuple[str, int, str, str], List[Dict[str, Any]]] = defaultdict(list)

        for session_summary in failed_sessions:
            events = self.trace_store.get_session_events(session_summary.session_id)
            for evt in events:
                if evt.get("success", True):
                    continue
                key = (
                    evt.get("skill_name", session_summary.skill_name),
                    evt.get("step_index", -1),
                    evt.get("tool_name", ""),
                    evt.get("error_type", "unknown"),
                )
                groups[key].append({
                    "event": evt,
                    "session_id": session_summary.session_id,
                    "bundle_version": session_summary.bundle_version,
                })

        insights: List[FailureInsight] = []
        for (sk, step_idx, tool, err_type), entries in groups.items():
            frequency = len(entries)
            session_ids = list({e["session_id"] for e in entries})
            bundle_versions = list({e["bundle_version"] for e in entries if e["bundle_version"]})

            # Check if retries resolved the issue
            retry_resolved = self._check_retry_resolution(
                session_ids[0] if session_ids else "",
                entries,
            )

            # Get representative error summary
            error_summary = entries[0]["event"].get("error_summary", "") if entries else ""

            # Generate suggested fix
            suggested_fix = self._suggest_fix(sk, step_idx, tool, err_type, frequency, retry_resolved)

            insights.append(FailureInsight(
                skill_name=sk,
                step_index=step_idx,
                tool_name=tool,
                error_type=err_type,
                error_summary=error_summary[:200],
                retry_resolved=retry_resolved,
                frequency=frequency,
                suggested_fix=suggested_fix,
                affected_bundle_version=bundle_versions[0] if bundle_versions else "",
                affected_session_ids=session_ids[:10],
            ))

        # Sort by frequency descending
        insights.sort(key=lambda i: i.frequency, reverse=True)

        # Persist
        if self.persist_path:
            self.persist_path.parent.mkdir(parents=True, exist_ok=True)
            with self.persist_path.open("a", encoding="utf-8") as f:
                for insight in insights:
                    f.write(json.dumps(asdict(insight), ensure_ascii=False) + "\n")

        return insights

    def _check_retry_resolution(
        self,
        session_id: str,
        failure_entries: List[Dict[str, Any]],
    ) -> bool:
        """Check if the failure was resolved by a retry in the same session."""
        if not session_id:
            return False
        events = self.trace_store.get_session_events(session_id)
        if not events:
            return False

        step_indices = {e["event"].get("step_index", -1) for e in failure_entries}

        # Look for a retry (higher step_index) with the same tool that succeeded
        for evt in events:
            if not evt.get("success", False):
                continue
            if evt.get("step_index", -1) in step_indices:
                continue  # Same step that failed
            # Check if this event retries a previously failed step
            retry_of = evt.get("retry_of", -1)
            if retry_of in step_indices:
                return True
            # Also check by tool_name match
            failed_tools = {e["event"].get("tool_name", "") for e in failure_entries}
            if evt.get("tool_name", "") in failed_tools and evt.get("step_index", -1) > max(step_indices, default=-1):
                return True

        return False

    def _suggest_fix(
        self,
        skill_name: str,
        step_index: int,
        tool_name: str,
        error_type: str,
        frequency: int,
        retry_resolved: bool,
    ) -> str:
        """Generate a human-readable suggestion for SKILL improvement."""
        parts = []

        if retry_resolved:
            parts.append(
                f"SKILL step {step_index} 的 `{tool_name}` 调用经常失败但重试后成功 "
                f"(出现 {frequency} 次)。建议在 Step {step_index} 中增加重试指引。"
            )
        else:
            parts.append(
                f"SKILL step {step_index} 的 `{tool_name}` 调用持续失败 "
                f"(出现 {frequency} 次，错误类型: {error_type})。"
            )

        # Tool-specific suggestions
        if tool_name == "hpc_status":
            if error_type == "status_error":
                parts.append("建议增加 socket 不存在时的 fallback 路径，引导用户重新 login。")
            elif error_type == "":
                parts.append("建议在 SKILL 中明确说明连接检查失败后的处理方式。")

        elif tool_name == "submit_hpc_job":
            if "partition" in error_type.lower() or "partition" in (parts[-1] if parts else ""):
                parts.append("建议增加分区不可用时的备选策略。")
            elif "upload" in error_type.lower():
                parts.append("建议增加文件上传失败后的诊断步骤。")
            else:
                parts.append("建议检查 Step 对应的作业提交流程描述是否完整。")

        elif tool_name == "execute_hpc_command":
            if "execution_error" in error_type.lower():
                parts.append("建议在命令执行前增加环境检查步骤。")
            else:
                parts.append("建议在 SKILL 中增加命令执行失败时的错误诊断指引。")

        elif tool_name == "upload_hpc_file":
            parts.append("建议在 SKILL 中增加上传失败后的诊断和重试指引。")

        elif tool_name == "hpc_login":
            if "auth" in error_type.lower():
                parts.append("建议在 SKILL 中增加 OTP 验证流程的详细说明。")

        if not any(c.isdigit() and int(c) >= 3 for part in parts for c in part):
            if frequency >= 5:
                parts.append("此模式出现频率较高，建议优先修复。")

        return " ".join(parts) if parts else f"SKILL step {step_index} 的 `{tool_name}` 需要改进。"

    def generate_evolution_prompt(
        self,
        insights: List[FailureInsight],
        skill_content: str,
    ) -> str:
        """Convert failure insights into an LLM evolution prompt."""
        if not insights:
            return ""

        lines = [
            "Based on the following failure patterns from real user sessions,",
            "improve the SKILL content below. Focus on the specific steps and",
            "issues identified. Do not remove existing content, only add or clarify.\n",
            "## Failure Patterns\n",
        ]
        for insight in insights[:5]:
            lines.append(f"### Pattern: {insight.tool_name} (Step {insight.step_index})")
            lines.append(f"- **Error type**: {insight.error_type}")
            lines.append(f"- **Frequency**: {insight.frequency} occurrences")
            lines.append(f"- **Retry resolved**: {'yes' if insight.retry_resolved else 'no'}")
            lines.append(f"- **Suggested fix**: {insight.suggested_fix}")
            lines.append("")

        lines.extend([
            "## Current SKILL Content\n",
            "```markdown",
            skill_content,
            "```",
        ])
        return "\n".join(lines)
