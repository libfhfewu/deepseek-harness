# 「记忆驱动 + 轨迹评测 + 受控 RSI」Agent 平台技术规划

> **项目定位**：基于 DeepSeek Harness (`dsh`) 全插件底座，面向可客观自动判分的垂直任务（**Text2SQL** 与 **代码修复 / 工具调用**），构建一套具备 **双时序情景记忆、全链路轨迹评测、受控自我改进（RSI）与门禁自动回滚** 能力的工程化 Agent 平台。

---

## 1. 标杆开源项目借鉴与工程落地对照

本平台不盲目堆砌重型外部中间件，而是精准吸收 2025–2026 行业标杆开源项目的核心机制，结合 `dsh` 原生能力做轻量化、单文件零运维落地：

| 模块 | 参考开源项目 | 吸收的核心思想 | 在 DSH 底座上的轻量化落地方式 |
|---|---|---|---|
| **时序与情景记忆** | **Graphiti (Zep)**<br>**Reflexion** | • 双时序四时间戳模型（真实世界 `valid_at / invalid_at` + 系统记录 `created_at / expired_at`）<br>• 非破坏性冲突覆盖（旧规则标失效不硬删，保留审计链与历史回溯）<br>• 失败轨迹反思沉淀为情景记忆（Episodic Reflection） | 用 Node 26 内置 **`node:sqlite`**（实体/边表 + FTS5 + 复用百炼/硅基 Embedding 向量）替代重型 Neo4j，通过 `agent/pre-step` 自动按「语义 × 时间衰减 × 验证置信度」加权注入 |
| **自动化轨迹评测** | **Inspect AI (UK AISI)**<br>**DeepEval** | • `Task = Dataset + Solver + Scorer + Transcript` 标准化四元抽象<br>• 超越黑盒最终答案，引入轨迹级指标：`ToolCorrectness`、冗余步数/死循环率、Token 成本与延迟 | 直接消费 DSH 原生持久化的 **`Session` 事件流（JSONL）** 作为 Transcript，零额外埋点；通过内置客观校验器（SQL 执行比对 / 单测 `pass@1`）+ 可选 LLM Judge 自动打分 |
| **受控 RSI 自我优化** | **DSPy (GEPA / MIPROv2)**<br>**TextGrad** | • **GEPA (ICLR 2026)**：基于自然语言轨迹反思的进化式 Prompt 优化与多目标 Pareto 候选保留<br>• **TextGrad**：将终态失败反向归因为面向具体组件（规则/Prompt/工具描述）的“文本梯度” | 严格限制优化面在**程序性记忆规则、System Prompt 片段、工具补充说明**三类受控文本资产；所有候选版本必须在 **Hidden Val 隐藏验证集** 通过硬门禁才晋升，否则自动回滚 |

---

## 2. 总体系统架构

所有模块继续遵守**零侵入上游源码**原则，全部作为独立插件挂载在 `custom/plugins/` 与 `custom/benchmarks/` 下：

