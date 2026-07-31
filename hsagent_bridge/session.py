from __future__ import annotations

import json
import os
import shlex
import subprocess
import tarfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()

def _safe_component(value: str) -> str:
    return value.replace("/", "_").replace("\\", "_").replace(":", "_").replace(" ", "_")

def _windows_to_wsl_path(path: str) -> str:
    normalized = path.replace("\\", "/")
    if len(normalized) >= 3 and normalized[1:3] == ":/":
        drive = normalized[0].lower()
        rest = normalized[3:]
        return f"/mnt/{drive}/{rest}"
    return normalized

def _windows_to_gitbash_path(path: str) -> str:
    normalized = path.replace("\\", "/")
    if len(normalized) >= 3 and normalized[1:3] == ":/":
        drive = normalized[0].lower()
        rest = normalized[2:]
        return f"/{drive}{rest}"
    return normalized

def _gitbash_home() -> str:
    return _windows_to_gitbash_path(str(Path.home()))

@dataclass
class SessionMetadata:
    cluster_id: str
    host: str
    port: int
    username: str
    control_path: str
    created_at: str
    control_persist_seconds: int
    auth_mode: str = "password+otp"
    backend: str = "native"
    wsl_distro: str = ""


class HpcSessionManager:
    def __init__(self, home: Path, backend: str = "auto", wsl_distro: str = "Ubuntu", git_bash_path: str = r"C:\Program Files\Git\bin\bash.exe"):
        self.home = home
        self.bridge_dir = self.home / "bridge"
        self.sessions_dir = self.home / "sessions"
        self.bridge_dir.mkdir(parents=True, exist_ok=True)
        self.sessions_dir.mkdir(parents=True, exist_ok=True)
        self.backend = backend
        self.wsl_distro = wsl_distro
        self.git_bash_path = git_bash_path
        # Pre-locate Git Bash ssh.exe (OpenSSH_9.7p1) for interactive login.
        # Windows native ssh.exe (OpenSSH_for_Windows_9.5p2) does NOT support -f (fork).
        self._gitbash_ssh = self._find_gitbash_ssh()
        self._windows_ssh = r"C:\Windows\System32\OpenSSH\ssh.exe"
        self._windows_scp = r"C:\Windows\System32\OpenSSH\scp.exe"

    def cluster_dir(self, cluster_id: str) -> Path:
        return self.sessions_dir / _safe_component(cluster_id)

    def session_paths(self, cluster_id: str) -> Dict[str, Path]:
        base = self.cluster_dir(cluster_id)
        return {
            "base": base,
            "session": base / "session.json",
            "last_check": base / "last_check.json",
            "lock": base / "bridge.lock",
        }

    def login(
        self,
        *,
        cluster_id: str,
        host: str,
        username: str,
        port: int = 22,
        control_persist_seconds: int = 900,
    ) -> Dict[str, Any]:
        paths = self.session_paths(cluster_id)
        paths["base"].mkdir(parents=True, exist_ok=True)
        backend = self._resolve_backend()
        control_path = self._control_path_for_connection(cluster_id, host, username, port, backend)

        # Check if session is already active
        status = self.status(cluster_id, host=host, username=username, port=port)
        if status["active"]:
            # Session is already active, update metadata and return
            metadata = SessionMetadata(
                cluster_id=cluster_id,
                host=host,
                port=port,
                username=username,
                control_path=control_path,
                created_at=_utc_now(),
                control_persist_seconds=control_persist_seconds,
                backend=backend,
                wsl_distro=self.wsl_distro if backend == "wsl" else "",
            )
            paths["session"].write_text(json.dumps(metadata.__dict__, ensure_ascii=False, indent=2), encoding="utf-8")
            return status

        # Session is not active, proceed directly to login without returning intermediate status
        # Ensure the parent directory exists for the control socket
        # SSH needs the directory to exist before it can create the socket file
        # Use the original Windows path for directory creation (Python Path doesn't understand Unix paths on Windows)
        Path(control_path).parent.mkdir(parents=True, exist_ok=True)
        # Convert control_path to the format expected by the SSH binary
        ssh_control_path = self._control_path_for_ssh(control_path, backend)
        # Clean up existing control socket if it exists to avoid "already exists" error
        # This can happen if a previous session was not properly closed
        # Use the actual path that SSH will use (already in correct format for backend)
        try:
            Path(ssh_control_path).unlink(missing_ok=True)
        except OSError:
            pass
            
        cmd = [
            "ssh",
            "-f",
            "-N",
            "-M",
            "-S",
            ssh_control_path,
            "-o",
            f"ControlPersist={control_persist_seconds}s",
            "-o",
            "ServerAliveInterval=30",
            "-o",
            "ServerAliveCountMax=3",
            "-o",
            "PreferredAuthentications=keyboard-interactive,password",
            "-o",
            "PubkeyAuthentication=no",
            "-p",
            str(port),
            f"{username}@{host}",
        ]
        result = self._run_process(cmd, backend=backend, interactive=True)
        if result.returncode != 0:
            stderr_str = result.stderr.strip() if result.stderr else None
            raise RuntimeError(stderr_str or "SSH login failed. Password or OTP may be incorrect.")

        metadata = SessionMetadata(
            cluster_id=cluster_id,
            host=host,
            port=port,
            username=username,
            control_path=control_path,
            created_at=_utc_now(),
            control_persist_seconds=control_persist_seconds,
            backend=backend,
            wsl_distro=self.wsl_distro if backend == "wsl" else "",
        )
        # Ensure directory exists (may have been cleaned up by status check)
        paths["base"].mkdir(parents=True, exist_ok=True)
        paths["session"].write_text(json.dumps(metadata.__dict__, ensure_ascii=False, indent=2), encoding="utf-8")
        stdout_str = result.stdout.strip() if result.stdout else ""
        stderr_str = result.stderr.strip() if result.stderr else ""
        self._write_last_check(cluster_id, {"active": True, "checked_at": _utc_now(), "stdout": stdout_str, "stderr": stderr_str})
        return self.status(cluster_id)

    def status(
        self,
        cluster_id: str,
        *,
        host: str = "",
        username: str = "",
        port: int | None = None,
    ) -> Dict[str, Any]:
        metadata = self._load_metadata(cluster_id)
        if metadata is None and host and username and port is not None:
            backend = self._resolve_backend()
            metadata = SessionMetadata(
                cluster_id=cluster_id,
                host=host,
                port=port,
                username=username,
                control_path=self._control_path_for_connection(cluster_id, host, username, port, backend),
                created_at="",
                control_persist_seconds=900,
                backend=backend,
                wsl_distro=self.wsl_distro if backend == "wsl" else "",
            )

        if metadata is None:
            return {
                "active": False,
                "cluster_id": cluster_id,
                "error_type": "missing_hpc_session",
                "next_action": f"hsagent-bridge hpc login --cluster {cluster_id} --host <host> --user <user> --port 22",
            }

        # ── CRITICAL: Check ControlMaster socket exists before running ssh -O check ──
        # When no socket file exists, `ssh -O check` silently falls back to opening a NEW
        # SSH connection and waiting for password auth — which hangs forever in MCP stdio
        # mode (no TTY for password prompts).  Guard against this by verifying the socket
        # (or Windows equivalent) is present first.
        socket_path = metadata.control_path  # Use original Windows path for file check
        # SSH ControlMaster socket files have '=' appended to the path (SSH behavior)
        # Check both the original path and path with '=' suffix
        socket_exists = False
        if socket_path:
            socket_exists = Path(socket_path).exists() or Path(f"{socket_path}=").exists()
        
        if socket_path and not socket_exists:
            # Auto-cleanup session files when socket is not active
            paths = self.session_paths(cluster_id)
            for name in ("session", "last_check", "lock"):
                try:
                    if paths[name].exists():
                        paths[name].unlink()
                except OSError:
                    pass
            try:
                paths["base"].rmdir()
            except OSError:
                pass
            
            return {
                "active": False,
                "cluster_id": cluster_id,
                "host": metadata.host,
                "port": metadata.port,
                "username": metadata.username,
                "control_path": metadata.control_path,
                "error_type": "no_control_socket",
                "detail": "ControlMaster socket file not found. The SSH session does not exist or has expired. Session files cleaned up.",
                "next_action": (
                    f"hsagent-bridge hpc login --cluster {cluster_id} "
                    f"--host {metadata.host} --user {metadata.username} --port {metadata.port}"
                ),
                "checked_at": _utc_now(),
            }

        ssh_control_path = self._control_path_for_ssh(metadata.control_path, metadata.backend)
        check = self._run_process(
            [
                "ssh",
                "-S",
                ssh_control_path,
                "-O",
                "check",
                "-p",
                str(metadata.port),
                f"{metadata.username}@{metadata.host}",
            ],
            backend=metadata.backend,
            timeout=10,
        )
        active = check.returncode == 0
        payload = {
            "active": active,
            "cluster_id": cluster_id,
            "host": metadata.host,
            "port": metadata.port,
            "username": metadata.username,
            "control_path": metadata.control_path,
            "created_at": metadata.created_at,
            "control_persist_seconds": metadata.control_persist_seconds,
            "backend": metadata.backend,
            "wsl_distro": metadata.wsl_distro,
            "checked_at": _utc_now(),
            "stdout": check.stdout.strip(),
            "stderr": check.stderr.strip(),
        }
        self._write_last_check(cluster_id, payload)
        return payload

    def logout(self, cluster_id: str) -> Dict[str, Any]:
        metadata = self._load_metadata(cluster_id)
        paths = self.session_paths(cluster_id)
        if metadata is None:
            return {"cluster_id": cluster_id, "active": False, "message": "No local HPC session found."}

        ssh_control_path = self._control_path_for_ssh(metadata.control_path, metadata.backend)
        result = self._run_process(
            [
                "ssh",
                "-S",
                ssh_control_path,
                "-O",
                "exit",
                "-p",
                str(metadata.port),
                f"{metadata.username}@{metadata.host}",
            ],
            backend=metadata.backend,
        )
        for name in ("session", "last_check", "lock"):
            try:
                if paths[name].exists():
                    paths[name].unlink()
            except OSError:
                pass
        try:
            paths["base"].rmdir()
        except OSError:
            pass
        return {
            "cluster_id": cluster_id,
            "active": False,
            "message": "HPC session closed.",
            "stdout": result.stdout.strip(),
            "stderr": result.stderr.strip(),
            "backend": metadata.backend,
        }

    def execute(self, cluster_id: str, command: str, timeout: int = 30) -> Dict[str, Any]:
        metadata = self._require_active(cluster_id)
        ssh_control_path = self._control_path_for_ssh(metadata.control_path, metadata.backend)
        result = self._run_process(
            [
                "ssh",
                "-S",
                ssh_control_path,
                "-p",
                str(metadata.port),
                f"{metadata.username}@{metadata.host}",
                command,
            ],
            backend=metadata.backend,
            timeout=timeout,
        )
        # Auto-reconnect on dead ControlMaster: clean up stale socket, re-run status to
        # report the real state, and let the caller (or a retry) handle re-authentication.
        if self._is_connection_reset(result.stderr):
            self._cleanup_dead_socket(cluster_id)
            return {
                "success": False,
                "exit_code": result.returncode,
                "stdout": result.stdout.strip(),
                "stderr": result.stderr.strip(),
                "backend": metadata.backend,
                "connection_reset": True,
                "message": (
                    "SSH ControlMaster connection was reset by peer. "
                    "The stale socket has been cleaned up. Please re-login using hpc_login."
                ),
            }
        return {
            "success": result.returncode == 0,
            "exit_code": result.returncode,
            "stdout": result.stdout.strip(),
            "stderr": result.stderr.strip(),
            "backend": metadata.backend,
        }

    def upload(self, cluster_id: str, local_path: str, remote_path: str) -> Dict[str, Any]:
        metadata = self._require_active(cluster_id)
        ssh_control_path = self._control_path_for_ssh(metadata.control_path, metadata.backend)
        local_arg = self._map_local_path(local_path, metadata.backend)
        result = self._run_process(
            [
                "scp",
                "-o",
                f"ControlPath={ssh_control_path}",
                "-P",
                str(metadata.port),
                local_arg,
                f"{metadata.username}@{metadata.host}:{remote_path}",
            ],
            backend=metadata.backend,
        )
        if self._is_connection_reset(result.stderr):
            self._cleanup_dead_socket(cluster_id)
            return {
                "success": False,
                "message": "",
                "error": result.stderr.strip(),
                "backend": metadata.backend,
                "connection_reset": True,
            }
        return {
            "success": result.returncode == 0,
            "message": f"Uploaded to {remote_path}" if result.returncode == 0 else "",
            "error": result.stderr.strip(),
            "backend": metadata.backend,
        }

    def download(self, cluster_id: str, remote_path: str, local_path: str) -> Dict[str, Any]:
        metadata = self._require_active(cluster_id)
        local_arg = self._map_local_path(local_path, metadata.backend)
        ssh_control_path = self._control_path_for_ssh(metadata.control_path, metadata.backend)
        result = self._run_process(
            [
                "scp",
                "-o",
                f"ControlPath={ssh_control_path}",
                "-P",
                str(metadata.port),
                f"{metadata.username}@{metadata.host}:{remote_path}",
                local_arg,
            ],
            backend=metadata.backend,
        )
        if self._is_connection_reset(result.stderr):
            self._cleanup_dead_socket(cluster_id)
            return {
                "success": False,
                "message": "",
                "error": result.stderr.strip(),
                "backend": metadata.backend,
                "connection_reset": True,
            }
        return {
            "success": result.returncode == 0,
            "message": f"Downloaded to {local_path}" if result.returncode == 0 else "",
            "error": result.stderr.strip(),
            "backend": metadata.backend,
        }

    def submit_job(
        self,
        *,
        cluster_id: str,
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
    ) -> Dict[str, Any]:
        source = Path(source_file)
        if not source.exists():
            raise FileNotFoundError(f"Local source file not found: {source_file}")

        mkdir_result = self.execute(cluster_id, f"mkdir -p {shlex.quote(remote_workdir)}")
        if not mkdir_result["success"]:
            raise RuntimeError(mkdir_result["stderr"] or "Failed to create remote workdir")

        staged = self._stage_source(cluster_id=cluster_id, source=source, remote_workdir=remote_workdir)
        remote_source = staged["remote_source"]
        resolved_entry_source = entry_source or staged["entry_source"]

        if not partition:
            sinfo = self.execute(cluster_id, "sinfo")
            if not sinfo["success"]:
                raise RuntimeError(sinfo["stderr"] or "Failed to inspect partitions")
            partition = self._pick_partition(sinfo["stdout"])
            if not partition:
                raise RuntimeError("No usable partition found")

        script_content = self._build_job_script(
            source_name=resolved_entry_source,
            binary_name=source.stem or "a.out",
            partition=partition,
            ntasks=ntasks,
            time_limit=time_limit,
            job_name=job_name,
            mode=mode,
            nodes=nodes,
            qos=qos,
        )
        script_name = "test_job.sh" if mode == "test" else "run_job.sh"
        tmp_dir = self.cluster_dir(cluster_id)
        tmp_dir.mkdir(parents=True, exist_ok=True)
        local_script = tmp_dir / f"{script_name}.tmp"
        local_script.write_text(script_content, encoding="utf-8")
        try:
            remote_script = f"{remote_workdir.rstrip('/')}/{script_name}"
            script_upload = self.upload(cluster_id, str(local_script), remote_script)
            if not script_upload["success"]:
                raise RuntimeError(script_upload.get("error") or "Failed to upload job script")
        finally:
            try:
                local_script.unlink()
            except OSError:
                pass

        submit = self.execute(cluster_id, f"cd {shlex.quote(remote_workdir)} && sbatch {shlex.quote(script_name)}")
        if not submit["success"]:
            raise RuntimeError(submit["stderr"] or "sbatch failed")

        return {
            "job_id": self._parse_job_id(submit["stdout"]),
            "partition": partition,
            "remote_workdir": remote_workdir,
            "remote_source": remote_source,
            "upload_strategy": staged["upload_strategy"],
            "uploaded_files": staged["uploaded_files"],
            "remote_script": remote_script,
            "mode": mode,
            "raw_submit_output": submit["stdout"],
            "backend": self._require_active(cluster_id).backend,
        }

    def _stage_source(self, *, cluster_id: str, source: Path, remote_workdir: str) -> Dict[str, Any]:
        if source.is_file():
            remote_source = f"{remote_workdir.rstrip('/')}/{source.name}"
            upload_result = self.upload(cluster_id, str(source), remote_source)
            if not upload_result["success"]:
                raise RuntimeError(upload_result.get("error") or "Failed to upload source file")
            return {
                "remote_source": remote_source,
                "entry_source": source.name,
                "upload_strategy": "single-file",
                "uploaded_files": 1,
            }

        files = [path for path in source.rglob("*") if path.is_file()]
        if not files:
            raise RuntimeError(f"Source directory is empty: {source}")

        remote_source_root = f"{remote_workdir.rstrip('/')}/{source.name}"
        mkdir_result = self.execute(cluster_id, f"mkdir -p {shlex.quote(remote_source_root)}")
        if not mkdir_result["success"]:
            raise RuntimeError(mkdir_result["stderr"] or "Failed to create remote source root")

        entry_source = self._pick_entry_source(source, files)
        if len(files) < 5:
            for file_path in files:
                relative = file_path.relative_to(source).as_posix()
                remote_target = f"{remote_source_root}/{relative}"
                remote_parent = remote_target.rsplit("/", 1)[0]
                parent_result = self.execute(cluster_id, f"mkdir -p {shlex.quote(remote_parent)}")
                if not parent_result["success"]:
                    raise RuntimeError(parent_result["stderr"] or f"Failed to create remote directory {remote_parent}")
                upload_result = self.upload(cluster_id, str(file_path), remote_target)
                if not upload_result["success"]:
                    raise RuntimeError(upload_result.get("error") or f"Failed to upload {relative}")
            return {
                "remote_source": remote_source_root,
                "entry_source": f"{source.name}/{entry_source}",
                "upload_strategy": "multi-file-direct",
                "uploaded_files": len(files),
            }

        tmp_dir = self.cluster_dir(cluster_id)
        archive_path = tmp_dir / f"{source.name}.tar.gz"
        with tarfile.open(archive_path, "w:gz") as tar:
            tar.add(source, arcname=source.name)
        try:
            remote_archive = f"{remote_workdir.rstrip('/')}/{archive_path.name}"
            upload_result = self.upload(cluster_id, str(archive_path), remote_archive)
            if not upload_result["success"]:
                raise RuntimeError(upload_result.get("error") or "Failed to upload archive")
            extract = self.execute(
                cluster_id,
                f"cd {shlex.quote(remote_workdir)} && tar -xzf {shlex.quote(archive_path.name)} && rm -f {shlex.quote(archive_path.name)}",
                timeout=180,
            )
            if not extract["success"]:
                raise RuntimeError(extract["stderr"] or "Failed to extract uploaded archive")
        finally:
            try:
                archive_path.unlink()
            except OSError:
                pass

        return {
            "remote_source": remote_source_root,
            "entry_source": f"{source.name}/{entry_source}",
            "upload_strategy": "archive-upload",
            "uploaded_files": len(files),
        }

    @staticmethod
    def _pick_entry_source(source: Path, files: List[Path]) -> str:
        candidates = [path for path in files if path.suffix.lower() in {".c", ".cc", ".cpp"}]
        if len(candidates) == 1:
            return candidates[0].relative_to(source).as_posix()
        named = [path for path in candidates if path.name == "hello_omp.c"]
        if named:
            return named[0].relative_to(source).as_posix()
        raise RuntimeError(
            "Source directory requires an explicit entry source. "
            "Provide a directory containing a single C/C++ entry file or extend submit_hpc_job to accept build commands."
        )

    @staticmethod
    def _find_gitbash_ssh() -> str | None:
        """Locate Git Bash's bundled ssh.exe (OpenSSH 9.7p1+ which supports -f and ControlMaster).

        Windows native OpenSSH (OpenSSH_for_Windows_9.5p2) does NOT support -f (fork),
        so we must use Git Bash's ssh.exe for interactive login with ControlMaster.
        """
        candidates = [
            r"C:\Program Files\Git\usr\bin\ssh.exe",
            r"C:\Program Files (x86)\Git\usr\bin\ssh.exe",
        ]
        for path in candidates:
            if Path(path).exists():
                return path
        return None

    def _resolve_backend(self) -> str:
        if self.backend in {"native", "wsl", "gitbash", "powershell"}:
            return self.backend
        if os.name == "nt":
            if Path(self.git_bash_path).exists():
                return "gitbash"
            return "powershell"
        return "native"

    def _control_path(self, cluster_id: str, backend: str) -> str:
        # Use consistent path format across all backends: ~/.hsagent/sessions/{cluster_id}/control.sock
        return str((self.cluster_dir(cluster_id) / "control.sock").resolve())

    def _control_path_for_connection(self, cluster_id: str, host: str, username: str, port: int, backend: str) -> str:
        """Return the ControlMaster socket path.

        Returns a Windows absolute path (e.g. C:\\Users\\ZXH\\.hsagent\\sessions\\cluster_id\\control.sock)
        which is used for:
        - File existence checks via Path().exists()
        - Storage in session.json metadata

        Before passing to ssh -S, convert via _control_path_for_ssh() to get the
        correct path format for the SSH binary being used.
        """
        # Use consistent path format across all backends
        return str((self.cluster_dir(cluster_id) / "control.sock").resolve())

    def _control_path_for_ssh(self, control_path: str, backend: str) -> str:
        """Convert a stored control_path to the format expected by the SSH binary.

        - gitbash: Convert Windows path (C:\\Users\\...) to Git Bash Unix path (/c/Users/...)
        - powershell: Keep Windows path (Windows OpenSSH uses Windows paths)
        - wsl/native: Return as-is
        """
        if backend == "gitbash" and os.name == "nt":
            return _windows_to_gitbash_path(control_path)
        return control_path

    @staticmethod
    def _is_wsl() -> bool:
        """Check if running in WSL environment."""
        if os.name != "nt":
            # Check if /proc/version contains WSL
            try:
                with open("/proc/version", "r") as f:
                    content = f.read()
                    return "WSL" in content or "Microsoft" in content
            except FileNotFoundError:
                pass
        return False

    def _map_local_path(self, local_path: str, backend: str) -> str:
        """Map a local file path for use in scp/ssh commands.

        For gitbash backend, scp.exe is Git Bash's version which expects Unix-style paths.
        For wsl backend, convert to /mnt/c/... paths.
        For powershell, use Windows native paths.
        For native backend:
            - In WSL environment: convert to /mnt/c/... paths
            - Otherwise: use Windows native paths

        IMPORTANT: For WSL/gitbash backends, the path conversion MUST be done
        using string operations BEFORE calling Path.resolve(), because:
        - Windows-style paths (d:\...) are NOT valid absolute paths in Posix
        - Path.resolve() would treat them as relative paths in WSL/Linux
        - This would incorrectly prepend the current working directory
        """
        if backend == "wsl" or (backend == "native" and self._is_wsl()):
            converted = _windows_to_wsl_path(local_path)
            return str(Path(converted).resolve())
        if backend == "gitbash":
            converted = _windows_to_gitbash_path(local_path)
            return str(Path(converted).resolve())
        return str(Path(local_path).resolve())

    def _expand_control_path(self, control_path: str, backend: str) -> str:
        """Expand a ControlMaster path for existence checking.

        Returns None for backends where we can't reliably check (wsl).
        For gitbash backend, returns Unix-style path since socket files are
        created by Git Bash's ssh in Unix path format.
        """
        if backend == "wsl":
            # WSL paths live in the Linux filesystem; skip file-existence check
            return None
        # Handle ~/ paths (e.g. stale session.json from an older version)
        expanded_path = control_path
        if expanded_path.startswith("~/") or expanded_path == "~":
            expanded_path = str(Path.home() / expanded_path[2:]) if expanded_path.startswith("~/") else str(Path.home())
        
        # For gitbash backend, convert to Unix-style path since socket files
        # are created by Git Bash's ssh in Unix path format
        if backend == "gitbash" and os.name == "nt":
            return _windows_to_gitbash_path(expanded_path)
        
        return expanded_path

    def _run_process(
        self,
        args: List[str],
        *,
        backend: str,
        interactive: bool = False,
        timeout: int | None = None,
    ) -> subprocess.CompletedProcess[str]:
        if backend == "wsl":
            shell_cmd = " ".join(self._shell_quote(arg, backend) for arg in args)
            full = ["wsl", "-d", self.wsl_distro, "--", "bash", "-lc", shell_cmd]
            if interactive:
                result = subprocess.run(full, timeout=timeout)
                return subprocess.CompletedProcess(full, result.returncode, "", "")
            # return subprocess.run(full, capture_output=True, text=True, timeout=timeout)
            return subprocess.run(full, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)

        if backend == "gitbash":
            # Git Bash backend: ALL ssh/scp commands use Git Bash's ssh.exe (OpenSSH 9.7p1)
            # because the ControlMaster socket is created by Git Bash SSH and only its own
            # ssh.exe can interact with it.  Windows native OpenSSH (9.5p2) creates different
            # socket types (named pipes vs Unix sockets) and cannot share the socket.
            #
            # Non-interactive commands run via: bash.exe -lc "ssh ..." with capture_output
            # Interactive commands (login) open a popup window via a temporary .cmd script.
            if not self._gitbash_ssh:
                raise RuntimeError(
                    "Git Bash ssh.exe not found. Cannot use gitbash backend. "
                    "Please install Git for Windows from https://git-scm.com/"
                )
            # Replace ssh/scp in args with Git Bash versions
            gitbash_args = list(args)
            if gitbash_args and Path(gitbash_args[0]).name in ("ssh.exe", "ssh"):
                # Convert Windows path to Git Bash path format (/c/...)
                gitbash_args[0] = _windows_to_gitbash_path(self._gitbash_ssh)
            elif gitbash_args and Path(gitbash_args[0]).name in ("scp.exe", "scp"):
                gitbash_scp = str(Path(self._gitbash_ssh).parent / "scp.exe")
                if Path(gitbash_scp).exists():
                    # Convert Windows path to Git Bash path format (/c/...)
                    gitbash_args[0] = _windows_to_gitbash_path(gitbash_scp)
            # Build shell command for bash -lc
            # For paths with spaces, use double quotes (bash convention)
            # shlex.quote() produces single quotes which don't work well with spaces in bash
            def _bash_quote(arg: str) -> str:
                if " " in arg or "'" in arg:
                    # Use double quotes for paths with spaces or single quotes
                    escaped = arg.replace('"', '\\"')
                    return f'"{escaped}"'
                return shlex.quote(arg)
            shell_cmd = " ".join(_bash_quote(arg) for arg in gitbash_args)
            if interactive:
                # Interactive login: run directly in current terminal for password/OTP input
                # Use bash -lc to execute the SSH command with Git Bash's ssh binary
                full = [self.git_bash_path, "-lc", shell_cmd]
                result = subprocess.run(full, timeout=timeout)
                # Return a CompletedProcess with empty stdout/stderr (not captured in interactive mode)
                return subprocess.CompletedProcess(result.args, result.returncode, "", "")
            else:
                # Non-interactive: run via bash.exe -lc with capture_output.
                # This ensures the same ssh.exe binary is used for socket operations.
                full = [self.git_bash_path, "-lc", shell_cmd]
                return subprocess.run(full, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)

        if backend == "powershell":
            # Powershell backend: use Windows built-in OpenSSH (ssh.exe in System32/OpenSSH)
            # Expand ~/  to %USERPROFILE% for Windows OpenSSH compatibility
            def _expand_tilde(arg: str) -> str:
                if arg.startswith("~/") or arg == "~":
                    home = Path.home()
                    return str(home / arg[2:]) if arg.startswith("~/") else str(home)
                return arg

            expanded_args = [_expand_tilde(a) for a in args]
            if interactive:
                # Open a new console window for password/OTP input.
                # Use a temporary .cmd script to avoid PowerShell argument quoting issues.
                ssh_cmd = " ".join(f'"{a}"' if " " in a else a for a in expanded_args)
                tmp_cmd = self.bridge_dir / "_ssh_login.tmp.cmd"
                tmp_cmd.write_text(
                    f"@echo off\r\n{ssh_cmd}\r\nif errorlevel 1 (\r\n"
                    f"  echo SSH login failed.\r\n"
                    f") else (\r\n"
                    f"  echo SSH login succeeded.\r\n"
                    f")\r\n"
                    f"echo.\r\npause\r\n",
                    encoding="utf-8",
                )
                try:
                    result = subprocess.run(
                        ["cmd", "/c", f'start /wait "" "{tmp_cmd}"'],
                        timeout=timeout,
                    )
                    return subprocess.CompletedProcess(["cmd"], result.returncode, "", "")
                finally:
                    try:
                        tmp_cmd.unlink(missing_ok=True)
                    except OSError:
                        pass
            return subprocess.run(expanded_args, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace")

        return subprocess.run(
            args,
            timeout=timeout,
            stdin=subprocess.DEVNULL if not interactive else None,
            capture_output=not interactive,
            text=not interactive,
        )

    def _shell_quote(self, arg: str, backend: str) -> str:
        if backend == "gitbash" and arg.startswith("~/"):
            return shlex.quote(f"{_gitbash_home()}/{arg[2:]}")
        if backend == "wsl" and arg.startswith("~/"):
            return shlex.quote(f"$HOME/{arg[2:]}")
        return shlex.quote(arg)

    def _cleanup_dead_socket(self, cluster_id: str) -> None:
        """Remove a stale ControlMaster socket file so the next SSH attempt creates a fresh connection."""
        metadata = self._load_metadata(cluster_id)
        if metadata is None:
            return
        socket_path = self._expand_control_path(metadata.control_path, metadata.backend)
        if socket_path and Path(socket_path).exists():
            try:
                Path(socket_path).unlink()
            except OSError:
                pass
        # Also mark session inactive so _require_active will raise on next call
        self._write_last_check(cluster_id, {
            "active": False,
            "cluster_id": cluster_id,
            "error_type": "connection_reset_cleaned",
            "detail": "Stale ControlMaster socket removed after Connection reset by peer.",
            "checked_at": _utc_now(),
        })

    def _is_connection_reset(self, stderr: str) -> bool:
        """Check if stderr indicates a dead ControlMaster connection."""
        return "Connection reset by peer" in stderr or "mux_client_request_session" in stderr

    def _require_active(self, cluster_id: str) -> SessionMetadata:
        status = self.status(cluster_id)
        if not status["active"]:
            raise RuntimeError(
                f"Missing active HPC session for cluster {cluster_id}. "
                f"Run: hsagent-bridge hpc login --cluster {cluster_id} --host <host> --user <user> --port 22"
            )
        metadata = self._load_metadata(cluster_id)
        if metadata is None:
            raise RuntimeError(f"Missing session metadata for cluster {cluster_id}")
        return metadata

    def _load_metadata(self, cluster_id: str) -> SessionMetadata | None:
        path = self.session_paths(cluster_id)["session"]
        if not path.exists():
            return None
        return SessionMetadata(**json.loads(path.read_text(encoding="utf-8")))

    def _write_last_check(self, cluster_id: str, payload: Dict[str, Any]) -> None:
        paths = self.session_paths(cluster_id)
        paths["base"].mkdir(parents=True, exist_ok=True)
        paths["last_check"].write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    @staticmethod
    def _pick_partition(sinfo_output: str) -> str | None:
        candidates: list[str] = []
        fallback: list[str] = []
        for raw_line in sinfo_output.splitlines():
            line = raw_line.strip()
            if not line or line.lower().startswith("partition"):
                continue
            parts = line.split()
            if not parts:
                continue
            partition = parts[0].rstrip("*")
            fallback.append(partition)
            if partition.lower() in {"test", "debug"}:
                candidates.append(partition)
        if candidates:
            return candidates[0]
        return fallback[0] if fallback else None

    @staticmethod
    def _parse_job_id(stdout: str) -> str | None:
        for line in stdout.splitlines():
            line = line.strip()
            if line.startswith("Submitted batch job "):
                return line.split()[-1]
        return None

    @staticmethod
    def _build_job_script(
        *,
        source_name: str,
        binary_name: str,
        partition: str,
        ntasks: int,
        time_limit: str,
        job_name: str,
        mode: str,
        nodes: int,
        qos: str,
    ) -> str:
        lines = [
            "#!/bin/bash",
            f"#SBATCH -J {job_name}",
            f"#SBATCH -o {'test' if mode == 'test' else 'prod'}-%j.log",
            f"#SBATCH -p {partition}",
            f"#SBATCH -N {nodes}",
            f"#SBATCH -n {ntasks}",
            f"#SBATCH --time={time_limit}",
        ]
        if qos:
            lines.append(f"#SBATCH --qos={qos}")
        lines.extend(
            [
                "",
                'cd "$SLURM_SUBMIT_DIR"',
                ". /etc/profile.d/modules.sh 2>/dev/null || true",
                "module purge || true",
                f"gcc -fopenmp {shlex.quote(source_name)} -o {shlex.quote(binary_name)}",
                f"export OMP_NUM_THREADS={ntasks}",
                f"./{shlex.quote(binary_name)}",
                "",
            ]
        )
        return "\n".join(lines)
