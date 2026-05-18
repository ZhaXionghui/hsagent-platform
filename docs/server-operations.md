# 💻 HPC 操作

一旦建立了活跃的 SSH 会话（参见[连接指南](connection.md)），你就可以使用 HSAgent 的完整 服务器 操作工具套件——全部可通过 AI 助手调用。

---

## 执行命令

### `execute_hpc_command`

通过 SSH 在服务器 上执行任意 Shell 命令。

**参数：**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `cluster` | string | ✅ | — | 集群标识 |
| `command` | string | ✅ | — | 要执行的 Shell 命令 |
| `timeout` | int | 否 | 30 | 执行超时时间（秒） |

**示例 1：查看主机名**

```json
{
  "cluster": "aliyun",
  "command": "hostname"
}
```

**响应：**

```json
{
  "success": true,
  "message": "Command executed.",
  "data": {
    "success": true,
    "exit_code": 0,
    "stdout": "iZuf6fgn6on4e8obdykv0eZ",
    "stderr": "",
    "backend": "native"
  },
  "error": null,
  "meta": {}
}
```

**示例 2：查看磁盘使用**

```json
{
  "cluster": "aliyun",
  "command": "df -h"
}
```

![查看磁盘使用](./images/disk-usage.png)


---

## 文件上传

### `upload_hpc_file`

通过 SCP 将本地文件上传到 HPC 集群。

**参数：**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `cluster` | string | ✅ | 集群标识 |
| `local_path` | string | ✅ | 本地文件路径 |
| `remote_path` | string | ✅ | 远程目标路径 |

**示例：**

```json
{
  "cluster": "aliyun",
  "local_path": "d:\\Dev\\test\\hsagent.md",
  "remote_path": "/root/hsagent.md"
}
```

**响应：**

```json
{
  "success": true,
  "message": "File uploaded.",
  "data": {
    "success": true,
    "message": "Uploaded to /root/hsagent.md",
    "error": "",
    "backend": "native"
  },
  "error": null,
  "meta": {}
}
```

![文件上传](./images/upload.png)

**注意事项：**
- 底层使用 SCP，复用 ControlMaster 会话
- 在 Windows Git Bash 后端下，本地路径自动转换为 Unix 格式
- 远程端的父目录必须已存在，否则会创建失败

---

## 文件下载

### `download_hpc_file`

从 HPC 集群下载文件到本地。

**参数：**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `cluster` | string | ✅ | 集群标识 |
| `remote_path` | string | ✅ | HPC 上的远程文件路径 |
| `local_path` | string | ✅ | 本地目标路径 |

**示例：**

```json
{
  "cluster": "aliyun",
  "local_path": "d:\\Dev\\test\\hsagent.log",
  "remote_path": "/root/hsagent.log"
}
```

**响应：**

```json
{
  "success": true,
  "message": "File downloaded.",
  "data": {
    "success": true,
    "message": "Downloaded to d:\\Dev\\test\\hsagent.log",
    "error": "",
    "backend": "native"
  },
  "error": null,
  "meta": {}
}
```

![文件下载](./images/download.png)

---

## 作业提交

### 上传策略

`submit_hpc_job` 自动选择最优上传策略：

| 条件 | 策略 |
|------|------|
| < 5 个文件 | 逐个通过 SCP 上传 |
| ≥ 5 个文件 | 本地打包 `tar.gz`，上传归档，远端解压 |

### 自动编译

对于 C/C++ 源文件，HSAgent 自动在远端编译：

1. 根据文件扩展名检测源语言（`.c`、`.cpp`、`.h`）
2. 在登录节点运行 `gcc` 或 `mpicc`
3. 在 sbatch 脚本中生成相应的运行命令

## 通过 MCP 管理会话

### `hpc_status`

检查指定集群的 SSH 会话是否活跃。

```json
{
  "cluster": "aliyun"
}
```

### `hpc_logout`

关闭 SSH 会话并清理。

```json
{
  "cluster": "aliyun"
}
```

---

## 追踪会话工具

HSAgent 提供追踪管理工具来跟踪任务执行：

### `trace_begin_session`

启动新的追踪会话以跟踪多步任务。

```json
{
  "skill_name": "submit-hpc-job"
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "session_id": "trae-a3f1b2c8",
    "client_id": "trae",
    "skill_name": "submit-hpc-job"
  }
}
```

### `trace_finish_session`

结束追踪会话并将完整轨迹上报至 Relay。

```json
{
  "session_id": "trae-a3f1b2c8",
  "outcome": "success",
  "ai_reasoning": "成功提交 MPI 作业到集群 hanhai22"
}
```

### `trace_flush_cached`

将离线缓存的追踪数据刷新到 Relay（Relay 临时不可用时有用的功能）。

```json
{}
```

完整追踪系统文档参见[遥测与追踪](telemetry-trace.md)。

---

## 常见工作流

### 工作流 1：快速命令执行

```
用户："查看 aliyun 上谁登录了"
  → AI 调用 hpc_login（验证会话）
  → AI 调用 execute_hpc_command("whoami")
  → 返回："zxh"
```

### 工作流 2：文件传输 + 执行

```
用户："上传我的脚本并运行"
  → AI 调用 upload_hpc_file("run_analysis.sh", "~/scripts/run_analysis.sh")
  → AI 调用 execute_hpc_command("chmod +x ~/scripts/run_analysis.sh && bash ~/scripts/run_analysis.sh")
```

### 工作流 3：提交并监控作业

```
用户："在 8 个节点上提交我的 MPI 作业"
  → AI 调用 trace_begin_session("submit-hpc-job")
  → AI 调用 submit_hpc_job(source_file="mpi_app.c", nodes=8)
  → AI 调用 execute_hpc_command("squeue -j <job_id>")
  → AI 调用 trace_finish_session(outcome="success")
```

### 工作流 4：下载结果

```
用户："获取我作业的输出"
  → AI 调用 execute_hpc_command("ls ~/test/output/")
  → AI 调用 download_hpc_file("~/test/output/result.dat", "./result.dat")
```