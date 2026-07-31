from __future__ import annotations

from hsagent_mcp.envelope import fail, ok


def register(mcp, adapter):
    @mcp.tool()
    def connect_to_hpc(
        host: str,
        username: str,
        port: int = 22,
        password: str = "",
        verification_code: str = "",
    ):
        try:
            data = adapter.connect(
                host=host,
                username=username,
                port=port,
                password=password,
                verification_code=verification_code,
            )
            return ok("Connected to HPC successfully.", data=data)
        except Exception as exc:
            return fail(
                "Failed to connect to HPC.",
                error=str(exc),
                data={"command_hint": f"bash ~/project/setup_ssh_session.sh {host} {username} {port}"},
            )

    @mcp.tool()
    def get_connection_status():
        return ok(
            "Connection status fetched.",
            data={
                "status": "connected" if adapter.connection_status.connected else "disconnected",
                "last_connection_time": adapter.connection_status.last_connection_time,
                "error_message": adapter.connection_status.error_message,
                "config": adapter.config.as_public_dict(),
                "control_master": {
                    "available": adapter.control_master_ready(),
                    "control_path": adapter.control_path(),
                },
            },
        )

    @mcp.tool()
    def get_control_master_status():
        if not adapter.config.is_configured():
            return fail("HPC connection is not configured.")
        return ok(
            "ControlMaster status fetched.",
            data={"available": adapter.control_master_ready(), "control_path": adapter.control_path()},
        )
