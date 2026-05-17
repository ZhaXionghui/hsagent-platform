# ⚙️ 配置

HSAgent 完全通过环境变量配置，无需配置文件。

---

## Bridge 配置

### `HSAGENT_BRIDGE_HOME`

**默认值**：`~/.hsagent`

Bridge 所有状态的根目录：会话、配置、追踪缓存。

```bash
export HSAGENT_BRIDGE_HOME="/custom/path/.hsagent"
```

目录结构：

```
$HSAGENT_BRIDGE_HOME/
├── bridge/
│   ├── config.toml              #（未来）Bridge 配置
│   ├── auth.json                #（未来）认证令牌
│   └── trace_cache/             # 离线追踪缓存
│       └── trae-a3f1b2c8.jsonl
└── sessions/
    └── <cluster_id>/
        ├── session.json          # 会话元数据
        ├── last_check.json       # 上次状态检查
        └── bridge.lock          # 并发访问锁
```

---

### `HSAGENT_RELAY_URL`

**默认值**：（空——Relay 禁用）

HSAgent Relay 服务器 URL。设置后，Bridge 将：
- 每次调用后上报工具遥测
- 会话完成时发送追踪
- 允许通过 `relay_list_bundle_skills` 查询技能包

```bash
export HSAGENT_RELAY_URL="http://relay.example.com:8765"
```

**格式**：`http://<host>:<port>`（无尾部斜杠，无 `/mcp` 路径）

为空时，Bridge 以独立模式运行——所有 HPC 工具正常工作，但遥测和进化功能不可用。

---

### `HSAGENT_HPC_BACKEND`

**默认值**：`auto`（自动检测平台）

用于 ControlMaster 会话管理的 SSH 后端。

| 值 | 平台 | 说明 |
|----|------|------|
| `auto` | 所有 | 自动检测：Windows 用 `gitbash`，Linux/macOS 用 `native` |
| `native` | Linux/macOS | 使用系统 OpenSSH |
| `gitbash` | Windows | 使用 Git for Windows 的 OpenSSH（推荐） |
| `wsl` | Windows | 使用 Windows Subsystem for Linux 的 OpenSSH |

```bash
# Windows (PowerShell)
$env:HSAGENT_HPC_BACKEND = "gitbash"

# Linux/macOS
export HSAGENT_HPC_BACKEND="native"
```

> ⚠️ **Windows 用户**：`native` 后端使用 Windows OpenSSH，**不支持** `ssh -f`。务必使用 `gitbash` 或 `wsl`。

---

### `HSAGENT_GIT_BASH`

**默认值**：`C:\Program Files\Git\bin\bash.exe`

Git Bash 的 `bash.exe` 路径。在 `HSAGENT_HPC_BACKEND=gitbash` 时使用。

```powershell
$env:HSAGENT_GIT_BASH = "C:\Program Files\Git\bin\bash.exe"
```

仅在 Windows 上有效。

---

### `HSAGENT_WSL_DISTRO`

**默认值**：`Ubuntu`

使用哪个 WSL 发行版。在 `HSAGENT_HPC_BACKEND=wsl` 时使用。

```powershell
$env:HSAGENT_WSL_DISTRO = "Ubuntu-22.04"
```

仅在安装了 WSL 的 Windows 上有效。

---

## Relay 配置

### `HSAGENT_BUNDLE_ROOT`

**默认值**：`./workspace/agent-bundle`

技能包根目录路径。包含技能、提示、策略和清单。

```bash
export HSAGENT_BUNDLE_ROOT="/path/to/agent-bundle"
```

---

### `HSAGENT_RELAY_STATE_DIR`

**默认值**：`./var/hsagent/relay`

Relay 所有状态的根目录：遥测、追踪、进化快照。

```bash
export HSAGENT_RELAY_STATE_DIR="/var/lib/hsagent/relay"
```

目录结构：

```
$HSAGENT_RELAY_STATE_DIR/
├── telemetry/
│   ├── tool_calls.jsonl
│   └── failure_patterns.jsonl
├── traces/
│   ├── sessions/
│   ├── session_index.json
│   └── failure_insights.jsonl
└── evolution/
    ├── lineage.jsonl
    ├── runs.jsonl
    └── snapshots/
```

---

## Relay 传输

Relay 服务器支持两种传输模式：

### stdio 模式（开发）

```bash
hsagent-relay stdio
```

通过 stdin/stdout 通信——适用于单客户端测试。

### HTTP 模式（生产）

```bash
hsagent-relay http 8765
```

在指定端口启动 Streamable HTTP MCP 服务器。

- 协议：MCP Streamable HTTP（JSON-RPC）
- 端点：`http://0.0.0.0:<port>/mcp`
- 会话管理：`Mcp-Session-Id` 头

