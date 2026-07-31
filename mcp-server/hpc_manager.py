import os
import time
import threading
import subprocess
from pathlib import Path
import pexpect

from mcp.server.fastmcp import FastMCP

mcp = FastMCP("hpc-manager")

########################################
# SSH 状态机
########################################

class SSHState:
    INIT = "INIT"
    WAIT_PASSWORD = "WAIT_PASSWORD"
    WAIT_OTP = "WAIT_OTP"
    LOGGED_IN = "LOGGED_IN"
    FAILED = "FAILED"
    CLOSED = "CLOSED"


class SSHSession:

    def __init__(self):
        self.proc = None
        self.state = SSHState.CLOSED
        self.host = None
        self.user = None
        self.lock = threading.Lock()
        self.last_activity = time.time()

    def start(self, host: str, user: str):
        with self.lock:
            if self.proc and self.proc.isalive():
                return {"state": self.state, "info": "already_running"}

            self.host = host
            self.user = user

            cmd = f"ssh {user}@{host}"
            self.proc = pexpect.spawn(cmd, encoding="utf-8", timeout=20)
            self.state = SSHState.INIT

            return self._detect_state()

    def _detect_state(self):
        try:
            i = self.proc.expect([
                "yes/no",
                "[Pp]assword:",
                "[Vv]erification.*:",
                r"[#$]",
                pexpect.EOF,
                pexpect.TIMEOUT
            ])

            if i == 0:
                self.proc.sendline("yes")
                return self._detect_state()

            elif i == 1:
                self.state = SSHState.WAIT_PASSWORD

            elif i == 2:
                self.state = SSHState.WAIT_OTP

            elif i == 3:
                self.state = SSHState.LOGGED_IN

            elif i == 4:
                self.state = SSHState.FAILED

            else:
                self.state = SSHState.FAILED

        except Exception:
            self.state = SSHState.FAILED

        self.last_activity = time.time()
        return {"state": self.state}

    def send_secret(self, value: str):
        with self.lock:
            if not self.proc or not self.proc.isalive():
                self.state = SSHState.CLOSED
                return {"state": SSHState.CLOSED}

            self.proc.sendline(value)
            return self._detect_state()

    def is_alive(self):
        return self.proc is not None and self.proc.isalive()

    def close(self):
        with self.lock:
            if self.proc:
                self.proc.close()
            self.state = SSHState.CLOSED


########################################
# SSHFS 挂载管理
########################################

class MountManager:

    def __init__(self):
        self.mounts = {}
        self.lock = threading.Lock()

    def mount(self, remote: str, local: str):
        local_path = Path(local).expanduser()
        local_path.mkdir(parents=True, exist_ok=True)

        cmd = [
            "sshfs",
            "-o", "reconnect,ServerAliveInterval=15",
            remote,
            str(local_path)
        ]

        try:
            subprocess.check_call(cmd)
            with self.lock:
                self.mounts[str(local_path)] = remote
            return {"mounted": True, "local": str(local_path)}

        except subprocess.CalledProcessError as e:
            return {"mounted": False, "error": str(e)}

    def unmount(self, local: str):
        local_path = Path(local).expanduser()

        try:
            subprocess.check_call(["fusermount", "-u", str(local_path)])
            with self.lock:
                self.mounts.pop(str(local_path), None)
            return {"unmounted": True}

        except subprocess.CalledProcessError as e:
            return {"unmounted": False, "error": str(e)}

    def status(self):
        with self.lock:
            return dict(self.mounts)


########################################
# Watchdog
########################################

class Watchdog(threading.Thread):

    def __init__(self, ssh_session: SSHSession):
        super().__init__(daemon=True)
        self.ssh = ssh_session

    def run(self):
        while True:
            time.sleep(10)
            if self.ssh.proc and not self.ssh.is_alive():
                self.ssh.state = SSHState.FAILED


########################################
# Manager
########################################

class HPCManager:

    def __init__(self):
        self.ssh = SSHSession()
        self.mounts = MountManager()
        self.watchdog = Watchdog(self.ssh)
        self.watchdog.start()

manager = HPCManager()

########################################
# MCP Tools
########################################

@mcp.tool()
def initiate_ssh_session(host: str, user: str):
    return manager.ssh.start(host, user)


@mcp.tool()
def send_secret(value: str):
    return manager.ssh.send_secret(value)


@mcp.tool()
def mount_remote_fs(remote: str, local: str):
    if manager.ssh.state != SSHState.LOGGED_IN:
        return {"error": "ssh_not_logged_in"}
    return manager.mounts.mount(remote, local)


@mcp.tool()
def unmount_remote_fs(local: str):
    return manager.mounts.unmount(local)


@mcp.tool()
def get_status():
    return {
        "ssh_state": manager.ssh.state,
        "ssh_alive": manager.ssh.is_alive(),
        "mounts": manager.mounts.status()
    }


########################################

if __name__ == "__main__":
    mcp.run(transport="stdio")
