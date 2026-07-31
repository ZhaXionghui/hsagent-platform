from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Dict


@dataclass
class HPCConfig:
    host: str = ""
    username: str = ""
    password: str = ""
    port: int = 22
    verification_code: str = ""

    def is_configured(self) -> bool:
        return bool(self.host and self.username)

    def as_public_dict(self) -> Dict[str, object]:
        return {
            "host": self.host,
            "username": self.username,
            "port": self.port,
        }

    def update(
        self,
        *,
        host: str,
        username: str,
        port: int = 22,
        password: str = "",
        verification_code: str = "",
    ) -> None:
        self.host = host
        self.username = username
        self.port = port
        self.password = password
        self.verification_code = verification_code


def load_hpc_config() -> HPCConfig:
    return HPCConfig(
        host=os.getenv("HPC_HOST", ""),
        username=os.getenv("HPC_USER", ""),
        password=os.getenv("HPC_PASSWORD", ""),
        port=int(os.getenv("HPC_PORT", "22")),
        verification_code=os.getenv("HPC_VERIFICATION_CODE", ""),
    )


def get_hsagent_state_dir() -> Path:
    return Path(os.getenv("HSAGENT_STATE_DIR", "/var/lib/hsagent")).resolve()


def get_workspace_dir() -> Path:
    return Path(os.getenv("HSAGENT_WORKSPACE_DIR", "/home/coder/project/hsagent")).resolve()


def get_evolution_persist_dir() -> Path:
    """演化 lineage/snapshots 持久化根目录（挂载到 volume 确保跨重启保存）。"""
    return Path(os.getenv("HSAGENT_EVOLUTION_DIR", "/var/lib/hsagent/evolution")).resolve()


def get_roo_workspace_dir() -> Path:
    """Roo skills workspace 目录（默认对应容器内 .roo/ 挂载位置）。"""
    return Path(os.getenv("HSAGENT_ROO_WORKSPACE_DIR", "/home/coder/project/.roo")).resolve()
