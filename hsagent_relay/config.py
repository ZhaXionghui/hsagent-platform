from __future__ import annotations

import os
from pathlib import Path


def get_relay_state_dir() -> Path:
    return Path(os.getenv("HSAGENT_RELAY_STATE_DIR", "./var/hsagent/relay")).resolve()


def get_bundle_root() -> Path:
    return Path(os.getenv("HSAGENT_BUNDLE_DIR", "./workspace/agent-bundle")).resolve()
