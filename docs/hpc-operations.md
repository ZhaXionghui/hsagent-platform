# 💻 HPC 操作

一旦建立了活跃的 SSH 会话（参见[连接指南](connection.md)），你就可以使用 HSAgent 的完整 HPC 操作工具套件——全部可通过 AI 助手调用。

---

## 执行命令

### `execute_hpc_command`

通过 SSH 在 HPC 登录节点上执行任意 Shell 命令。

**参数：**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `cluster` | string | ✅ | — | 集群标识 |
| `command` | string | ✅ | — | 要执行的 Shell 命令 |
| `timeout` | int | 否 | 30 | 执行超时时间（秒） |

**示例 1：查看主机名**

```json
{
  "cluster": "hanhai22",
  "command": "hostname"
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "stdout": "login-node-01\n",
    "stderr": "",
    "exit_code": 0,
    "success": true
  }
}
```

**示例 2：查看 Slurm 队列**

```json
{
  "cluster": "hanhai22",
  "command": "squeue -u $USER"
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "stdout": "  JOBID PARTITION     NAME     USER ST       TIME  NODES NODELIST(REASON)\n  12345   compute  mpi_test      zxh  R       0:05      2 node-[01-02]\n",
    "stderr": "",
    "exit_code": 0,
    "success": true
  }
}
```

**示例 3：查看磁盘使用**

```json
{
  "cluster": "hanhai22",
  "command": "df -h /home"
}
```

> 📷 **[截图：AI 助手执行 HPC 命令并显示格式化输出]**

**错误处理：**

如果命令失败（非零退出码）：

```json
{
  "status": "error",
  "error": "command exited with code 1",
  "data": {
    "stdout": "",
    "stderr": "bash: unknown_command: command not found\n",
    "exit_code": 127,
    "success": false
  }
}
```

如果没有活跃的 SSH 会话：

```json
{
  "status": "error",
  "error": "No active session for cluster 'hanhai22'"
}
```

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
  "cluster": "hanhai22",
  "local_path": "C:/Users/zxh/projects/mpi_hello.c",
  "remote_path": "~/test/mpi_hello.c"
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "local_path": "C:/Users/zxh/projects/mpi_hello.c",
    "remote_path": "~/test/mpi_hello.c",
    "success": true
  }
}
```

> 📷 **[截图：AI 助手中文件上传成功]**

**注意事项：**
- 底层使用 SCP，复用 ControlMaster 会话
- 在 Windows Git Bash 后端下，本地路径自动转换为 Unix 格式
- 远程端的父目录必须已存在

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
  "cluster": "hanhai22",
  "remote_path": "~/test/output.log",
  "local_path": "C:/Users/zxh/Downloads/output.log"
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "remote_path": "~/test/output.log",
    "local_path": "C:/Users/zxh/Downloads/output.log",
    "success": true
  }
}
```

> 📷 **[截图：从 HPC 集群下载文件]**

---

## 作业提交

### `submit_hpc_job`

向 HPC 集群提交批处理作业（Slurm）。这是最强大的工具——它处理整个工作流：

1. 上传源文件到集群
2. 在远端节点编译（C/C++ 源文件）
3. 生成 Slurm `sbatch` 脚本
4. 使用 `sbatch` 提交作业
5. 返回 `job_id`

**参数：**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `cluster` | string | ✅ | — | 集群标识 |
| `source_file` | string | ✅ | — | 源文件或目录的本地路径 |
| `entry_source` | string | 否 | "" | 指定入口源文件（多文件目录时使用） |
| `remote_workdir` | string | 否 | `"~/test"` | 远程工作目录 |
| `partition` | string | 否 | "" | Slurm 分区（为空时自动检测） |
| `job_name` | string | 否 | `"hsagent_job"` | Slurm 中的作业名 |
| `ntasks` | int | 否 | 1 | 每个节点的任务数 |
| `time_limit` | string | 否 | `"00:05:00"` | 运行时限 |
| `mode` | string | 否 | `"test"` | `"test"` 快速验证，`"production"` 完整运行 |
| `nodes` | int | 否 | 1 | 节点数 |
| `qos` | string | 否 | "" | 服务质量（QoS） |

**示例 1：提交 C MPI 程序**

```json
{
  "cluster": "hanhai22",
  "source_file": "C:/Users/zxh/projects/mpi_hello.c",
  "remote_workdir": "~/mpi_test",
  "nodes": 4,
  "ntasks": 4,
  "time_limit": "00:10:00",
  "job_name": "mpi_hello_world"
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "job_id": "12345",
    "remote_workdir": "~/mpi_test",
    "sbatch_script": "#!/bin/bash\n#SBATCH --job-name=mpi_hello_world\n#SBATCH --nodes=4\n#SBATCH --ntasks=4\n#SBATCH --time=00:10:00\n\nmpirun ./mpi_hello",
    "submitted": true
  }
}
```

**示例 2：自动检测分区提交**

```json
{
  "cluster": "hanhai22",
  "source_file": "./my_app.py",
  "remote_workdir": "~/python_jobs",
  "nodes": 1,
  "time_limit": "01:00:00"
}
```

未指定 `partition` 时，HSAgent 查询 `sinfo` 检测可用分区并选择合适的分区。

> 📷 **[截图：AI 提交作业并收到 job_id]**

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

### 生成的 sbatch 脚本

提交的 Slurm 脚本格式如下：

```bash
#!/bin/bash
#SBATCH --job-name=hsagent_job
#SBATCH --partition=compute
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --time=00:05:00
#SBATCH --output=hsagent_job_%j.out
#SBATCH --error=hsagent_job_%j.err

cd ~/test
./mpi_hello
```

---

## 查看作业状态

使用 `execute_hpc_command` 查看作业：

```json
{
  "cluster": "hanhai22",
  "command": "squeue -u $USER"
}
```

查看特定作业：

```json
{
  "cluster": "hanhai22",
  "command": "sacct -j 12345 --format=JobID,State,ExitCode,Elapsed"
}
```

读取作业输出：

```json
{
  "cluster": "hanhai22",
  "command": "cat ~/test/hsagent_job_12345.out"
}
```

> 📷 **[截图：查看作业状态和读取输出]**

---

## 通过 MCP 管理会话

### `hpc_status`

检查指定集群的 SSH 会话是否活跃。

```json
{
  "cluster": "hanhai22"
}
```

### `hpc_logout`

关闭 SSH 会话并清理。

```json
{
  "cluster": "hanhai22"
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
用户："查看 hanhai22 上谁登录了"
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

> 📷 **[截图：从上传到下载的完整工作流在 AI 助手中展示]**
