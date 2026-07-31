from __future__ import annotations

from fastmcp import FastMCP

from hsagent.core.agent import HSAgent
from hsagent.workspace import WorkspaceContract
from hsagent_mcp.adapters.hpc import HPCAdapter
from hsagent_mcp.config import get_hsagent_state_dir, get_workspace_dir, load_hpc_config
from hsagent_mcp.tasks.store import TaskStore
from hsagent_mcp.tools import connection, files, hsagent_tools, jobs, monitoring


def create_server() -> FastMCP:
    mcp = FastMCP("HSAgent-MCP")
    adapter = HPCAdapter(load_hpc_config())
    task_store = TaskStore(get_hsagent_state_dir())
    workspace = WorkspaceContract(get_workspace_dir())
    hsagent_core = HSAgent(workspace=workspace, state_dir=get_hsagent_state_dir())

    connection.register(mcp, adapter)
    files.register(mcp, adapter)
    jobs.register(mcp, adapter, task_store)
    monitoring.register(mcp, adapter)
    hsagent_tools.register(mcp, hsagent_core)
    return mcp