```mermaid
flowchart TB
    subgraph Bench["垂直基准任务层 (custom/benchmarks/)"]
        B1["Text2SQL 基准集<br/>(Train / Hidden Val + SQLite 客观校验)"]
        B2["代码修复 & 工具调用基准集<br/>(Train / Hidden Val + 单测 pass@1)"]
    end

    subgraph Runtime["DSH Agent 运行时"]
        Agent["Agent Loop + Tools<br/>(sql_exec / fs / shell)"]
        Session["Session 事件日志<br/>(Turn / Step / Tool / Token / Latency)"]
        Agent --> Session
    end

    subgraph Mem["模块 1: 时序与情景记忆 (custom/plugins/temporal-memory)"]
        Episodic["情景反思库 (Reflexion)<br/>失败归因 + 纠正策略 + 生效统计"]
        Temporal["双时序规则/事实库 (Graphiti)<br/>valid_at / invalid_at / expired_at / 衰减"]
        Injector["agent/pre-step 加权检索注入"]
        Episodic --> Injector
        Temporal --> Injector
        Injector -->|"动态注入上下文"| Agent
    end

    subgraph Eval["模块 2: 轨迹评测引擎 (custom/plugins/eval-engine)"]
        Runner["离线批量 Runner (Dataset -> Solver)"]
        Scorer["多维 Scorer<br/>成功率 / 工具准确率 / 死循环率 / Token / 延迟"]
        EvalDB["评测结果库 (eval.sqlite)"]
        Bench --> Runner
        Runner --> Agent
        Session --> Scorer
        Scorer --> EvalDB
    end

    subgraph RSI["模块 3: 受控 RSI 闭环 (custom/plugins/rsi-loop)"]
        Reflector["失败归因器 (TextGrad 文本梯度)"]
        Proposer["候选补丁生成器 (GEPA 反思进化)<br/>规则 / System Prompt / 工具描述"]
        Gate["门禁评估器 (Hidden Val 硬回归)"]
        Registry["版本注册表 (Promote / Rollback)"]
        EvalDB -->|"Train 失败轨迹"| Reflector
        Reflector --> Proposer
        Proposer -->|"候选版本"| Gate
        Gate -->|"调 Runner 跑 Hidden Val"| Runner
        Gate -->|"指标严格提升且无回退"| Registry
        Registry -->|"生效版本"| Temporal
        Registry -->|"生效 Prompt 版本"| Agent
    end
```

---

## 3. 目录与插件规划

```text
custom/
├── benchmarks/
│   ├── text2sql/                   # Text2SQL 垂直基准（本地业务 SQLite 库 + Train/Val 题集 + SQL 执行比对器）
│   └── code-repair/                # 代码修复/工具调用垂直基准（微型 TS 缺陷样本 + node --test 校验器）
└── plugins/
    ├── temporal-memory/            # 模块 1：双时序事实/规则记忆 + 情景反思记忆（SQLite + 混合检索 + 时间衰减）
    ├── eval-engine/                # 模块 2：Inspect AI 风格轨迹评测引擎（Dataset/Solver/Scorer/Report）
    └── rsi-loop/                   # 模块 3：受控 RSI 闭环（Reflector/Proposer/Gatekeeper/版本回滚 + /rsi 可视化面板）
```

---

## 4. 三大核心模块详细设计

### 模块 1：时序与情景记忆（`custom/plugins/temporal-memory/`）

#### 4.1 双时序模型（借鉴 Graphiti）
每条事实或规则记录维护 **4 个时间戳** 与冲突链：
- `created_at`：系统首次写入时间
- `valid_at`：该事实/规则在现实世界开始生效的时间
- `invalid_at`：在现实世界失效的时间（`NULL` 表示仍有效）
- `expired_at`：被系统检测到冲突并由新规则覆盖的时间（`NULL` 表示未被覆盖）
- `superseded_by`：指向替代它的新记录 ID（保留完整演化历史，支持 Point-in-Time 回溯）

#### 4.2 情景反思库（借鉴 Reflexion）
针对失败任务记录结构化教训：
- `task_domain`（如 `text2sql` / `code-repair`）
- `failure_signature`（错误模式指纹，如 `ambiguous_column`、`missing_null_guard`、`tool_loop`）
- `root_cause`（自然语言归因）
- `lesson_rule`（可执行纠正规则）
- `hit_count` / `helped_count`（被检索注入次数 vs 注入后任务成功次数，用于动态计算置信度）

#### 4.3 遗忘衰减与混合检索打分
检索时融合 3 个因子（复用已验证的中文 FTS5 + Embedding/Rerank 基础设施）：
$$\text{FinalScore} = \text{HybridRelevance} \times \exp(-\lambda \cdot \Delta t_{\text{days}}) \times \text{ConfidenceWeight}$$
- 只召回当前有效记录（`invalid_at IS NULL AND expired_at IS NULL`）；
- 新写入规则若与已有有效规则语义相似度 > 阈值（如 `0.82`），触发**冲突仲裁器（LLM Arbitration）**：确认冲突后将旧规则置 `expired_at = now`、`superseded_by = new_id`，实现非破坏性覆盖。

