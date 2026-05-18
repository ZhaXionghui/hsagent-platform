# 🔐 服务器 连接管理

HSAgent 使用 SSH ControlMaster 管理服务器 集群的 SSH 连接——这是 OpenSSH 内置的功能，可将多个 SSH 会话复用到同一条 TCP 连接上。

---

## ControlMaster 工作原理

```
你的机器                                服务器 登录节点
─────────────                          ──────────────

hsagent-bridge hpc login ──────────→   SSH 认证
  (密码 + OTP)                          (仅需一次)

                                       ↓ ControlMaster socket 已创建

execute_hpc_command ──────────────→    复用已有 socket
  (无需密码)                            (无需重新认证)

upload_hpc_file ─────────────────→    复用已有 socket
  (无需密码)                            (无需重新认证)

submit_hpc_job ──────────────────→    复用已有 socket
  (无需密码)                            (无需重新认证)

                 ... ControlPersist 过期后 ...

execute_hpc_command ──────────────→    ❌ Socket 已过期
  → 返回 "missing_hpc_session"          需要重新登录
```

**核心优势：**
- **一次登录** — 每个会话只需输入一次密码 + OTP
- **密钥不落地** — HSAgent 从不存储你的密码或 OTP
- **自动清理** — 过期 socket 自动检测并清理

---

## CLI 命令

### `hpc login` — 建立 SSH 会话

```bash
hsagent-bridge hpc login \
  --cluster <cluster_id> \
  --host <hostname> \
  --user <username> \
  --port <port> \
  --control_persist_seconds <seconds>
```

| 参数 | 必填 | 默认值 | 说明 |
|------|------|--------|------|
| `--cluster` | ✅ | — | 服务器唯一标识（如 `aliyun`） |
| `--host` | ✅ | — | 登录节点主机名或 IP |
| `--user` | ✅ | — | 服务器 用户名 |
| `--port` | 否 | 22 | SSH 端口 |
| `--control_persist_seconds` | 否 | 900 | 会话空闲后保持时间（秒） |

**示例：**

```bash
hsagent-bridge hpc login \
  --cluster aliyun \
  --host 47.100.27.243 \
  --user root \
  --port 22 \
  --control_persist_seconds 1800
```

执行后将：
1. 检查 `aliyun` 是否已有 ControlMaster socket
2. 如果 socket 活跃 → 返回 "already logged in"
3. 如果没有 socket → 在终端提示输入密码 + OTP
4. 建立 SSH ControlMaster 连接，`ControlPersist=1800`
5. 将会话元数据保存到 `~/.hsagent/sessions/aliyun/`

![成功登录服务器](./images/getting-start-aliyunlogin.png)

### `hpc status` — 检查会话状态

```bash
hsagent-bridge hpc status --cluster <cluster_id>
```

**示例：**

```bash
hsagent-bridge hpc status --cluster aliyun
```

**返回字段：**

| 字段 | 类型 | 说明 |
|------|------|------|
| `cluster_id` | string | 服务器标识 |
| `active` | boolean | SSH 会话是否活跃 |
| `host` | string | 登录节点主机名 |
| `username` | string | 服务器 用户名 |
| `port` | int | SSH 端口 |
| `backend` | string | 使用的 SSH 后端（native/gitbash/wsl） |
| `control_persist_remaining_seconds` | int | 预计剩余秒数 |

![服务器 status 显示活跃会话](./images/getting-start-aliyunstats.png)

### `hpc logout` — 关闭会话

```bash
hsagent-bridge hpc logout --cluster <cluster_id>
```

执行后将：
1. 发送 `ssh -O exit` 优雅关闭 ControlMaster
2. 清理 socket 文件
3. 移除会话元数据

**示例：**

```bash
hsagent-bridge hpc logout --cluster aliyun
```

![成功登出服务器](./images/logout.png)

---

## MCP 工具：`hpc_login`

当从 AI 助手调用（MCP 模式）时，`hpc_login` 的工作方式略有不同，因为交互式密码提示会破坏 JSON-RPC 协议流。

**工作流程：**

