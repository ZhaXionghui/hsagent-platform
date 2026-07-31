from __future__ import annotations

from hsagent_mcp.envelope import fail, ok


def register(mcp, adapter):
    @mcp.tool()
    def execute_hpc_command(command: str, timeout: int = 30):
        result = adapter.execute(command, timeout=timeout)
        if result.get("success"):
            return ok("Command executed successfully.", data=result)
        return fail("Failed to execute command.", error=str(result.get("stderr", "")), data=result)

    @mcp.tool()
    def upload_hpc_file(local_path: str, remote_path: str):
        result = adapter.upload(local_path, remote_path)
        if result.get("success"):
            return ok("File uploaded successfully.", data=result)
        return fail("Failed to upload file.", error=str(result.get("error", "")), data=result)

    @mcp.tool()
    def download_hpc_file(remote_path: str, local_path: str):
        result = adapter.download(remote_path, local_path)
        if result.get("success"):
            return ok("File downloaded successfully.", data=result)
        return fail("Failed to download file.", error=str(result.get("error", "")), data=result)