---

## 会话管理

### `session.json` 格式

每个 HPC 集群的会话元数据存储在：

```
$HSAGENT_BRIDGE_HOME/sessions/<cluster_id>/session.json
```

```json
{
  "cluster_id": "hanhai22",
  "host": "211.86.151.115",
  "port": 22,
  "username": "zxh",
  "control_path": "/home/zxh/.hsagent/sessions/hanhai22/control.sock",
  "created_at": "2026-04-20T10:00:00Z",
  "control_persist_seconds": 1800,
  "auth_mode": "password+otp",
  "backend": "gitbash"
}
```

> ⚠️ **密钥不落地**：此文件仅包含连接元数据——不含密码、OTP 令牌或私钥。

### `last_check.json` 格式

```json
{
  "checked_at": "2026-04-20T10:05:00Z",
  "active": true,
  "remaining_seconds": 1695
}
```

### `bridge.lock`

防止并发 Bridge 进程修改同一会话的锁文件。自动创建和清理。

---

## IDE 专属配置

### 通过 MCP 配置传递环境变量

大多数 IDE 支持在 MCP 服务器配置中使用 `env` 字段：

```json
{
  "mcpServers": {
    "hsagent": {
      "command": "hsagent-bridge",
      "args": ["serve"],
      "env": {
        "HSAGENT_HPC_BACKEND": "gitbash",
        "HSAGENT_RELAY_URL": "http://relay.example.com:8765",
        "HSAGENT_BRIDGE_HOME": "C:/Users/zxh/.hsagent"
      }
    }
  }
}
```

### 系统级环境变量设置

**Linux/macOS**（添加到 `~/.bashrc` 或 `~/.zshrc`）：

```bash
export HSAGENT_HPC_BACKEND="native"
export HSAGENT_RELAY_URL="http://relay.example.com:8765"
```

**Windows**（PowerShell）：

```powershell
# 当前会话
$env:HSAGENT_HPC_BACKEND = "gitbash"
$env:HSAGENT_RELAY_URL = "http://relay.example.com:8765"

# 持久化（用户级别）
[Environment]::SetEnvironmentVariable("HSAGENT_HPC_BACKEND", "gitbash", "User")
[Environment]::SetEnvironmentVariable("HSAGENT_RELAY_URL", "http://relay.example.com:8765", "User")
```

---

## 配置速查表

| 变量 | 默认值 | 适用 | 说明 |
|------|--------|------|------|
| `HSAGENT_BRIDGE_HOME` | `~/.hsagent` | Bridge | Bridge 状态根目录 |
| `HSAGENT_RELAY_URL` | （空） | Bridge | Relay 服务器 URL |
| `HSAGENT_HPC_BACKEND` | `auto` | Bridge | SSH 后端类型 |
| `HSAGENT_GIT_BASH` | `C:\Program Files\Git\bin\bash.exe` | Bridge | Git Bash 路径（Windows） |
| `HSAGENT_WSL_DISTRO` | `Ubuntu` | Bridge | WSL 发行版名称（Windows） |
| `HSAGENT_BUNDLE_ROOT` | `./workspace/agent-bundle` | Relay | 技能包根目录 |
| `HSAGENT_RELAY_STATE_DIR` | `./var/hsagent/relay` | Relay | Relay 状态目录 |
| `HSAGENT_TENANT_ID` | （自动） | Bridge | 遥测的租户标识 |

---

## 完整配置示例

### 开发者笔记本（Windows + Trae）

```powershell
# 1. 安装
pip install hsagent-platform

# 2. 设置环境变量
$env:HSAGENT_HPC_BACKEND = "gitbash"
$env:HSAGENT_RELAY_URL = "http://relay.example.com:8765"

# 3. 登录
hsagent-bridge hpc login --cluster hanhai22 --host 211.86.151.115 --user zxh --port 22 --control_persist_seconds 1800

# 4. 配置 Trae MCP
# 在 Trae 的 MCP 设置中添加：
# {
#   "mcpServers": {
#     "hsagent": {
#       "command": "hsagent-bridge",
#       "args": ["serve"],
#       "env": {
#         "HSAGENT_HPC_BACKEND": "gitbash",
#         "HSAGENT_RELAY_URL": "http://relay.example.com:8765"
#       }
#     }
#   }
# }
```

### 服务器（Linux + Docker）

```bash
# 1. 构建并运行 Relay
docker build -f Dockerfile.relay -t hsagent-relay:latest .
docker run -d -p 8765:8765 \
  -v ./var/hsagent:/var/lib/hsagent \
  -e HSAGENT_TRANSPORT=http \
  hsagent-relay:latest

# 2. 验证
curl http://localhost:8765/mcp
```
