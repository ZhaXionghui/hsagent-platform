# 📊 遥测与追踪

HSAgent 提供双层可观测系统，跟踪 AI 助手使用 HPC 工具的情况，检测失败模式，并生成可操作的技能改进洞察。

---

## 双层可观测

| 层级 | 名称 | 粒度 | 目的 |
|------|------|------|------|
| **位置 A** | 工具遥测 | 单次工具调用 | 快速、轻量的成功/失败追踪 |
| **位置 B** | 会话追踪 | 完整任务轨迹 | 深度失败根因分析 |

```
位置 A（遥测）                            位置 B（追踪）
─────────────────────                     ─────────────────────

工具调用 1：hpc_status ✅ 234ms          ┌─ 会话：submit-hpc-job ─┐
工具调用 2：upload ✅ 1200ms             │ 步骤 0：hpc_status   ✅    │
工具调用 3：submit ❌ 800ms              │ 步骤 1：upload       ✅    │
工具调用 4：hpc_status ✅ 100ms          │ 步骤 2：submit       ❌    │
                                          │ 步骤 3：hpc_status  ✅    │
→ "submit 15% 的时间失败"                 └──────────────────────────┘

                                         → "submit 失败是因为 upload
                                             没有包含入口文件"
```

---

## 位置 A：工具遥测

### 工作原理

每次 Bridge MCP 工具被调用时，Bridge 自动记录：

```json
{
  "timestamp": "2026-04-20T10:00:00Z",
  "tool_name": "execute_hpc_command",
  "success": true,
  "duration_ms": 234,
  "client_id": "trae",
  "error_type": null,
  "outcome_class": "success"
}
```

此数据发送到 Relay 的 `report_tool_telemetry` 端点。如果 Relay 不可用，数据缓存在本地。

### 追踪内容

| 字段 | 说明 |
|------|------|
| `tool_name` | 调用了哪个 MCP 工具 |
| `success` | 调用是否成功 |
| `duration_ms` | 执行时间（毫秒） |
| `error_type` | 分类错误类型（如 `missing_hpc_session`、`execution_error`） |
| `outcome_class` | 结果分类：`success`、`timeout`、`auth_failed`、`tool_bug`、`user_abort`、`bad_plan` |
| `client_id` | 哪个 IDE 发起的调用（自动检测） |
| `bundle_version` | 当前活跃的技能包版本 |

### 查询遥测

#### `get_failure_patterns`

从 Relay 获取聚合的失败统计：

```json
{
  "limit": 20
}
```

**响应示例：**

```json
{
  "status": "success",
  "data": {
    "patterns": [
      {
        "tool_name": "execute_hpc_command",
        "failure_count": 12,
        "total_calls": 80,
        "failure_rate": 0.15,
        "common_errors": {
          "missing_hpc_session": 8,
          "execution_error": 4
        }
      },
      {
        "tool_name": "submit_hpc_job",
        "failure_count": 3,
        "total_calls": 25,
        "failure_rate": 0.12,
        "common_errors": {
          "upload_failed": 2,
          "submit_failed": 1
        }
      }
    ]
  }
}
```

> 📷 **[截图：失败模式面板]**

---

## 位置 B：会话追踪

### 什么是会话追踪？

会话追踪捕获用户任务的**完整执行轨迹**——从头到尾。它能回答以下问题：

- "我的作业提交为什么失败了？"
- "工作流中哪一步出了问题？"
- "重试是否解决了问题？"

### 工作原理

```
1. AI 开始一个任务：
   trace_begin_session(skill_name="submit-hpc-job")
   → 返回：session_id = "trae-a3f1b2c8"

2. AI 调用每个 MCP 工具：
   hpc_status()       → TraceCollector 记录事件（步骤 0）
   upload_hpc_file()   → TraceCollector 记录事件（步骤 1）
   submit_hpc_job()    → TraceCollector 记录事件（步骤 2）
   hpc_status()        → TraceCollector 记录事件（步骤 3）

3. AI 完成任务：
   trace_finish_session(session_id="trae-a3f1b2c8", outcome="success")
   → 完整轨迹上报至 Relay
```

### 追踪数据结构

#### TraceEvent

会话中每次工具调用的记录：

