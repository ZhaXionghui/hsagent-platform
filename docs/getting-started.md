# 🚀 快速入门

本指南带你从安装 HSAgent、连接第一个 HPC 集群，到执行命令——全程通过 AI 助手完成。

**预计用时**：约 5 分钟

---

## 前置条件

- Python 3.11 或更高版本
- 拥有 SSH 访问权限的 HPC 集群（密码 + OTP 或密钥认证）
- 支持 MCP 的 AI 编程助手（Claude Code、Cursor、Trae、Windsurf 等）
- **Windows 用户**：需安装 Git for Windows（提供支持 ControlMaster 的 OpenSSH）

---

## 第 1 步：安装 HSAgent

```bash
pip install hsagent-platform
```

验证安装：

```bash
hsagent-bridge --help
```

你应该能看到 bridge CLI 帮助信息。

> 📷 **[截图：终端显示 pip 安装成功和帮助输出]**

---

## 第 2 步：连接你的 HPC 集群

打开一个**独立终端**（不是 IDE 内置终端），运行：

```bash
hsagent-bridge hpc login \
  --cluster my-cluster \
  --host login.hpc.example.com \
  --user your_username \
  --port 22 \
  --control_persist_seconds 1800
```

系统将提示你输入密码和 OTP。登录成功后，SSH ControlMaster 会话建立，后续所有命令将复用该会话。

> ⚠️ **重要**：Windows 上需先设置后端：
> ```powershell
> $env:HSAGENT_HPC_BACKEND = "gitbash"
> ```

验证连接：

```bash
hsagent-bridge hpc status --cluster my-cluster
```

预期输出：
```json
{
  "cluster_id": "my-cluster",
  "active": true,
  "host": "login.hpc.example.com",
  "username": "your_username",
  "port": 22,
  "backend": "gitbash",
  "control_persist_remaining_seconds": 1795
}
```

> 📷 **[截图：成功登录 hpc 和状态输出]**

---

## 第 3 步：配置你的 IDE

将 HSAgent 添加到项目的 MCP 配置中：

### Claude Code / Cursor

在项目根目录创建或编辑 `.mcp.json`：

```json
{
  "mcpServers": {
    "hsagent": {
      "command": "hsagent-bridge",
      "args": ["serve"],
      "cwd": "."
    }
  }
}
```

### Trae

在 Trae 的 MCP 设置中添加：

```json
{
  "mcpServers": {
    "hsagent": {
      "command": "hsagent-bridge",
      "args": ["serve"]
    }
  }
}
```

> 📷 **[截图：IDE 设置中的 MCP 配置]**

---

## 第 4 步：执行你的第一个命令

在 AI 助手中，直接说：

> *"查看我的 HPC 集群状态"*

你的 AI 将调用 `hpc_status`，返回：

```json
{
  "status": "success",
  "data": {
    "cluster_id": "my-cluster",
    "active": true,
    "host": "login.hpc.example.com",
    "username": "your_username"
  }
}
```

试试执行命令：

> *"在 HPC 集群 'my-cluster' 上运行 `hostname`"*

你的 AI 将调用 `execute_hpc_command`：

```json
{
  "cluster": "my-cluster",
  "command": "hostname"
}
```

返回：

```json
{
  "status": "success",
  "data": {
    "stdout": "login-node-01",
    "stderr": "",
    "exit_code": 0
  }
}
```

> 📷 **[截图：AI 助手执行 HPC 命令并显示结果]**

---

## 第 5 步：提交作业

> *"将我的 MPI 程序 `hello_mpi.c` 提交到集群 'my-cluster'，使用 4 个节点"*

你的 AI 将调用 `submit_hpc_job`：

```json
{
  "cluster": "my-cluster",
  "source_file": "/path/to/hello_mpi.c",
  "nodes": 4,
  "ntasks": 4,
  "time_limit": "00:10:00",
  "job_name": "hello_mpi_test"
}
```

HSAgent 将自动完成：
1. 上传 `hello_mpi.c` 到集群
2. 远程编译
3. 生成 Slurm sbatch 脚本
4. 使用 `sbatch` 提交作业
5. 返回 `job_id`

> 📷 **[截图：AI 提交作业并收到 job_id]**

---

## 第 6 步：探索更多

现在你已经完成了设置！接下来你可以：

| 你想做什么 | 如何对 AI 说 |
|------------|-------------|
| 查看队列 | *"查看 my-cluster 上的 Slurm 队列"* |
| 上传文件 | *"将 ./data.csv 上传到 my-cluster 的 ~/project/"* |
| 下载文件 | *"从 my-cluster 下载 ~/output/result.log"* |
| 查看节点 | *"my-cluster 上的 HPC 节点状态如何？"* |
| 监控作业 | *"我的作业还在 my-cluster 上运行吗？"* |

---

## 故障排除

### "No active SSH session found"

这意味着你的 ControlMaster 会话已过期。重新登录：

```bash
hsagent-bridge hpc login --cluster my-cluster --host login.hpc.example.com --user your_username --port 22
```

### IDE 中 "MCP server not found"

确保 `hsagent-bridge` 在你的 PATH 中。测试：

```bash
which hsagent-bridge   # Linux/macOS
where hsagent-bridge   # Windows
```

如果找不到，重新安装：`pip install hsagent-platform`

### Windows："ControlMaster not supported"

设置 Git Bash 后端：

```powershell
$env:HSAGENT_HPC_BACKEND = "gitbash"
```

详见 [HPC 连接指南](connection.md#windows-后端详情)。

---

## 下一步

- 📦 [安装详解](installation.md) — 离线安装、uvx、wheel 分发
- 🔐 [HPC 连接](connection.md) — ControlMaster 深入解析、多后端支持
- 💻 [HPC 操作](hpc-operations.md) — 所有工具完整参数参考
- 🖥️ [IDE 集成](ide-integration.md) — 各 IDE 详细配置