1. AI 调用 `hpc_login(cluster="aliyun", host="211.86.151.115", user="zxh")`
2. 如果会话已活跃 → 立即返回成功
3. 如果没有会话 → 返回 `missing_hpc_session` 错误及指引：
   ```
   需要操作：
   请用户在独立终端中运行：

   hsagent-bridge hpc login --cluster aliyun --host 47.100.27.243 --user root --port 22

   用户完成登录后，再次调用 hpc_login 验证。
   ```
4. 用户在终端手动登录
5. AI 再次调用 `hpc_login` → 验证会话已激活

**参数：**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `cluster` | string | ✅ | 服务器标识 |
| `host` | string | ✅ | 登录节点主机名 |
| `user` | string | ✅ | 服务器 用户名 | 
| `port` | int | 否 | SSH 端口（默认：22） |
| `control_persist_seconds` | int | 否 | 会话持久时间（默认：900） |

![AI 助手检测到缺失会话并提示用户登录](./images/login-remind.png)

---

## Windows 后端详情

HSAgent 在 Windows 上支持多种 SSH 后端。后端决定了使用哪个 `ssh.exe` 二进制文件。

### 后端选择

通过环境变量设置：

```powershell
# $env:HSAGENT_HPC_BACKEND = "gitbash"   # 套接字无法持久化
# $env:HSAGENT_HPC_BACKEND = "native"  # Windows OpenSSH（功能受限）
$env:HSAGENT_HPC_BACKEND = "wsl"     # WSL OpenSSH
```

- Windows → 默认使用 `wsl`
- Linux/macOS → 使用 `native`

### WSL 后端

使用 Windows Subsystem for Linux 的 OpenSSH。Socket 文件位于 WSL 的 `/root/.hsagent/` 下。

```powershell
$env:HSAGENT_HPC_BACKEND = "wsl"
$env:HSAGENT_WSL_DISTRO = "Ubuntu"    # 指定 WSL 发行版
```

### Native 后端（功能受限）

使用 Windows 内置 OpenSSH。**不推荐**——不支持 `ssh -f`（后台 fork）。

---

## 会话状态目录

HSAgent 将所有会话数据存储在 `~/.hsagent/` 下：

```
~/.hsagent/
├── bridge/
│   ├── config.toml              # Bridge 配置（未来）
│   ├── auth.json                # 认证令牌（未来）
│   └── trace_cache/             # 离线追踪缓存
│       └── claude-code-a3f1b2c8.jsonl
└── sessions/
    └── hanhai22/
        ├── session.json         # 会话元数据（不含密码！）
        ├── last_check.json      # 上次状态检查结果
        └── bridge.lock          # 并发访问锁文件
```

**`session.json` 示例：**

```json
{
  "cluster_id": "aliyun",
  "host": "47.100.27.243",
  "port": 22,
  "username": "root",
  "control_path": "/home/zxh/.hsagent/sessions/aliyun/control.sock",
  "created_at": "2026-04-20T10:00:00Z",
  "control_persist_seconds": 1800,
  "auth_mode": "password+otp",
  "backend": "wsl"
}
```

> ⚠️ **密钥不落地**：`session.json` 仅包含连接元数据——不含密码、OTP 令牌或私钥。

---

## 故障排除

### "No active SSH session found"

**原因**：ControlMaster 会话过期或从未创建。

**解决**：在独立终端重新登录：

```bash
hsagent-bridge hpc login --cluster my-cluster --host ... --user ...
```

### "ControlSocket already exists, disabling multiplexing"

**原因**：上次会话残留的 socket 文件。

**解决**：HSAgent 自动检测并清理过期 socket。如果问题持续：

```bash
# 手动清理
rm ~/.ssh/control_<host>_<port>_<user>    # Linux/macOS
# 或在 Windows (Git Bash)：
rm ~/.ssh/control_<host>_<port>_<user>
```

### OTP 窗口过期

**原因**：`ControlPersist` 超时（默认：900 秒 / 15 分钟）。

**解决**：登录时设置更长的持久时间：

```bash
hsagent-bridge hpc login --cluster my-cluster --host ... --user ... --control_persist_seconds 7200
```

> 💡 **提示**：许多 HPC 站点的 OTP 有效期为 30-60 分钟。将 `control_persist_seconds` 设为与你站点策略匹配的值。