| 字段 | 类型 | 说明 |
|------|------|------|
| `timestamp` | string | ISO 8601 UTC 时间戳 |
| `session_id` | string | 父会话标识 |
| `step_index` | int | 会话中的顺序步骤号 |
| `skill_name` | string | 正在执行的 SKILL |
| `tool_name` | string | 调用的 MCP 工具 |
| `success` | boolean | 调用是否成功 |
| `duration_ms` | int | 执行时间（毫秒） |
| `error_type` | string | 分类错误类型（已脱敏） |
| `error_summary` | string | 人类可读的错误摘要（已脱敏） |
| `outcome_class` | string | 结果分类 |
| `retry_of` | int | 如果是重试，指向原始步骤索引 |

#### SessionTrace

用户任务的完整轨迹：

| 字段 | 类型 | 说明 |
|------|------|------|
| `session_id` | string | 唯一会话标识（如 `trae-a3f1b2c8`） |
| `skill_name` | string | 主要执行的 SKILL |
| `client_id` | string | 哪个 IDE 发起的调用 |
| `tenant_hash` | string | 匿名化的用户标识 |
| `bundle_version` | string | 使用的技能包版本 |
| `started_at` | string | 会话开始时间 |
| `finished_at` | string | 会话结束时间 |
| `outcome` | string | `success` / `partial` / `failed` / `aborted` |
| `total_steps` | int | 会话中的工具调用总数 |
| `retry_count` | int | 重试次数 |
| `events` | list | TraceEvent 对象列表 |
| `ai_reasoning` | string | AI 的任务自述（已脱敏） |

### 会话 ID 格式

`{client_id}-{8 位十六进制}`

示例：
- `trae-a3f1b2c8` — 来自 Trae IDE
- `claude-code-f1e2d3c4` — 来自 Claude Code
- `cursor-b7d2e4f1` — 来自 Cursor

### 敏感数据脱敏

所有追踪数据在离开 Bridge 前**自动脱敏**：

| 模式 | 示例 | 脱敏为 |
|------|------|--------|
| IP 地址 | `211.86.151.115` | `<host>` |
| 用户名 | `user@host` | `<user>` |
| 文件路径 | `/home/zxh/project/` | `<path>` |
| Socket 路径 | `control_211_86_151_115_22_zxh` | `<socket>` |

确保敏感信息不会到达 Relay 服务器。

### 离线缓存

如果会话结束时 Relay 不可用，追踪数据缓存在本地：

```
~/.hsagent/bridge/trace_cache/
├── trae-a3f1b2c8.jsonl
└── claude-code-f1e2d3c4.jsonl
```

Relay 恢复可用后，调用 `trace_flush_cached` 发送所有缓存数据。

### 自动客户端检测

Bridge 自动检测运行它的 IDE：

| 环境变量 | 识别为 |
|---------|--------|
| `CLAUDE_CODE` | `claude-code` |
| `CURSOR_TRACE_ID` | `cursor` |
| `WINDSURF_TRACE_ID` | `windsurf` |
| （无） | `unknown` |

---

## 失败分析

### FailureAnalyzer 工作原理

```
TraceStore.query_failed_sessions()
  → 加载所有失败的会话追踪
  → 按 (skill_name, step_index, tool_name, error_type) 分组
  → 统计每种模式的频率
  → 检查重试是否解决了问题
  → 生成结构化 FailureInsight 对象
  → 持久化到 failure_insights.jsonl
```

### FailureInsight 结构

| 字段 | 类型 | 说明 |
|------|------|------|
| `skill_name` | string | 哪个 SKILL 出现了失败 |
| `step_index` | int | 工作流中哪一步失败 |
| `tool_name` | string | 哪个 MCP 工具调用失败 |
| `error_type` | string | 分类错误类型 |
| `error_summary` | string | 人类可读摘要 |
| `retry_resolved` | boolean | 重试是否解决了问题 |
| `frequency` | int | 此模式出现次数 |
| `suggested_fix` | string | 推荐的 SKILL 改进 |
| `affected_bundle_version` | string | 受影响的技能包版本 |
| `affected_session_ids` | list | 出现此模式的会话 ID（最多 10 个） |

### 频率分类

