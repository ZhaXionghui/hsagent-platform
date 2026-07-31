from __future__ import annotations

from hsagent_mcp.envelope import ok


def register(mcp, adapter):
    @mcp.tool()
    def get_hpc_nodes():
        return ok("Node status fetched.", data={"nodes": adapter.get_node_status()})

    @mcp.tool()
    def get_hpc_alerts():
        return ok("Alerts fetched.", data={"alerts": adapter.get_alerts()})

    @mcp.tool()
    def get_hpc_performance_report():
        return ok("Performance report fetched.", data=adapter.get_performance_report())
