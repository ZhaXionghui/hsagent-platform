from __future__ import annotations

import os
from pathlib import Path


def get_bridge_home() -> Path:
    return Path(os.getenv("HSAGENT_BRIDGE_HOME", Path.home() / ".hsagent")).resolve()


def get_relay_url() -> str:
    return os.getenv("HSAGENT_RELAY_URL", "").strip()


def get_hpc_backend() -> str:
    return os.getenv("HSAGENT_HPC_BACKEND", "auto").strip().lower()


def get_wsl_distro() -> str:
    return os.getenv("HSAGENT_WSL_DISTRO", "Ubuntu").strip()


def get_git_bash_path() -> str:
    return os.getenv("HSAGENT_GIT_BASH", r"C:\Program Files\Git\bin\bash.exe").strip()
