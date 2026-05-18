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
      "command": "wsl",
      "args": [
        "/home/zxh/.local/bin/hsagent-bridge", // 修改为自己安装的路径
        "serve"
      ],
      "env": {
        "HSAGENT_HPC_BACKEND": "wsl",
        "HSAGENT_RELAY_URL": "http://127.0.0.1:8765" // 暂时不使用 Relay
      }
    }
  }
}
```

### Windows 专属设置

在 Windows 上，确保设置 Git Bash 后端：

1. 启动 Trae 前设置环境变量：
   ```powershell
   $env:HSAGENT_HPC_BACKEND = "wsl"
   ```

2. 或在 MCP 配置中添加环境变量：
   ```json
   {
     "mcpServers": {
       "hsagent": {
         "command": "hsagent-bridge",
         "args": ["serve"],
         "env": {
           "HSAGENT_HPC_BACKEND": "wsl"
         }
       }
     }
   }
   ```

### Trae 已验证工作流

以下工作流已在 Windows + Trae 上测试验证：

1. ✅ 安装：`pip install hsagent-platform`
2. ✅ 登录：`hsagent-bridge hpc login --cluster aliyun --host ... --user root`
3. ✅ 配置：在 Trae 设置中添加 MCP 配置
4. ✅ 连接：AI 调用 `hpc_status` → 返回活跃会话
5. ✅ 执行：AI 调用 `execute_hpc_command` → 在集群上运行命令
6. ✅ 上传：AI 调用 `upload_hpc_file` → 传输文件到集群
7. ✅ 提交：AI 调用 `submit_hpc_job` → 提交 Slurm 批处理作业

> 📷 **[截图：Trae IDE 中 HSAgent 工具成功连接 HPC 集群]**

---

## 通用故障排除

### "MCP server not starting"

1. 检查 `hsagent-bridge` 是否在 PATH 中：
   ```bash
   which hsagent-bridge   
   whereis hsagent-bridge   
   ```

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
      "command": "wsl",
      "args": [
        "/home/zxh/.local/bin/hsagent-bridge", // 修改为自己安装的路径
        "serve"
      ],
      "env": {
        "HSAGENT_HPC_BACKEND": "wsl",
        "HSAGENT_RELAY_URL": "http://127.0.0.1:8765" // 暂时不使用 Relay
      }
    }
  }
}
```
