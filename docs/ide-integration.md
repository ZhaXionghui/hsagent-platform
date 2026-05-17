# 🖥️ IDE 集成

HSAgent 兼容任何支持 Model Context Protocol（MCP）的 AI 编程助手。本页提供各支持 IDE 的详细配置指引。

---

## MCP 集成工作原理

```
你的 IDE
  │
  ├── 读取 .mcp.json（或等效配置）
  │
  ├── 启动子进程：hsagent-bridge serve
  │     │
  │     ├── 启动 MCP 服务器（stdio 传输）
  │     ├── 加载本地 SSH 会话
  │     ├── 连接 Relay（如已配置）
  │     │
  │     └── 向 AI 暴露所有 HSAgent 工具
  │
  └── AI 助手调用 HSAgent MCP 工具
```

IDE 将 `hsagent-bridge` 作为子进程启动，通过 stdio（JSON-RPC）通信。你的 AI 助手随后可以使用所有 HSAgent 工具——HPC 登录、命令执行、文件传输、作业提交等。

---

## Claude Code

### 配置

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

### 带 Relay（可选）

如果你有运行中的 Relay 服务器，配置环境变量：

```json
{
  "mcpServers": {
    "hsagent": {
      "command": "hsagent-bridge",
      "args": ["serve"],
      "cwd": ".",
      "env": {
        "HSAGENT_RELAY_URL": "http://your-relay-server:8765"
      }
    }
  }
}
```

### 验证

1. 在项目中打开 Claude Code
2. 查找 MCP 工具指示器（绿点）
3. 试试说：*"列出我的 HPC 集群"* 或 *"检查 HPC 状态"*

> 📷 **[截图：Claude Code 已加载 HSAgent MCP 工具]**

---

## Cursor

### 配置

在项目根目录创建 `.cursor/mcp.json`：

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

或通过 Cursor 设置 → MCP 配置：

> 📷 **[截图：Cursor MCP 设置面板]**

### 验证

1. 在项目中打开 Cursor
2. 切换到 Agent 模式
3. HSAgent 工具应出现在可用工具列表中
4. 试试说：*"连接我的 HPC 集群并查看队列"*

> 📷 **[截图：Cursor Agent 模式显示 HSAgent 工具]**

---

## Trae

Trae 是字节跳动的 AI IDE。HSAgent 已在 **Windows + Trae 上测试验证**。

### 配置

1. 打开 Trae 设置
2. 导航到 MCP 配置
3. 添加新的 MCP 服务器：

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

### Windows 专属设置

在 Windows 上，确保设置 Git Bash 后端：

1. 启动 Trae 前设置环境变量：
   ```powershell
   $env:HSAGENT_HPC_BACKEND = "gitbash"
   ```

2. 或在 MCP 配置中添加环境变量：
   ```json
   {
     "mcpServers": {
       "hsagent": {
         "command": "hsagent-bridge",
         "args": ["serve"],
         "env": {
           "HSAGENT_HPC_BACKEND": "gitbash"
         }
       }
     }
   }
   ```

### Trae 已验证工作流

以下工作流已在 Windows + Trae 上测试验证：

1. ✅ 安装：`pip install hsagent-platform`
2. ✅ 登录：`hsagent-bridge hpc login --cluster hanhai22 --host ... --user zxh`
3. ✅ 配置：在 Trae 设置中添加 MCP 配置
4. ✅ 连接：AI 调用 `hpc_status` → 返回活跃会话
5. ✅ 执行：AI 调用 `execute_hpc_command` → 在集群上运行命令
6. ✅ 上传：AI 调用 `upload_hpc_file` → 传输文件到集群
7. ✅ 提交：AI 调用 `submit_hpc_job` → 提交 Slurm 批处理作业

> 📷 **[截图：Trae IDE 中 HSAgent 工具成功连接 HPC 集群]**

---

## Windsurf

### 配置

添加到你的 Windsurf MCP 配置：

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

### 验证

1. 打开 Windsurf
2. 打开 MCP 面板
3. 检查 `hsagent` 是否显示绿色状态指示器
4. 让 AI 检查你的 HPC 集群状态

> 📷 **[截图：Windsurf 中 HSAgent MCP 工具]**

---

## Roo-Code（VS Code 扩展）

Roo-Code 运行在 VS Code / code-server 容器中。HSAgent 有两种使用方式：

### 方式 A：通过 Bridge（推荐）

在容器中安装 `hsagent-platform`，配置 Roo-Code 的 MCP 设置指向 `hsagent-bridge serve`。

### 方式 B：通过容器 MCP 服务器

HSAgent MCP 服务器已预装在 Docker 容器中。配置 Roo-Code 使用它：

在 `code-server-settings.json` 中：
```json
{
  "roo-cline.mcpServers": {
    "hsagent": {
      "command": "python",
      "args": ["-m", "hsagent_bridge"]
    }
  }
}
```

---

## 通用故障排除

### "MCP server not starting"

1. 检查 `hsagent-bridge` 是否在 PATH 中：
   ```bash
   which hsagent-bridge   # Linux/macOS
   where hsagent-bridge   # Windows
   ```

2. 手动测试服务器：
   ```bash
   echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test","version":"0.1"}}}' | hsagent-bridge serve
   ```

3. 检查 IDE 的 MCP 日志面板中是否有 Python 错误

### "工具在 AI 中不显示"

部分 IDE 添加 MCP 配置后需要重启。关闭并重新打开你的 IDE。

### AI 报 "HPC session not found" 错误

AI 需要先建立 SSH 会话。可以：
- 通过 CLI 预先登录：`hsagent-bridge hpc login ...`
- 或让 AI 引导你完成登录过程（它会返回指引）

### Windows 路径问题

如果 `hsagent-bridge` 已安装但 IDE 找不到：

```powershell
# 检查 pip 安装到了哪里
pip show hsagent-platform

# 获取 Scripts 目录
python -c "import sysconfig; print(sysconfig.get_path('scripts'))"

# 需要时添加到 PATH
$env:PATH += ";C:\Users\zxh\AppData\Roaming\Python\Python311\Scripts"
```

---

## IDE 配置环境变量

你可以通过 MCP 配置传递环境变量：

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

完整环境变量参考参见[配置](configuration.md)。
