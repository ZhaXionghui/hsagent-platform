#!/bin/bash
set -e

MCP_CONFIG_DIR="/home/coder/.local/share/code-server/User/globalStorage/rooveterinaryinc.roo-cline/settings"
mkdir -p "$MCP_CONFIG_DIR"

cat > "$MCP_CONFIG_DIR/mcp_settings.json" <<EOF
{
  "mcpServers": {
    "hsagent": {
      "command": "python3",
      "args": ["/home/coder/mcp-server/main.py"],
      "disabled": false,
      "alwaysAllow": []
    }
  }
}
EOF

# 预创建持久化目录（挂载到 ./var/hsagent volume）
mkdir -p \
  /var/lib/hsagent/workspaces/prod \
  /var/lib/hsagent/workspaces/research \
  /var/lib/hsagent/workspaces/candidates \
  /var/lib/hsagent/registry/logs \
  /var/lib/hsagent/registry/artifacts \
  /var/lib/hsagent/git \
  /var/lib/hsagent/cache/model \
  /var/lib/hsagent/cache/benchmark \
  /var/lib/hsagent/evolution/roo_skills/snapshots \
  /var/lib/hsagent/tasks

echo "MCP Agent configured: hsagent"
echo "Persistent dirs ready under /var/lib/hsagent"
exec code-server --bind-addr 0.0.0.0:8080 --auth password .
