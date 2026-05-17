# 🧬 自主进化（A-Evolve）

HSAgent 内置自主进化引擎，灵感来自 [A-Evolve](https://github.com/A-EVO-Lab/a-evolve)，可以基于真实使用数据和基准测试结果自动进化其 SKILL 文档。

---

## 进化流水线

```
[遥测 + 基准测试 + 失败洞察]
                │
                ▼
     ┌─────────────────────┐
     │  候选生成器          │
     │  • 补充缺失关键词    │
     │  • 补全章节内容      │
     │  • 丰富指令说明      │
     └──────────┬──────────┘
                │
                ▼
           ┌────────┐
           │  门控   │
           │  评分   │
           └────┬───┘
                │
        ┌───────┴───────┐
        │               │
   评分 ≥ 阈值       评分 < 阈值
        │               │
        ▼               ▼
   ┌─────────┐    ┌──────────┐
   │  晋升    │    │  回滚    │
   │  版本递增│    │  恢复原版│
   │  记录谱系│    │  标记失败│
   └─────────┘    └──────────┘
```

---

## 进化对象

HSAgent 进化的是**软状态**（文档），而非代码：

| 层级 | 对象 | 路径 | 进化频率 |
|------|------|------|---------|
| L1 | 技能文档 | `skills/*/SKILL.md` | 高——最频繁 |
| L2 | 系统提示 | `prompts/system.md` | 中 |
| L3 | 策略 | `policies/*.yaml` | 低——需人工审核 |
| L4 | 工具代码 | — | ❌ 不自动进化 |

---

## 工作原理

### 第 1 步：基准测试当前状态

基准测试根据预定义标准评估每个 SKILL 文档：

```json
// 调用 benchmark_bundle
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

**评分公式：**

```
skill_score = (keyword_score + section_score) / 2

keyword_score = (匹配关键词数 / 总关键词数)
section_score = (匹配章节数 / 总章节数)

final_score = 所有技能评分的平均值
```

- **关键词评分**：SKILL 内容中包含的必需关键词百分比
- **章节评分**：SKILL 内容中包含的推荐章节百分比

### 第 2 步：生成候选

进化引擎通过改进 SKILL 内容创建候选：

1. 对当前工作区拍摄快照
2. 读取每个 SKILL 文档
3. 识别缺失的关键词和章节
4. 将缺失内容追加到 SKILL 文档
5. 将修改版本保存为候选

**当前变异策略：**

| 策略 | 说明 | 触发条件 |
|------|------|---------|
| 关键词补全 | 添加缺失的必需关键词及解释文本 | 基准测试 keyword_score < 1.0 |
| 章节补全 | 添加推荐的章节标题及占位内容 | 基准测试 section_score < 1.0 |
| 失败驱动 | 将 FailureAnalyzer 洞察融入 SKILL 指令 | FailureInsight 频率 ≥ 3 |

### 第 3 步：门控评估

候选按相同基准测试评估：

```
if candidate_score >= gate_threshold:
    → 晋升：候选成为新当前版本
else:
    → 回滚：恢复之前版本，标记候选为失败
```

默认 `gate_threshold`：0.5（可配置）

### 第 4 步：晋升或回滚

**晋升：**
- 候选 SKILL 文档替换当前版本
- 技能包版本号递增
- 写入谱系记录，包含 candidate_id、评分和差异摘要

**回滚：**
- 恢复之前的工作区快照
- 候选在谱系日志中标记为失败
- 不影响当前用户

---

## 运行自主进化

### 通过 MCP 工具

```json
// 改进特定技能
{
  "skill_name": "connect-to-hpc"
}

// 改进所有技能
{
  "skill_name": ""
}
```

**响应：**

```json
{
  "status": "success",
  "data": {
    "run_id": "run_20260420_001",
    "before_score": 0.85,
    "after_score": 0.92,
    "promoted": true,
    "improved_skills": ["connect-to-hpc"],
    "snapshot_path": "/var/lib/hsagent/relay/evolution/snapshots/candidate_001"
  }
}
```

### 通过 CLI（高级）

```bash
python -m hsagent_relay  # 启动 Relay 服务器
# 然后通过 MCP 客户端调用 hsagent_self_improve_bundle
```

> 📷 **[截图：自主进化循环运行并显示评分提升]**

---

## 进化谱系

每次进化尝试都记录在 `lineage.jsonl` 中：

```json
{
  "run_id": "run_20260420_001",
  "candidate_id": "candidate_001",
  "cycle": 1,
  "skill_name": "connect-to-hpc",
  "score_before": 0.85,
  "score_after": 0.92,
  "gate_threshold": 0.5,
  "promoted": true,
  "timestamp": "2026-04-20T10:30:00Z"
}
```

---

## 进化配置

### 基准测试任务

基准测试根据 `agent_bundle_tasks.json` 中定义的任务评估技能：

```json
[
  {
    "target_skill": "connect-to-hpc",
    "required_keywords": ["otp", "password", "socket", "ControlMaster"],
    "recommended_sections": ["Instructions", "Examples"]
  },
  {
    "target_skill": "submit-hpc-job",
    "required_keywords": ["sbatch", "login node", "test", "partition"],
    "recommended_sections": ["Instructions", "Examples", "Warnings"]
  }
]
```

你可以自定义此文件，添加适合你 HPC 环境的更多评估标准。

### 门控阈值

候选晋升所需的最低分数。默认：0.5

- 更高的阈值 → 更严格的质量，更少的晋升
- 更低的阈值 → 更激进的进化，但有回归风险

### 快照策略

每次进化循环前，会拍摄完整的工作区快照：

```
var/hsagent/relay/evolution/
├── lineage.jsonl           # 进化历史日志
├── runs.jsonl              # 运行元数据
└── snapshots/
    └── candidate_001/      # 完整工作区快照
        ├── manifest.json
        ├── skills/
        │   ├── connect-to-hpc/SKILL.md
        │   └── submit-hpc-job/SKILL.md
        └── ...
```

快照支持即时回滚——如果晋升的候选引发问题，可立即恢复之前版本。

---

## 失败驱动进化

HSAgent 自主进化最强大的方面是**失败驱动进化**——利用生产使用中的真实失败模式来指导 SKILL 改进。

### 流程

```
用户调用工具 → Bridge 记录追踪 → Relay 分析失败
    → FailureAnalyzer 生成洞察 → EvolutionEngine 使用洞察
    → SKILL 文档改进 → 下一个用户获得更好的指引
```

### 示例

1. 用户在调用 `hpc_status` 时持续遇到 `missing_hpc_session` 错误
2. FailureAnalyzer 检测到："hpc_status 在步骤 0 失败，`status_error`，出现 5 次，重试后解决"
3. 洞察："SKILL 步骤 0 应增加 socket 不存在的 fallback，并引导用户重新登录"
4. EvolutionEngine 将此指引添加到 `connect-to-hpc` SKILL
5. 未来的 AI 助手读取改进后的 SKILL，在执行命令前主动检查会话状态

> 📷 **[截图：进化谱系显示失败驱动的改进循环]**

---

## 未来增强（路线图）

| 功能 | 说明 | 目标版本 |
|------|------|---------|
| LLM 驱动变异 | 使用 OpenAI/Anthropic 重写 SKILL 内容 | v0.3 |
| 金丝雀部署 | 先向部分用户推出改进的技能 | v0.3 |
| 留出集验证 | 在留出基准任务上测试技能 | v0.3 |
| 多技能包进化 | 并发进化多个技能包 | v0.5 |
| 代码级变异 | 进化工具实现代码（需严格门控） | v0.5+ |

---

## 参考文献

- [A-Evolve: Agentic Evolution is the Path to Evolving LLMs](https://arxiv.org/abs/2602.00359)
- [A-Evolve GitHub 仓库](https://github.com/A-EVO-Lab/a-evolve)
- [Darwin Godel Machine](https://arxiv.org/abs/2505.22954)