---

### 模块 2：自动化轨迹评测引擎（`custom/plugins/eval-engine/`）

#### 4.4 Inspect AI 风格四元抽象
- **`EvalDataset`**：标准 JSONL 格式，严格拆分 `train`（供 RSI 归因进化）与 `hidden_val`（**禁止归因器读取**，仅用于门禁验收防过拟合）。
- **`EvalSolver`**：驱动 DSH Agent 在隔离沙箱目录/只读 SQLite 上执行任务，收集完整 `Session` 事件轨迹。
- **`EvalScorer`**：客观执行验证器 + 轨迹过程诊断器：
  1. **最终任务成功率（`task_success`）**：
     - Text2SQL：在目标 SQLite 执行生成 SQL 与标准 SQL，对比结果集（支持列顺序/浮点精度容差）；
     - 代码修复：在临时工作副本应用修复后运行 `node --test`，以全部用例通过（`pass@1`）判定。
  2. **工具调用准确率（`tool_accuracy`）**：合法工具调用数 / 总工具调用数（统计参数校验失败、不存在的工具、执行报错）。
  3. **冗余步数与死循环率（`loop_rate` / `redundant_steps`）**：检测连续或近邻重复调用相同 `(toolName, argsHash)` 的死循环模式与超出基准步数的冗余步。
  4. **成本与效率（`token_cost` / `latency_ms`）**：直接汇总 DSH Session 中的 `inputTokens`、`outputTokens`、`cachedTokens`、端到端耗时与步数。
- **`EvalReport`**：持久化到 `eval.sqlite`，支持任意两个 `run_id` / `version_id` 之间的逐题对比（通过→失败的**回归样本**高亮标红！）。

---

### 模块 3：受控 RSI 自我改进闭环（`custom/plugins/rsi-loop/`）

#### 4.5 优化闭环 5 步流水线（借鉴 DSPy GEPA + TextGrad）
1. **基线评测（Baseline）**：用当前生效版本 `vN` 跑 `train` 与 `hidden_val`，记录基线指标向量 $M(v_N)$。
2. **失败归因（Reflector / TextGrad）**：抽取 `train` 集中的失败样本与高冗余轨迹，生成结构化**文本梯度**：
   - 错误类型（SQL 语法/Schema 误解/工具误用/死循环/漏边界条件）
   - 失败发生在哪一步（定位到具体 `step` 与 `tool/call`）
   - 应该修改哪个受控目标（新增情景反思规则 / 覆盖冲突规则 / 修订 System Prompt / 补充工具描述）
3. **受控提案（Proposer / GEPA）**：每次迭代生成 $K$ 个候选补丁（默认 $K=2\sim3$），每个候选是一份**可审计、可 diff 的版本快照**（`CandidateVersion`），包含：
   - `prompt_patch`：System Prompt 增量/修订段落
   - `tool_hint_patch`：工具使用补充提示
   - `memory_rules_delta`：新增或覆盖的程序性规则列表
4. **门禁验证（Gatekeeper on Hidden Val）**：
   - 在**隐藏验证集**上独立运行每个候选版本，与当前线上版本 `vN` 做严格门禁比对：
     - **硬条件 1（主指标提升）**：`hidden_val` 任务成功率严格提升（$\Delta \text{SuccessRate} \ge +\epsilon$，或成功率持平且冗余步数/死循环率显著下降 $\ge 15\%$）；
     - **硬条件 2（低回退约束）**：原有通过样本的退化数不超过阈值（例如 `regression_count == 0` 或净增益 $\ge +2$ 题）；
     - **硬条件 3（成本与稳定性护栏）**：平均 Token 消耗增幅 $\le 20\%$，且死循环率不得上升。
