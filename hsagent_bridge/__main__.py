from __future__ import annotations

import argparse
import sys

from hsagent_bridge.config import get_bridge_home, get_git_bash_path, get_hpc_backend, get_wsl_distro
from hsagent_bridge.session import HpcSessionManager


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="HSAgent local bridge")
    subparsers = parser.add_subparsers(dest="command")

    hpc = subparsers.add_parser("hpc", help="Manage local HPC ControlMaster sessions")
    hpc_sub = hpc.add_subparsers(dest="hpc_command")

    login = hpc_sub.add_parser("login", help="Establish local HPC session")
    login.add_argument("--cluster", required=True)
    login.add_argument("--host", required=True)
    login.add_argument("--user", required=True)
    login.add_argument("--port", type=int, default=22)
    login.add_argument("--control_persist_seconds", type=int, default=900)

    status = hpc_sub.add_parser("status", help="Check local HPC session")
    status.add_argument("--cluster", required=True)

    logout = hpc_sub.add_parser("logout", help="Close local HPC session")
    logout.add_argument("--cluster", required=True)

    execute = hpc_sub.add_parser("execute", help="Execute command on HPC cluster")
    execute.add_argument("--cluster", required=True)
    execute.add_argument("--command", required=True)
    execute.add_argument("--timeout", type=int, default=30)

    upload = hpc_sub.add_parser("upload", help="Upload file to HPC cluster")
    upload.add_argument("--cluster", required=True)
    upload.add_argument("--local_path", required=True)
    upload.add_argument("--remote_path", required=True)

    serve = subparsers.add_parser("serve", help="Run bridge MCP server")
    serve.add_argument("--transport", choices=["stdio"], default="stdio")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    sessions = HpcSessionManager(
        get_bridge_home(),
        backend=get_hpc_backend(),
        wsl_distro=get_wsl_distro(),
        git_bash_path=get_git_bash_path(),
    )

    if args.command == "hpc":
        if args.hpc_command == "login":
            print(
                sessions.login(
                    cluster_id=args.cluster,
                    host=args.host,
                    username=args.user,
                    port=args.port,
                    control_persist_seconds=args.control_persist_seconds,
                )
            )
            return 0
        if args.hpc_command == "status":
            print(sessions.status(args.cluster))
            return 0
        if args.hpc_command == "logout":
            print(sessions.logout(args.cluster))
            return 0
        if args.hpc_command == "execute":
            print(sessions.execute(args.cluster, args.command, args.timeout))
            return 0
        if args.hpc_command == "upload":
            print(sessions.upload(args.cluster, args.local_path, args.remote_path))
            return 0
        parser.error("Missing hpc subcommand")

    from hsagent_bridge.server import create_server

    mcp = create_server()
    mcp.run(transport="stdio")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
