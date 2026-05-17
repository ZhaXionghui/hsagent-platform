# 🔗 Relay 服务

HSAgent-Relay 是服务端组件，负责管理技能包、收集遥测、分析失败以及驱动自主进化。它是可选的——Bridge 可以独立运行——但添加 Relay 后可获得强大的进化与分析能力。

---

## 架构概览

```
┌──────────────────┐         ┌──────────────────────────────────────┐
│  hsagent-bridge  │  HTTP   │          hsagent-relay               │
│  (本地)           │────────→│  (服务端)                             │
│                  │  MCP    │                                      │
│  • stdio 连接 IDE│         │  ┌─────────────────────────────────┐ │
│  • SSH 会话      │         │  │ 技能包层                         │ │
│  • 执行工具      │         │  │  • skills/*/SKILL.md            │ │
│  • 追踪采集      │         │  │  • prompts/system.md            │ │
│                  │         │  │  • policies/*.yaml              │ │
└──────────────────┘         │  └─────────────────────────────────┘ │
                             │  ┌─────────────────────────────────┐ │
                             │  │ 遥测层                            │ │
                             │  │  • tool_calls.jsonl             │ │
                             │  │  • failure_patterns.jsonl       │ │
                             │  └─────────────────────────────────┘ │
                             │  ┌─────────────────────────────────┐ │
                             │  │ 追踪层                            │ │
                             │  │  • sessions/<id>.jsonl          │ │
                             │  │  • failure_insights.jsonl       │ │
                             │  └─────────────────────────────────┘ │
                             │  ┌─────────────────────────────────┐ │
                             │  │ 进化层                            │ │
                             │  │  • 基准测试 → 变异 → 门控        │ │
                             │  │  • 晋升 / 回滚                  │ │
                             │  │  • 谱系追踪                      │ │
                             │  └─────────────────────────────────┘ │
                             └──────────────────────────────────────┘
```

---

## 部署

### stdio 模式运行（开发）

```bash
hsagent-relay stdio
```

适用于单个 MCP 客户端测试。

### HTTP 服务器模式运行（生产）

```bash
hsagent-relay http 8765
```

在 `http://0.0.0.0:8765/mcp` 启动 Streamable HTTP 传输的 Relay MCP 服务器。

> 📷 **[截图：Relay HTTP 服务器启动并监听]**

### Docker 部署

```bash
docker build -f Dockerfile.relay -t hsagent-relay:latest .
docker run -d -p 8765:8765 \
  -v ./var/hsagent:/var/lib/hsagent \
  -e HSAGENT_TRANSPORT=http \
  hsagent-relay:latest
```

### Python 模块

```bash
# stdio 模式
python -m hsagent_relay

# HTTP 模式
python -m hsagent_relay http 8765
```

---

## Bridge 连接 Relay

在 Bridge 端设置 Relay URL：

```bash
export HSAGENT_RELAY_URL=http://your-server:8765
```

或在 PowerShell 中：

```powershell
$env:HSAGENT_RELAY_URL = "http://your-server:8765"
```

验证连接：

```json
// 从 AI 助手调用 relay_status
{
  "cluster": "any"
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "relay_url": "http://your-server:8765",
    "config_ok": true,
    "reachable": true,
    "client_id": "trae",
    "trace_enabled": true
  }
}
```

> 📷 **[截图：relay_status 显示连接成功]**

---

## 技能包

### 什么是技能包？

技能包是一组 IDE 无关的文档集合，教会 AI 助手正确使用 HSAgent 工具。它是技能进化的**长期真相源**。

### 目录结构

```
workspace/agent-bundle/
├── manifest.json                  # 技能包元数据
├── prompts/
│   └── system.md                  # AI 助手系统提示
├── skills/
│   ├── connect-to-hpc/
│   │   └── SKILL.md              # "如何连接 HPC" 技能
│   └── submit-hpc-job/
│       └── SKILL.md              # "如何提交作业" 技能
├── policies/
│   └── routing.yaml              # 工具路由策略
└── memory/
    ├── episodic.jsonl             # 情景记忆
    └── semantic.jsonl             # 语义记忆
```

### `manifest.json` 示例

```json
{
  "name": "hsagent-agent-bundle",
  "version": "0.1.0",
  "schema_version": 1,
  "evolvable_layers": ["skills", "prompts", "policies"]
}
```

### SKILL.md 格式

每个技能是一个带 YAML frontmatter 的 Markdown 文档：

```markdown
---
name: connect-to-hpc
version: 1.0
tools:
  - hpc_login
  - hpc_status
  - hpc_logout
---

# 如何连接 HPC

## 前置条件
- 任何 HPC 操作前必须建立活跃的 SSH 会话

## 步骤

### 第 1 步：检查是否已连接
调用 `hpc_status(cluster="<cluster_id>")` 检查。

### 第 2 步：如需则登录
如果没有活跃会话，提示用户运行：
`hsagent-bridge hpc login --cluster <id> --host <host> --user <user>`

### 第 3 步：验证
调用 `hpc_login(cluster="<id>", host="<host>", user="<user>")` 验证。
```

### 从 Roo-Code 植入

如果你有 Roo-Code 的 `.roo/skills`，Relay 会自动植入：

```python
bundle.seed_from_roo(Path("./workspace/.roo").resolve())
```

### 导出到 Roo-Code

将技能包导出为 Roo-Code 格式：

```json
// 调用 export_bundle_to_roo
{
  "roo_root": "./workspace/.roo"
}
```

---

## Relay MCP 工具