5. **晋升或自动回滚（Promote / Rollback）**：
   - 满足全部门禁且位于 Pareto 前沿最优的候选 → 状态置为 `promoted`，写入版本注册表并热生效为 `v(N+1)`；
   - 不满足门禁 → 状态置为 `rejected`，**自动回滚**至 `vN`，并将“为什么这个补丁引发回退”记入进化审计日志，避免后续迭代重复踩坑。

#### 4.6 可视化控制台（原生侧边栏 `/rsi`）
延续 `kb` 和 `studio` 的原生集成风格，通过 `sidebar.panellist` + `main` 注册「**评测与进化**」面板：
- **进化曲线总览**：各版本（`v0 → v1 → v2 ...`）在 Train / Hidden Val 上的成功率、工具准确率、死循环率、Token 成本折线图。
- **时序记忆浏览器**：查看当前生效规则、已过期/被覆盖的冲突规则演化链、时间衰减分与命中有效率。
- **单次评测轨迹诊断**：逐题查看成功/失败/退化样本、工具调用链与冗余高亮。
- **RSI 迭代与门禁审计**：一键触发一轮 RSI 进化、查看 Prompt/规则 Diff、门禁放行/回滚原因，支持人工一键回滚到任意历史版本。

---

## 5. 分阶段实施路线与验收标准

### Stage 1：双垂直基准集与离线评测底座（`eval-engine` + `benchmarks/`）
- [ ] 构建 **Text2SQL 基准集**（本地 SQLite 电商/教务/财务多表库，30 题 Train + 20 题 Hidden Val + `sql_query` 只读工具 + SQL 结果集精确比对器）
- [ ] 构建 **代码修复 / 工具调用基准集**（15 题 Train + 10 题 Hidden Val 微型 TS 缺陷项目 + `node --test` 客观 `pass@1` 校验器）
- [ ] 实现 `custom/plugins/eval-engine/`：Dataset 加载、DSH Runner、5 维轨迹 Scorer、SQLite 持久化与版本 Diff 报告
- **验收标准**：一条命令跑完两个基准集的 `v0` 基线评测，输出可复现的 5 维指标报告并落盘。

### Stage 2：时序与情景记忆插件（`temporal-memory`）
- [ ] 实现双时序事实/规则表（四时间戳 + `superseded_by` 冲突覆盖链）与情景反思表
- [ ] 实现混合检索 + 指数时间衰减 + 置信度加权排序 + 冲突仲裁器
- [ ] 接入 `agent/pre-step` 自动按任务域注入高置信度有效记忆，并注册人工/模型管理工具（`mem_add` / `mem_search` / `mem_timeline` / `mem_invalidate`）
- **验收标准**：单测覆盖时间点回溯查询、新旧规则冲突自动覆盖（旧规则标 `expired_at`）、遗忘衰减排序与 `pre-step` 注入；对比测试确认记忆注入后任务重复犯错率明显下降。

### Stage 3：受控 RSI 自我改进闭环（`rsi-loop`）
- [ ] 实现版本化配置载体（`VersionRegistry`：管理 System Prompt 段落、工具补充提示与程序性规则快照，支持毫秒级热切换与回滚）
- [ ] 实现失败归因器（Reflector / TextGrad）与候选补丁生成器（Proposer / GEPA 反思进化）
- [ ] 实现隐藏验证集硬门禁（Gatekeeper）与自动晋升 / 回滚引擎
- **验收标准**：在 Text2SQL 与代码修复基准上连续跑通 3 轮受控 RSI 迭代，产出至少 1 次真实门禁晋升与 1 次劣质候选自动回滚记录，证明闭环可控且可量化提升。

### Stage 4：可视化「评测与进化」工作台（`/rsi` 原生侧边栏）
- [ ] 实现 `/rsi-api/*` 接口与浅/暗主题自适应管理页面
- [ ] 展示版本进化曲线、时序记忆冲突链、轨迹多维评测明细、Prompt/规则 Diff 与一键触发 RSI / 手动回滚
- **验收标准**：在 Web / Desktop 左侧栏直接可观测完整记忆演化、评测跑批与 RSI 门禁历史。
