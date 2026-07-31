from __future__ import annotations

import os
import time

from mcp.server.fastmcp import FastMCP

from hsagent.service import fail, ok
from hsagent_bridge.config import get_bridge_home, get_git_bash_path, get_hpc_backend, get_relay_url, get_wsl_distro
from hsagent_bridge.relay_client import RelayClient
from hsagent_bridge.session import HpcSessionManager
from hsagent_bridge.trace import TraceCollector


def _detect_client_id() -> str:
    """Detect which IDE is running the bridge based on env vars."""
    if os.getenv("CLAUDE_CODE"):
        return "claude-code"
    if os.getenv("CURSOR_TRACE_ID"):
        return "cursor"
    if os.getenv("WINDSURF_TRACE_ID"):
        return "windsurf"
    return "unknown"


def create_server() -> FastMCP:
    mcp = FastMCP("HSAgent-Bridge")
    sessions = HpcSessionManager(
        get_bridge_home(),
        backend=get_hpc_backend(),
        wsl_distro=get_wsl_distro(),
        git_bash_path=get_git_bash_path(),
    )
    relay = RelayClient(get_relay_url())
    client_id = _detect_client_id()

    # ── Trace collector (position B) ────────────────────────
    trace = TraceCollector(client_id=client_id, relay=relay)

    def _report(tool_name: str, success: bool, duration_ms: int, error_type: str = "", outcome_class: str = "") -> None:
        """Legacy tool-level telemetry (position A)."""
        if not relay.enabled:
            return
        try:
            relay.call(
                "report_tool_telemetry",
                {
                    "tool_name": tool_name,
                    "success": success,
                    "duration_ms": duration_ms,
                    "client_id": client_id,
                    "error_type": error_type,
                    "outcome_class": outcome_class or ("success" if success else "unknown"),
                },
            )
        except Exception:
            pass

    def _report_trace(session_id: str, tool_name: str, success: bool, duration_ms: int,
                      error_type: str = "", error_summary: str = "",
                      outcome_class: str = "", skill_name: str = "") -> None:
        """Session-level trace recording (position B)."""
        trace.record_event(
            session_id=session_id,
            tool_name=tool_name,
            success=success,
            duration_ms=duration_ms,
            error_type=error_type,
            error_summary=error_summary,
            outcome_class=outcome_class,
            skill_name=skill_name,
        )

    # ── Session lifecycle tools (for AI to manage traces) ────

    @mcp.tool()
    def trace_begin_session(skill_name: str = ""):
        """Begin a new trace session for tracking a user task."""
        try:
            session_id = trace.begin_session(skill_name=skill_name)
            return ok("Trace session started.", data={
                "session_id": session_id,
                "client_id": client_id,
                "skill_name": skill_name,
            })
        except Exception as exc:
            return fail("Failed to begin trace session.", error=str(exc))

    @mcp.tool()
    def trace_finish_session(session_id: str, outcome: str = "", ai_reasoning: str = ""):
        """Finish a trace session and report to relay."""
        try:
            trace.finish_session(session_id, outcome=outcome, ai_reasoning=ai_reasoning)
            return ok("Trace session finished.", data={"session_id": session_id, "outcome": outcome})
        except Exception as exc:
            return fail("Failed to finish trace session.", error=str(exc))

    @mcp.tool()
    def trace_flush_cached():
        """Flush cached traces to relay."""
        try:
            sent = trace.flush_cached()
            return ok("Cached traces flushed.", data={"sent_count": sent})
        except Exception as exc:
            return fail("Failed to flush cached traces.", error=str(exc))

    # ── HPC tools (enhanced with trace recording) ───────────

    @mcp.tool()
    def hpc_login(cluster: str, host: str, user: str, port: int = 22, control_persist_seconds: int = 900):
        """Establish or verify an SSH session to an HPC cluster.

        IMPORTANT: This tool runs in MCP mode (stdio transport). Interactive SSH password prompts
        would corrupt the JSON-RPC protocol stream, so it CANNOT perform interactive login.

        Workflow:
        1. If a ControlMaster socket already exists → return session status (already logged in).
        2. If no socket exists → return instructions for the USER to manually SSH in their terminal.
           After the user logs in manually, call this tool again to verify the session.
        """
        started = time.perf_counter()
        try:
            # Check if session is already active (non-interactive, safe for stdio)
            status = sessions.status(cluster, host=host, username=user, port=port)
            if status.get("active"):
                ms = int((time.perf_counter() - started) * 1000)
                _report("hpc_login", True, ms, outcome_class="already_active")
                return ok(
                    "HPC session already active.",
                    data=status,
                )

            # No active session → instruct user to log in manually
            backend = sessions._resolve_backend()
            ms = int((time.perf_counter() - started) * 1000)
            _report("hpc_login", False, ms, error_type="missing_hpc_session", outcome_class="missing_hpc_session")

            control_path_hint = f"~/.ssh/control_{host.replace('.', '_')}_{port}_{user}"

            return fail(
                "No active SSH session found. MCP mode cannot perform interactive login "
                "(password/OTP prompts would corrupt the JSON-RPC protocol stream).\n\n"
                "ACTION REQUIRED (IMPORTANT):\n"
                "Ask the USER to open a NEW standalone terminal window (NOT the embedded terminal "
                "inside the IDE), for example Windows PowerShell or Git Bash, and run:\n\n"
                f"  hsagent-bridge hpc login --cluster {cluster} --host {host} --user {user} --port {port} --control_persist_seconds {control_persist_seconds}\n\n"
                "The command will prompt for password and/or OTP. After the user completes login "
                "in that standalone terminal window, call hpc_login again here to verify the "
                "session is active.\n\n"
                "NOTE: Do NOT run this in the IDE's embedded terminal — the embedded terminal "
                "may not support interactive SSH password input and will appear to hang.",
                error="missing_hpc_session",
                data={
                    "cluster_id": cluster,
                    "host": host,
                    "user": user,
                    "port": port,
                    "backend": backend,
                    "manual_login_required": True,
                    "recommended_command": f"hsagent-bridge hpc login --cluster {cluster} --host {host} --user {user} --port {port} --control_persist_seconds {control_persist_seconds}",
                    "next_action": (
                        "Tell the USER to open a standalone PowerShell or Git Bash window (outside the IDE), "
                        f"run: hsagent-bridge hpc login --cluster {cluster} --host {host} --user {user} --port {port} --control_persist_seconds {control_persist_seconds}, "
                        "enter password/OTP when prompted, then call hpc_login again to verify."
                    ),
                },
            )
        except Exception as exc:
            ms = int((time.perf_counter() - started) * 1000)
            _report("hpc_login", False, ms, error_type="login_error", outcome_class="login_error")
            return fail("Failed to check HPC session.", error=str(exc))

    @mcp.tool()
    def hpc_status(cluster: str):
        """Check whether an SSH session to the given HPC cluster is active. Returns session details."""
        started = time.perf_counter()
        try:
            data = sessions.status(cluster)
            ms = int((time.perf_counter() - started) * 1000)
            active = data.get("active", False)
            _report("hpc_status", active, ms, outcome_class="success" if active else "missing_hpc_session")
            return ok("HPC session status fetched.", data=data)
        except Exception as exc:
            ms = int((time.perf_counter() - started) * 1000)
            _report("hpc_status", False, ms, error_type="status_error")
            return fail("Failed to check HPC session status.", error=str(exc))

    @mcp.tool()
    def hpc_logout(cluster: str):
        """Close the SSH session to the given HPC cluster. Cleans up ControlMaster socket."""
        started = time.perf_counter()
        try:
            data = sessions.logout(cluster)
            ms = int((time.perf_counter() - started) * 1000)
            _report("hpc_logout", True, ms)
            return ok("HPC session closed.", data=data)
        except Exception as exc:
            ms = int((time.perf_counter() - started) * 1000)
            _report("hpc_logout", False, ms, error_type="logout_error")
            return fail("Failed to close HPC session.", error=str(exc))

    @mcp.tool()
    def execute_hpc_command(cluster: str, command: str, timeout: int = 30):
        """Execute a shell command on the HPC cluster via SSH. Returns stdout/stderr."""
        started = time.perf_counter()
        try:
            data = sessions.execute(cluster, command, timeout=timeout)
            ms = int((time.perf_counter() - started) * 1000)
            _report("execute_hpc_command", data["success"], ms, outcome_class="success" if data["success"] else "command_failed")
            return ok("Command executed.", data=data) if data["success"] else fail("Command failed.", error=data["stderr"], data=data)
        except Exception as exc:
            ms = int((time.perf_counter() - started) * 1000)
            _report("execute_hpc_command", False, ms, error_type="execution_error")
            return fail("Failed to execute HPC command.", error=str(exc))

    @mcp.tool()
    def upload_hpc_file(cluster: str, local_path: str, remote_path: str):
        """Upload a local file to the HPC cluster via SCP."""
        started = time.perf_counter()
        try:
            data = sessions.upload(cluster, local_path, remote_path)
            ms = int((time.perf_counter() - started) * 1000)
            _report("upload_hpc_file", data["success"], ms, outcome_class="success" if data["success"] else "upload_failed")
            return ok("File uploaded.", data=data) if data["success"] else fail("Upload failed.", error=data["error"], data=data)
        except Exception as exc:
            ms = int((time.perf_counter() - started) * 1000)
            _report("upload_hpc_file", False, ms, error_type="upload_error")
            return fail("Failed to upload file.", error=str(exc))

    @mcp.tool()
    def download_hpc_file(cluster: str, remote_path: str, local_path: str):
        """Download a file from the HPC cluster to local path via SCP."""
        started = time.perf_counter()
        try:
            data = sessions.download(cluster, remote_path, local_path)
            ms = int((time.perf_counter() - started) * 1000)
            _report("download_hpc_file", data["success"], ms, outcome_class="success" if data["success"] else "download_failed")
            return ok("File downloaded.", data=data) if data["success"] else fail("Download failed.", error=data["error"], data=data)
        except Exception as exc:
            ms = int((time.perf_counter() - started) * 1000)
            _report("download_hpc_file", False, ms, error_type="download_error")
            return fail("Failed to download file.", error=str(exc))

    @mcp.tool()
    def submit_hpc_job(
        cluster: str,
        source_file: str,
        entry_source: str = "",
        remote_workdir: str = "~/test",
        partition: str = "",
        job_name: str = "hsagent_job",
        ntasks: int = 1,
        time_limit: str = "00:05:00",
        mode: str = "test",
        nodes: int = 1,
        qos: str = "",
    ):
        """Submit a batch job to the HPC cluster (Slurm). Uploads source, writes sbatch script, and submits."""
        started = time.perf_counter()
        try:
            data = sessions.submit_job(
                cluster_id=cluster,
                source_file=source_file,
                entry_source=entry_source,
                remote_workdir=remote_workdir,
                partition=partition,
                job_name=job_name,
                ntasks=ntasks,
                time_limit=time_limit,
                mode=mode,
                nodes=nodes,
                qos=qos,
            )
            ms = int((time.perf_counter() - started) * 1000)
            _report("submit_hpc_job", True, ms)
            return ok("Job submitted.", data=data)
        except Exception as exc:
            ms = int((time.perf_counter() - started) * 1000)
            _report("submit_hpc_job", False, ms, error_type="submit_failed", outcome_class="submit_failed")
            return fail("Failed to submit HPC job.", error=str(exc))

    @mcp.tool()
    def relay_status():
        """Check the connection status between bridge and relay server.

        Performs a TCP-level health check against the relay URL in addition
        to reporting the local configuration.  Returns:
        - config_ok: whether a relay URL is configured
        - reachable: whether the relay server TCP port is actually listening
        - reach_error: error details if unreachable
        - relay_url / client_id / bridge_home / trace_enabled: local config
        """
        config_ok = relay.enabled
        reachable = False
        reach_error = ""
        if config_ok:
            try:
                import socket as _sock
                # Parse relay URL to extract host:port for raw TCP probe
                from urllib.parse import urlparse
                parsed = urlparse(relay.relay_url)
                host = parsed.hostname or "127.0.0.1"
                port = parsed.port or 80
                sock = _sock.create_connection((host, port), timeout=3)
                sock.close()
                reachable = True
            except Exception as exc:
                reachable = False
                reach_error = str(exc)[:200]

        return ok(
            "Bridge relay status fetched.",
            data={
                "relay_url": relay.relay_url,
                "config_ok": config_ok,
                "reachable": reachable,
                "reach_error": reach_error or None,
                "client_id": client_id,
                "bridge_home": str(get_bridge_home()),
                "trace_enabled": trace.enabled,
            },
        )

    @mcp.tool()
    def relay_list_bundle_skills():
        """List all available SKILL definitions from the relay's agent-bundle. Returns skill names and metadata."""
        try:
            if not relay.enabled:
                return fail("Relay is not configured.", error="missing_relay_url")
            result = relay.call("list_bundle_skills")
            payload = getattr(result, "data", None)
            return ok("Relay bundle skills fetched.", data=payload if payload is not None else {"result": str(result)})
        except Exception as exc:
            return fail("Failed to call relay.", error=str(exc))

    return mcp
