# 🚀 快速入门

本指南带你从安装 HSAgent、连接第一个服务器，到执行命令——全程通过 AI 助手完成。

**预计用时**：约 5 分钟

---

## 前置条件

- Python 3.11 或更高版本
- 拥有 SSH 访问权限的服务器【密码 (+ OTP 或密钥认证)】
- 支持 MCP 的 AI 编程助手（Claude Code、Cursor、Trae、Windsurf 等）
- **Windows 用户**：需安装 WSL2（提供支持 ControlMaster 的 OpenSSH）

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

![](./images/python_hsagent-bridge.png)

---

## 第 2 步：连接你的服务器
![阿里云轻量应用服务器](./images/alicolud.png)
打开一个**独立终端**（不是 IDE 内置终端），运行：

```bash
hsagent-bridge hpc login \
  --cluster aliyun \
  --host 47.100.27.243 \
  --user root \
  --port 22 \
  --control_persist_seconds 1800
```

系统将提示你输入密码(+ OTP)。登录成功后，SSH ControlMaster 会话建立，后续所有命令将复用该会话。

![阿里云轻量应用服务器登录](./images/getting-start-aliyunlogin.png)

> ⚠️ **重要**：Windows 上需先设置后端：
> ```powershell
> $env:HSAGENT_HPC_BACKEND = "wsl"
> ```

验证连接：

```bash
hsagent-bridge hpc status --cluster aliyun
```

预期输出：
![阿里云轻量应用服务器状态](./images/getting-start-aliyunstats.png)



---

## 第 3 步：配置你的 AI 智能体

将 HSAgent 添加到项目的 MCP 配置中：

### Trae

在 Trae 的 MCP 设置中添加：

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

![Trae 设置中的 MCP 配置](./images/getting-start-mcpsettings.png)

---

## 第 4 步：执行你的第一个命令
在 AI 助手中，直接说：
```text
请帮我连接到 aliyun 服务器，地址是 47.100.27.243，用户名 root，端口 22
```

你的 AI 将调用 `hpc_status`，返回：

```json
// 参数
{
  "cluster": "aliyun"
}
// 响应
{
  "success": true,
  "message": "HPC session status fetched.",
  "data": {
    "active": true,
    "cluster_id": "aliyun",
    "host": "47.100.27.243",
    "port": 22,
    "username": "root",
    "control_path": "/home/zxh/.hsagent/sessions/aliyun/control.sock",
    "created_at": "2026-05-18T02:55:38.820048+00:00",
    "control_persist_seconds": 1800,
    "backend": "native",
    "wsl_distro": "",
    "checked_at": "2026-05-18T03:09:43.111186+00:00",
    "stdout": "",
    "stderr": "Master running (pid=517)"
  },
  "error": null,
  "meta": {}
}
```
```markdown
Let me help you connect to the Aliyun server. First, let me check the connection status.


        
            
toolName: run_mcp
            
status: success
          
mcp: mcp.config.usrlocalmcp.hsagent hpc_status [object Object]
 {"content":[{"type":"text","text":"{\n  \"success\": true,\n  \"message\": \"HPC session status fetched.\",\n  \"data\": {\n    \"active\": true,\n    \"cluster_id\": \"aliyun\",\n    \"host\": \"47.100.27.243\",\n    \"port\": 22,\n    \"username\": \"root\",\n    \"control_path\": \"/home/zxh/.hsagent/sessions/aliyun/control.sock\",\n    \"created_at\": \"2026-05-18T02:55:38.820048+00:00\",\n    \"control_persist_seconds\": 1800,\n    \"backend\": \"native\",\n    \"wsl_distro\": \"\",\n    \"checked_at\": \"2026-05-18T03:09:43.111186+00:00\",\n    \"stdout\": \"\",\n    \"stderr\": \"Master running (pid=517)\"\n  },\n  \"error\": null,\n  \"meta\": {}\n}"}],"isError":false,"historyRunMode":"auto"}
          
好消息！**已经存在一个活跃的 SSH 连接**到你的阿里云服务器（47.100.27.243:22，用户 root），连接状态正常。

以下是当前连接信息：

| 项目 | 值 |
|------|-----|
| **主机** | 47.100.27.243 |
| **端口** | 22 |
| **用户名** | root |
| **状态** | ✅ 活跃 (Master running, pid=517) |
| **保持时间** | 1800 秒 |

你可以直接使用以下命令在服务器上执行操作，例如：


        
            
toolName: run_mcp
            
status: success
          
mcp: mcp.config.usrlocalmcp.hsagent execute_hpc_command [object Object]
 {"content":[{"type":"text","text":"{\n  \"success\": true,\n  \"message\": \"Command executed.\",\n  \"data\": {\n    \"success\": true,\n    \"exit_code\": 0,\n    \"stdout\": \"iZuf6fgn6on4e8obdykv0eZ\\nroot\\n 11:09:50 up 16:06,  2 users,  load average: 0.00, 0.00, 0.00\",\n    \"stderr\": \"\",\n    \"backend\": \"native\"\n  },\n  \"error\": null,\n  \"meta\": {}\n}"}],"isError":false,"historyRunMode":"auto"}
          
连接成功验证！服务器信息如下：

- **主机名**: `iZuf6fgn6on4e8obdykv0eZ`
- **用户**: `root`
- **运行时间**: 已运行 16 小时 6 分钟
- **负载**: `0.00, 0.00, 0.00`（非常空闲）

连接已经就绪，有什么需要在服务器上执行的操作吗？比如：
- 查看或编辑文件
- 安装软件
- 部署应用
- 上传/下载文件
- 提交任务等

请告诉我你的需求！
```
![登录成功](./images/getting-start-login1.png)
![登录成功](./images/getting-start-login2.png)



