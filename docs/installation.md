# 📦 安装

HSAgent 以 Python 包形式分发，可根据你的环境选择多种安装方式。

---

## 系统要求

| 要求 | 版本 | 说明 |
|------|------|------|
| Python | ≥ 3.11 | 必需 |
| pip | 最新版 | 包管理器 |
| SSH 客户端 | 任意 OpenSSH | 用于 HPC 连接 |
| Git for Windows | 最新版 | **仅 Windows** — 提供支持 ControlMaster 的 OpenSSH |

---

## 方式 1：pip 安装（推荐）

```bash
pip install hsagent-platform
```

安装后提供两个 CLI 入口：

- `hsagent-bridge` — 本地 MCP 桥接服务器
- `hsagent-relay` — 远端 MCP 中继服务器（用于服务端部署）

验证：

```bash
hsagent-bridge --help
hsagent-relay --help
```

> 📷 **[截图：成功 pip 安装输出]**

### 包含依赖

| 包 | 用途 |
|----|------|
| `fastmcp` | MCP 协议实现（stdio + Streamable HTTP） |
| `paramiko` | SSH 备用后端 |
| `httpx` | Relay HTTP 客户端（纯 Python，预编译 wheel） |
| `uvicorn` | Relay HTTP 传输的 ASGI 服务器 |

---

## 方式 2：uvx 零安装（快速体验）

如果你已安装 [uv](https://github.com/astral-sh/uv)，可以不安装直接运行：

```bash
uvx --from hsagent-platform hsagent-bridge serve
```

或运行 CLI：

```bash
uvx --from hsagent-platform hsagent-bridge hpc login --cluster my-cluster --host login.example.com --user alice
```

---

## 方式 3：离线 Wheel（隔离网络环境）

适用于无法访问互联网的 HPC 环境：

### 第 1 步：构建 wheel（在有网络的机器上）

```bash
git clone https://github.com/your-org/hsagent.git
cd hsagent
pip install build
python -m build --wheel
```

生成的 wheel 文件位于 `dist/hsagent_platform-0.1.1-py3-none-any.whl`。

### 第 2 步：传输并安装（在目标机器上）

```bash
# 通过 SCP、USB 等方式将 .whl 文件拷贝到目标机器
pip install hsagent_platform-0.1.1-py3-none-any.whl
```

> 📷 **[截图：wheel 构建和离线安装过程]**

---

## 方式 4：从源码安装（开发者）

```bash
git clone https://github.com/your-org/hsagent.git
cd hsagent
pip install -e .
```

以可编辑模式安装——源码修改立即生效。

---

## 平台特定说明

### Linux / macOS

无需额外配置。系统 SSH 客户端原生支持 ControlMaster：

```bash
pip install hsagent-platform
hsagent-bridge hpc login --cluster my-cluster --host login.example.com --user alice
```

### Windows

Windows 需要额外设置，因为内置 OpenSSH（`C:\Windows\System32\OpenSSH\ssh.exe`）**不支持** ControlMaster 的 fork 模式（`ssh -f -N -M`）。

**设置步骤：**

1. 安装 [Git for Windows](https://git-scm.com/download/win)（包含 OpenSSH 9.7p1）
2. 设置后端环境变量：

```powershell
$env:HSAGENT_HPC_BACKEND = "gitbash"
```

3. 可选：指定 Git Bash 路径：

```powershell
$env:HSAGENT_GIT_BASH = "C:\Program Files\Git\bin\bash.exe"
```

4. 正常使用：

```powershell
hsagent-bridge hpc login --cluster my-cluster --host login.example.com --user alice
```

> ⚠️ **为什么用 Git Bash？** Windows OpenSSH 9.5p2 使用 Named Pipes 实现 ControlMaster，与 Git Bash OpenSSH 使用的 Unix Domain Sockets 不兼容。Git Bash 的 OpenSSH 9.7p1 通过 MSYS2 创建正确的 Unix Domain Sockets。

| SSH 后端 | ControlMaster | Fork（`-f`） | Socket 类型 | 兼容性 |
|----------|---------------|--------------|-------------|--------|
| Git Bash OpenSSH 9.7p1 | ✅ 完整支持 | ✅ 支持 | Unix Domain Socket | ✅ **推荐** |
| Windows OpenSSH 9.5p2 | ❌ 仅 Named Pipe | ❌ "Access Denied" | Named Pipe | ❌ 不支持 |
| WSL OpenSSH | ✅ 完整支持 | ✅ 支持 | Unix Domain Socket | ⚠️ Socket 在 `/root/` |

> 📷 **[截图：Windows 终端显示 Git Bash 后端登录成功]**

---

## 验证安装

运行完整验证清单：

```bash
# 1. 检查 bridge CLI 可用
hsagent-bridge --help

# 2. 检查 bridge MCP 服务器启动
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test","version":"0.1"}}}' | hsagent-bridge serve

# 3. 检查 relay CLI 可用（可选）
hsagent-relay --help
```

以上三项都应无错误完成。

---

## 升级

```bash
pip install --upgrade hsagent-platform
```

---

## 卸载

```bash
pip uninstall hsagent-platform
```

此操作移除 `hsagent-bridge` 和 `hsagent-relay` 入口。`~/.hsagent/` 中的会话数据会保留——如需删除：

```bash
rm -rf ~/.hsagent    # Linux/macOS
rmdir /s ~/.hsagent  # Windows PowerShell
```