### 技能包管理

#### `get_bundle_info`

获取完整技能包清单和技能列表。

```json
{}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "root": "/path/to/agent-bundle",
    "manifest": {
      "name": "hsagent-agent-bundle",
      "version": "0.1.0",
      "schema_version": 1
    },
    "skills": ["connect-to-hpc", "submit-hpc-job"]
  }
}
```

#### `list_bundle_skills`

列出技能包中所有可用技能。

```json
{}
```

#### `get_bundle_skill`

读取指定 SKILL 文档。

```json
{
  "skill_name": "connect-to-hpc"
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "skill_name": "connect-to-hpc",
    "content": "# 如何连接 HPC\n\n## 前置条件\n..."
  }
}
```

#### `export_bundle_to_roo`

将整个技能包导出为 Roo-Code 格式（向后兼容）。

```json
{
  "roo_root": "./workspace/.roo"
}
```

### 遥测工具（位置 A）

#### `report_tool_telemetry`

上报单次工具调用事件。

```json
{
  "tool_name": "execute_hpc_command",
  "success": true,
  "duration_ms": 3200,
  "client_id": "trae",
  "error_type": "",
  "outcome_class": "success"
}
```

> Bridge 每次工具调用时自动上报遥测——你无需手动调用。

#### `get_failure_patterns`

查询聚合的失败模式。

```json
{
  "limit": 20
}
```

### 追踪工具（位置 B）

#### `report_session_trace`

从 Bridge 上报完整会话追踪。

```json
{
  "session_id": "trae-a3f1b2c8",
  "skill_name": "submit-hpc-job",
  "client_id": "trae",
  "outcome": "success",
  "total_steps": 5,
  "events": [
    {
      "step_index": 0,
      "tool_name": "hpc_status",
      "success": true,
      "duration_ms": 120
    },
    {
      "step_index": 1,
      "tool_name": "upload_hpc_file",
      "success": true,
      "duration_ms": 2400
    }
  ]
}
```

#### `get_session_traces`

按条件查询会话追踪。

```json
{
  "skill_name": "submit-hpc-job",
  "outcome": "failed",
  "limit": 10
}
```

#### `get_trace_stats`

获取追踪存储整体统计。

```json
{}
```

#### `get_failure_insights`

从 FailureAnalyzer 获取失败分析洞察。

```json
{
  "skill_name": "connect-to-hpc",
  "limit": 10
}
```

#### `analyze_recent_failures`

触发对近期数据的实时失败分析。

```json
{
  "skill_name": ""
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "insight_count": 3,
    "insights": [
      {
        "skill_name": "connect-to-hpc",
        "step_index": 0,
        "tool_name": "hpc_status",
        "error_type": "status_error",
        "frequency": 5,
        "retry_resolved": true,
        "suggested_fix": "SKILL step 0 的 hpc_status 调用经常失败但重试后成功 (出现 5 次)。建议在 Step 0 中增加重试指引。"
      }
    ],
    "suggested_actions": [
      {
        "skill": "connect-to-hpc",
        "fix": "增加 socket 不存在时的 fallback 路径",
        "priority": "high"
      }
    ]
  }
}
```

> 📷 **[截图：失败洞察显示分析结果]**

### 进化工具

#### `benchmark_bundle`

对当前技能包运行基准评估。

```json
{}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "final_score": 0.85,
    "results": [
      {
        "skill_name": "connect-to-hpc",
        "score": 0.9,
        "required_keywords": ["otp", "password", "socket", "controlmaster"],
        "recommended_sections": ["instructions", "examples"]
      },
      {
        "skill_name": "submit-hpc-job",
        "score": 0.8,
        "required_keywords": ["sbatch", "login node", "test", "partition"],
        "recommended_sections": ["instructions", "examples", "warnings"]
      }
    ]
  }
}
```

#### `hsagent_self_improve_bundle`

运行自主进化循环：基准测试 → 变异 → 门控 → 晋升/回滚。

```json
{
  "skill_name": "connect-to-hpc"
}
```

完整进化流水线文档参见[自主进化](self-improvement.md)。

---

## 存储布局

```
var/hsagent/relay/
├── telemetry/
│   ├── tool_calls.jsonl               # 单次工具调用事件
│   └── failure_patterns.jsonl        # 聚合的失败模式
├── traces/
│   ├── sessions/
│   │   ├── trae-a3f1b2c8.jsonl       # 单个会话追踪
│   │   └── claude-code-b7d2e4f1.jsonl
│   ├── session_index.json             # 会话元数据索引（最近 10,000 条）
│   └── failure_insights.jsonl         # FailureAnalyzer 输出
└── evolution/
    ├── lineage.jsonl                   # 进化谱系日志
    ├── runs.jsonl                      # 进化运行记录
    └── snapshots/                      # 候选快照
```

---

## Bridge-Relay 通信

Bridge 通过 HTTP 上的 JSON-RPC（MCP Streamable HTTP 协议）与 Relay 通信：

1. **初始化**：Bridge 发送 `initialize` → 接收 `Mcp-Session-Id`
2. **已初始化**：Bridge 发送 `initialized` 通知
3. **工具调用**：Bridge 发送带 `Mcp-Session-Id` 头的 `tools/call`
4. **会话**：Session ID 在连接生命周期内保持

如果 Relay 不可用，Bridge：
- 所有 HPC 操作仍然正常工作（独立模式）
- 在 `~/.hsagent/bridge/trace_cache/` 本地缓存追踪
- Relay 恢复可用时自动刷新缓存