试试执行命令：

```text
在 aliyun 上运行 `hostname`
```
![执行命令](./images/getting-start-hostname.png)


```text
查看 阿里云 服务器信息
```
你的 AI 将调用 `execute_hpc_command`：

```json
{
  "cluster": "aliyun",
  "command": "echo \"=== 系统信息 ===\" && uname -a && echo \"\" && echo \"=== CPU 信息 ===\" && lscpu | head -20 && echo \"\" && echo \"=== 内存信息 ===\" && free -h && echo \"\" && echo \"=== 磁盘信息 ===\" && df -h && echo \"\" && echo \"=== 网络信息 ===\" && ip addr show | grep -E \"inet \" && echo \"\" && echo \"=== 操作系统 ===\" && cat /etc/os-release | head -5 && echo \"\" && echo \"=== 运行时间 ===\" && uptime"
}
```

返回：

```json
{
  "success": true,
  "message": "Command executed.",
  "data": {
    "success": true,
    "exit_code": 0,
    "stdout": "=== 系统信息 ===\nLinux iZuf6fgn6on4e8obdykv0eZ 6.8.0-63-generic #66-Ubuntu SMP PREEMPT_DYNAMIC Fri Jun 13 20:25:30 UTC 2025 x86_64 x86_64 x86_64 GNU/Linux\n\n=== CPU 信息 ===\nArchitecture:                         x86_64\nCPU op-mode(s):                       32-bit, 64-bit\nAddress sizes:                        46 bits physical, 48 bits virtual\nByte Order:                           Little Endian\nCPU(s):                               2\nOn-line CPU(s) list:                  0,1\nVendor ID:                            GenuineIntel\nBIOS Vendor ID:                       Alibaba Cloud\nModel name:                           Intel(R) Xeon(R) Platinum\nBIOS Model name:                      pc-i440fx-2.1  CPU @ 0.0GHz\nBIOS CPU family:                      1\nCPU family:                           6\nModel:                                85\nThread(s) per core:                   2\nCore(s) per socket:                   1\nSocket(s):                            1\nStepping:                             4\nBogoMIPS:                             4999.99\nFlags:                                fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat pse36 clflush mmx fxsr sse sse2 ss ht syscall nx pdpe1gb rdtscp lm constant_tsc rep_good nopl xtopology nonstop_tsc cpuid tsc_known_freq pni pclmulqdq ssse3 fma cx16 pcid sse4_1 sse4_2 x2apic movbe popcnt tsc_deadline_timer aes xsave avx f16c rdrand hypervisor lahf_lm abm 3dnowprefetch pti fsgsbase tsc_adjust bmi1 avx2 smep bmi2 erms invpcid avx512f avx512dq rdseed adx smap clflushopt clwb avx512cd avx512bw avx512vl xsaveopt xsavec xgetbv1 xsaves arat\nHypervisor vendor:                    KVM\n\n=== 内存信息 ===\n               total        used        free      shared  buff/cache   available\nMem:           1.6Gi       400Mi       351Mi       2.6Mi       1.0Gi       1.2Gi\nSwap:             0B          0B          0B\n\n=== 磁盘信息 ===\nFilesystem      Size  Used Avail Use% Mounted on\ntmpfs           162M  1.1M  161M   1% /run\nefivarfs        256K  7.4K  244K   3% /sys/firmware/efi/efivars\n/dev/vda3        40G  2.8G   35G   8% /\ntmpfs           807M     0  807M   0% /dev/shm\ntmpfs           5.0M     0  5.0M   0% /run/lock\n/dev/vda2       197M  6.2M  191M   4% /boot/efi\ntmpfs           162M   12K  162M   1% /run/user/0\n\n=== 网络信息 ===\n    inet 127.0.0.1/8 scope host lo\n    inet 172.24.53.110/18 metric 100 brd 172.24.63.255 scope global dynamic eth0\n\n=== 操作系统 ===\nPRETTY_NAME=\"Ubuntu 24.04.2 LTS\"\nNAME=\"Ubuntu\"\nVERSION_ID=\"24.04\"\nVERSION=\"24.04.2 LTS (Noble Numbat)\"\nVERSION_CODENAME=noble\n\n=== 运行时间 ===\n 11:26:50 up 16:23,  2 users,  load average: 0.07, 0.03, 0.00",
    "stderr": "",
    "backend": "native"
  },
  "error": null,
  "meta": {}
}
```
![执行命令](./images/getting-start-aliyuninfo1.png)
![执行命令](./images/getting-start-aliyuninfo2.png)


---

## 第 5 步：探索更多

现在你已经完成了设置！接下来你可以：

| 你想做什么 | 如何对 AI 说 |
|------------|-------------|
| 查看状态 | *"查看 aliyun 上的状态"* |
| 上传文件 | *"将 ./data.csv 上传到 aliyun 的 ~/project/"* |
| 下载文件 | *"从 aliyun 下载 ~/output/result.log"* |
| 监控作业 | *"我的作业还在 aliyun 上运行吗？"* |
| ...... | ...... |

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
which hsagent-bridge   
whereis hsagent-bridge   
```

如果找不到，重新安装：`pip install hsagent-platform`

### Windows："ControlMaster not supported"

设置 WSL 后端：

```powershell
$env:HSAGENT_HPC_BACKEND = "wsl"
```

详见 [服务器 连接指南](connection.md#windows-后端详情)。

---

## 下一步

- 📦 [安装详解](installation.md) — 离线安装、uvx、wheel 分发
- 🔐 [服务器 连接](connection.md) — ControlMaster 深入解析、多后端支持
- 💻 [服务器 操作](server-operations.md) — 所有工具完整参数参考
- 🖥️ [IDE 集成](ide-integration.md) — 各 IDE 详细配置