| 频率 | 分类 | 处理 |
|------|------|------|
| ≥ 5 | 高频 | 优先修复——立即投入进化 |
| ≥ 3 | 系统性 | 需关注——安排下次进化循环 |
| 1-2 | 偶发 | 监控——可能是临时问题 |

### 工具特定修复建议

FailureAnalyzer 根据失败的工具生成针对性建议：

| 工具 | 错误类型 | 建议修复 |
|------|---------|---------|
| `hpc_status` | `status_error` | 增加 socket 不存在的 fallback，引导用户重新登录 |
| `submit_hpc_job` | `partition` | 增加分区不可用的 fallback 策略 |
| `submit_hpc_job` | `upload` | 增加上传失败诊断步骤 |
| `execute_hpc_command` | `execution_error` | 增加执行前环境检查 |
| `upload_hpc_file` | 任意 | 增加上传失败重试和诊断 |
| `hpc_login` | `auth` | 增加 OTP 验证流程详情 |

### FailureInsight 示例

```json
{
  "skill_name": "connect-to-hpc",
  "step_index": 0,
  "tool_name": "hpc_status",
  "error_type": "status_error",
  "error_summary": "Control socket not found",
  "retry_resolved": true,
  "frequency": 5,
  "suggested_fix": "SKILL step 0 的 hpc_status 调用经常失败但重试后成功 (出现 5 次)。建议在 Step 0 中增加重试指引。建议增加 socket 不存在时的 fallback 路径，引导用户重新 login。",
  "affected_bundle_version": "0.1.0",
  "affected_session_ids": ["trae-a3f1b2c8", "trae-c5d6e7f8", "..."]
}
```

### 查询失败洞察

#### `get_failure_insights`

```json
{
  "skill_name": "connect-to-hpc",
  "limit": 10
}
```

#### `analyze_recent_failures`

触发对近期失败数据的实时分析：

```json
{
  "skill_name": ""
}
```

**响应包含带优先级标记的建议操作：**

```json
{
  "suggested_actions": [
    {
      "skill": "connect-to-hpc",
      "fix": "增加 socket 不存在时的 fallback 路径",
      "priority": "high"
    },
    {
      "skill": "submit-hpc-job",
      "fix": "增加文件上传失败后的诊断步骤",
      "priority": "medium"
    }
  ]
}
```

> 📷 **[截图：失败洞察显示带优先级标记的操作]**

---

## 数据流概览

```
┌─────────────┐     ┌──────────────┐     ┌──────────────────┐
│  AI 智能体   │     │    Bridge     │     │     Relay         │
│  (IDE)      │     │   (本地)      │     │   (服务端)        │
├─────────────┤     ├──────────────┤     ├──────────────────┤
│             │     │              │     │                  │
│  调用 MCP   │────→│  工具执行     │     │                  │
│  工具       │     │  + 自动上报  │     │                  │
│             │     │    (位置 A)  │────→│  遥测            │
│             │     │              │     │  (tool_calls)    │
│             │     │              │     │                  │
│  trace_     │────→│  TraceColl-  │     │                  │
│  begin/end  │     │  ector       │────→│  TraceStore      │
│             │     │  (位置 B)    │     │  (sessions/)     │
│             │     │              │     │       │          │
│             │     │              │     │       ↓          │
│             │     │              │     │  FailureAnalyzer │
│             │     │              │     │  (洞察)           │
│             │     │              │     │       │          │
│             │     │              │     │       ↓          │
│             │     │              │     │  EvolutionEngine │
│             │     │              │     │  (自主进化)      │
└─────────────┘     └──────────────┘     └──────────────────┘
```

---

## 存储

```
var/hsagent/relay/
├── telemetry/
│   ├── tool_calls.jsonl               # 位置 A：单次事件
│   └── failure_patterns.jsonl          # 位置 A：聚合模式
└── traces/
    ├── sessions/
    │   ├── trae-a3f1b2c8.jsonl        # 位置 B：单个会话追踪
    │   └── ...
    ├── session_index.json               # 位置 B：会话元数据索引
    └── failure_insights.jsonl           # 位置 B：分析器输出
```

Bridge 端缓存（Relay 不可用时）：

```
~/.hsagent/bridge/trace_cache/
├── trae-a3f1b2c8.jsonl
└── claude-code-f1e2d3c4.jsonl
```
