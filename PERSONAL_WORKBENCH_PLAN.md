# WuLi Agent 个人工作台开发规划文档

> **文档定位**：本文档是 **WuLi Agent 个人 AI 工作台** 的产品与工程总纲，统一对齐「当前真实代码状态」「后续分阶段路线图」「接口与存储总览」「协作发版与验收标准」。
> **关联文档**：
> - 早期底座二开演进记录：[DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md)
> - 记忆 + 评测 + 受控 RSI 专项技术设计：[RSI_AGENT_PLATFORM_PLAN.md](./RSI_AGENT_PLATFORM_PLAN.md)
> - 团队分支、PR、Tag 发布与回滚规范：[custom/CONTRIBUTING.md](./custom/CONTRIBUTING.md)
> - 云端部署与环境变量指南：[custom/deploy/README.md](./custom/deploy/README.md)

---

## 1. 产品定位与核心原则

### 1.1 产品定位

**WuLi Agent** 不是单一聊天壳，也不是纯媒体生成工具，而是一套面向**个人与小团队**的 **AI 个人工作台**：

- **主干能力（日常高频）**：对话与技能编排、个人知识库（Agentic RAG）、双时序长期记忆、跨端远程协同（小程序/H5 ↔ 云端工作站/本地电脑）、可观测的评测与自我进化（RSI）。
- **子工作台（垂直场景）**：创作中心（生图 / 生视频 / 配音）、无限画布（分镜 / AI 评审 / 混音字幕 / 成片导出）、技能中心（自定义 SOP 与模型路由）。

### 1.2 工程与架构红线

1. **零侵入上游源码**：所有自研代码、部署脚本、移动端工程与基准集统一收口在 `custom/` 目录；新增 CI/CD 使用独立文件 `.github/workflows/wuli-ci-deploy.yml`，降低同步 `upstream/master` 成本。
2. **单一视觉语言**：全端统一为 **暖白纸感浅色（`#f5f4f0`）/ 暖石炭灰深色（`#141413`）+ 森林墨绿主色（浅 `#1f4e46` / 深 `#7eb5a6`）**，克制层次、细滚动条、双主题自适应。
3. **单一真相源与自动化发布**：`develop` 为集成分支，任务走 `feat/*` / `fix/*` PR 合入；生产环境只由 `wuli-v*` Git Tag 触发 GitHub Actions 发布，禁止多人协作期间手动 `scp` 覆盖服务器。
4. **安全与数据隔离**：`.env`、API 密钥、`data/`、`.dsh-dev/`、`*.sqlite*` 永不进 Git；代码挂载卷（`:ro`）与持久化数据卷（`./data/`）严格分离；对外开放多用户前，`dsh`（`3080`）仅作管理员台。
5. **可客观验证优先**：记忆、评测、RSI 与核心服务均优先使用 `node:sqlite` + 客观校验器 + 自动化单测，拒绝无验证黑盒改动。

---

## 2. 总体系统架构

```mermaid
flowchart TB
    subgraph Clients["用户交互端"]
        Web["网页端 / 桌面端 (DSH Host 3080)<br/>对话 · 技能中心 · 知识库 · 创作 · 画布 · 评测与进化"]
        Mobile["移动端 (custom/mobile, uni-app Vue 3)<br/>工作台 · 对话 · 资料与记忆 · 模板 · 产物 · 我的"]
    end

    subgraph Cloud["腾讯云单机部署 (Docker Compose)"]
        Relay["dsh-relay 独立网关 (3090)<br/>配对码 · clientToken 隔离 · 任务队列 · 审批"]
        DSH["dsh-workspace 核心宿主 (3080)<br/>官方 @deepseek-ai/dsh + custom/ 全插件"]
        Data["持久化卷 (custom/deploy/data/)<br/>dsh-home (SQLite/素材/会话/凭据) · relay.sqlite"]
    end

    subgraph Plugins["custom/ 自研插件矩阵"]
        Wuli["wuli (品牌/技能/模型/模拟账号)"]
        KB["kb (Agentic RAG 知识库)"]
        Assets["assets (内容寻址素材库)"]
        Studio["studio (生图/生视频/配音队列)"]
        Canvas["canvas (无限画布/AI分镜/成片渲染)"]
        Bridge["bridge (跨端任务执行器)"]
        Mem["temporal-memory (双时序与情景记忆)"]
        Eval["eval-engine (五维轨迹评测)"]
        RSI["rsi-loop (门禁闭环 + /rsi 工作台)"]
    end

    Mobile <-->|"HTTPS/HTTP + X-Client-Token"| Relay
    Bridge <-->|"轮询拉取 + 状态回传"| Relay
    Web <--> DSH
    DSH --- Plugins
    Plugins --> Data
    Relay --> Data
```

### 2.1 三类运行单元边界

| 运行单元 | 代码路径 | 部署形态 | 对外端口 | 更新方式 |
| :--- | :--- | :--- | :--- | :--- |
| **网页端（前后端一体）** | `custom/plugins/*` + `custom/skills/` + `custom/benchmarks/` + `custom/cordis.patch.yml` | 容器 `dsh-workspace`（`:ro` 挂载） | `3080` | `wuli-v*` Tag 自动同步并重启（改 `Dockerfile`/`entrypoint.sh`/依赖时自动 `--build`） |
| **跨端中继网关** | `custom/relay/` | 容器 `dsh-relay`（`:ro` 挂载） | `3090` | 随 `wuli-v*` Tag 自动同步并更新 |
| **小程序 / H5 / App** | `custom/mobile/` | 独立前端工程，不上服务器 | 无 | 本地 `npm run build:mp-weixin` 后用微信开发者工具上传发布 |

---

## 3. 现状盘点（截至 `wuli-v0.1.9`）

### 3.1 模块完成度矩阵

| 模块 | 目录 | 当前状态 | 核心能力与已知差距 |
| :--- | :--- | :--- | :--- |
| **品牌与技能中心** | `custom/plugins/wuli/` | 已上线 | 定制品牌标、首页快捷场景、技能搜索/收藏/新建/编辑（`.user-skills/`）、技能级模型路由、多模型管理；左下角登录仍为浏览器 `localStorage` 模拟演示 |
| **Skills 与 MCP** | `custom/skills/`、`custom/mcp-servers/` | 已上线 | 5 个业务 Skill（`kb-rag`、`memory-workflow`、`video-script-storyboard`、`web-research-brief`、`custom-dev-guide`）；3 个 MCP（`memory`、`context7`、`playwright`） |
| **知识库（RAG）** | `custom/plugins/kb/` | 已上线 | SQLite FTS5 中文检索 + 可选 Embedding/Rerank 混合检索、父子切片、目录树、6 个模型工具（`kb_list`/`kb_ingest`/`kb_tree`/`kb_search`/`kb_read_section`/`kb_delete`）、`/kb` 管理台、聊天输入框选库与 `agent/pre-step` 自动预检索 |
| **统一素材库** | `custom/plugins/assets/` | 已上线 | SQLite 元数据 + sha256 内容寻址存储、HTTP `Range` 206 分段预览、前置文件头校验 |
| **创作中心** | `custom/plugins/studio/` | 已上线 | 生图（OpenAI 兼容 & MiniMax）、生视频（MiniMax V1/V2）、独立「配音」工作台（`POST /studio-api/speech`）、独立任务队列与提示词优化 |
| **视频创作画布** | `custom/plugins/canvas/` | 已上线 | 7 类多模态节点、拖拽吸附/对齐分布、撤销重做、`lite=1` 轻量轮询、AI 分镜、看图评审、配音混音、智能断句 SRT 字幕烧录、720P/1080P、`fade` 转场、全局 BGM、异步导出、`canvas_list_projects`/`canvas_create_storyboard`/`canvas_generate_project`/`canvas_render_film` 4 个对话工具 |
| **跨端中继网关** | `custom/relay/` | 已上线 | 6 位配对码、SQLite 持久化、`relay_client_tokens` + `X-Client-Token` 单设备强隔离（未授权 `401` / 跨设备 `403`）、解绑吊销、独立 `main.ts` 启动入口；暂为 HTTP 轮询，尚未升级 WSS 与多用户账号体系 |
| **本地/云端 Bridge** | `custom/plugins/bridge/` | 已上线 | 自动注册心跳、支持 `agent`（含 `useKb`）、`kb_search`、`canvas_create`、`canvas_render`、`speech`；尚未接入 `ctx.agents` 全量 Session 流式事件与远程高危审批拦截 |
| **移动端小程序** | `custom/mobile/` | 代码完成 | 4 个 Tab（工作台/对话/资料/我的）+ 4 个二级页（模板/指南/任务详情/产出归档）、双主题与纸纹背景图、已支持 `clientToken`；待完成真机连腾讯云 `3090` 全链路验收与微信提审 |
| **评测引擎** | `custom/plugins/eval-engine/` | 已上线 | 五维打分（成功率、工具准确率、死循环率、冗余步数、Token 成本与延迟）、`eval.sqlite`、版本 Diff 回归高亮、CLI 烟雾脚本 |
| **Text2SQL 基准** | `custom/benchmarks/text2sql/` | 已上线 | 5 表电商 SQLite 库、8 题 `train` + 6 题 `hidden_val`、只读安全拦截与结果集比对器 |
| **双时序与情景记忆** | `custom/plugins/temporal-memory/` | 已上线 | Graphiti 四时间戳与 `superseded_by` 非破坏性冲突覆盖、时间点回溯、Reflexion 反思库、指数衰减加权检索；尚未自动接入主对话 `agent/pre-step` 与注册模型管理工具 |
| **受控 RSI 与 `/rsi`** | `custom/plugins/rsi-loop/` | 已上线 | `Gatekeeper` 硬门禁、`VersionRegistry` 一键回滚、演示闭环与真实 LLM 闭环（严禁提案器接触 `hidden_val`）、`/rsi` 原生侧边栏；存在流式 `chunk.text` 去重隐患（见 3.2） |
| **协作与 CI/CD** | `.github/workflows/wuli-ci-deploy.yml`、`custom/deploy/` | 已跑通 | PR/push 跑 16 个单测与语法检查；`wuli-v*` Tag 自动白名单打包、安全扫描、SSH 部署、自适应重启/`--build` 与 `/health` 探针 |

### 3.2 已知技术债与待修正项（高优先级）

| 编号 | 问题 | 影响 | 归属阶段 |
| :--- | :--- | :--- | :--- |
| `TD-01` | `packages/client/ui-action-center/` 与 `packages/client/ui-command-palette/` 写在 `packages/` 下 | 不会随 `wuli-v*` 标签自动同步到腾讯云线上（线上容器使用预构建 `@deepseek-ai/dsh`） | Phase 7 |
| `TD-02` | `custom/plugins/rsi-loop/src/index.ts` 流式读取判断为 `if (typeof chunk.text === 'string')` | 对比 `bridge` 的 `chunk.type === 'text-delta'`，若某供应商结束帧重复携带 `text`，可能造成 SQL 或 JSON 重复拼接 | Phase 7 |
| `TD-03` | `custom/plugins/kb/package-lock.json` 未纳入 Git | CI 只能使用 `npm install --no-package-lock`，存在次版本依赖漂移风险 | Phase 7 |
| `TD-04` | 小程序 `kb.vue` 的「长期记忆」与 Web 端 `temporal-memory` 尚未打通 | 移动端维护的记忆仅存本地 storage，未与桌面/云端双向同步 | Phase 8 |
| `TD-05` | 历史失败调试标签（`wuli-v0.1.0`~`0.1.4`、`0.1.6`、`0.1.7`）仍留在仓库 | Tags 页面冗余，容易混淆真正线上版本 | Phase 7 |
| `TD-06` | `custom/README.md` 与 `DEVELOPMENT_PLAN.md` 部分章节滞后 | 新协作者难以及时了解全貌 | Phase 7 |
| `TD-07` | 线上 `3080` 仍使用 `dsh` 单管理员 Host Token 门锁，`relay` 仍为设备配对无账号体系 | 不适合直接面向外部多用户公开注册使用 | Phase 10 |

---

## 4. 信息架构（IA）规划

### 4.1 网页端 / 桌面端侧边栏规划

| 导航项 | 路由 / Panel ID | 定位 | 状态 |
| :--- | :--- | :--- | :--- |
| 对话 | 默认主视图 | 个人 AI 主入口、快捷场景、`@` 选库与技能调用 | 已上线 |
| 技能中心 | `wuli-skills` | 搜索、收藏、自建技能 SOP 与技能级模型路由 | 已上线 |
| 行动中心 | `custom-action-center` | 聚合待处理审批、运行中任务、异常与未读会话 | 待从 `packages/` 迁移 |
| 命令面板 | `Ctrl/Cmd + K` | 全局跳转面板、工作区、会话与常用操作 | 待从 `packages/` 迁移 |
| 知识库 | `/kb`（`custom-kb`） | 文档入库、目录树精读、混合检索与向量化配置 | 已上线 |
| 创作中心 | `/studio`（`custom-studio`） | 生图、生视频、独立配音与统一作品库 | 已上线 |
| 视频创作 | `/canvas`（`custom-canvas`） | 无限画布多模态编排、AI 分镜、评审与成片导出 | 已上线 |
| 评测与进化 | `/rsi`（`custom-rsi-loop`） | 版本进化趋势、双时序记忆演化链、评测明细、门禁审计与回滚 | 已上线 |

### 4.2 移动端（`custom/mobile/`）对齐策略

- 保留 4 个一级 Tab（**工作台 / 对话 / 资料 / 我的**）与 4 个二级页（**模板 / 指南 / 任务详情 / 产出归档**）。
- 后续能力增量优先落在现有页面内（如在「资料」接入云端 `temporal-memory`、在「工作台」聚合待审批远程任务与最近评测摘要），避免底部 Tab 膨胀。

---

## 5. 后续分阶段开发路线图（Phase 7 – Phase 11）

### Phase 7：线上一致性与技术债清零（预计 3–5 天，P0 优先）

**目标**：消除「本地有、线上没有」的割裂感，修掉已知隐患，完成 `wuli-v0.1.9` 全量线上验收。

- [ ] **线上验收 `wuli-v0.1.9`**：确认 `http://106.53.82.58:3080/` 左侧栏可见「评测与进化」，跑通「演示闭环」及配置默认模型后的「运行真实 LLM 进化」；确认腾讯云安全组已放行 TCP `3090`。
- [ ] **解决 `TD-02`（流式去重）**：将 `custom/plugins/rsi-loop/src/index.ts` 流式接收改为 `if (chunk.type === 'text-delta' && typeof chunk.text === 'string')`，并补充流式 chunk 聚合单测。
- [ ] **解决 `TD-01`（迁移行动中心与命令面板）**：将 `ui-action-center` 与 `ui-command-palette` 逻辑按 `custom/plugins/` 零侵入插件形式落地（挂载 `sidebar.panellist` 与全局快捷键监听），完成后可评估清理或归档上游 `packages/` 目录改动，确保全部 Web 特色页面随 `wuli-v*` 上线。
- [ ] **接入 `temporal-memory` 至主对话**：在 `custom/plugins/temporal-memory/src/index.ts` 增加 Cordis 插件入口，提供 `mem_add` / `mem_search` / `mem_timeline` / `mem_invalidate` 4 个模型工具，并支持可选 `agent/pre-step` 自动注入高置信度有效记忆。
- [ ] **解决 `TD-03` / `TD-05` / `TD-06`**：确认 `custom/plugins/kb/package-lock.json` 提交策略（在 `custom/.gitignore` 显式放行并改回 `npm ci`）；清理冗余失败标签；更新 `custom/README.md` 目录与插件清单。
- **验收标准**：所有 Web 页面在线上 `3080` 可用；`wuli-ci-deploy.yml` CI 全绿且包含新增测试；`rsi-loop` 真实模型流式响应无重复拼接。

---

### Phase 8：个人工作台体验与跨端记忆联动（预计 1–2 周）

**目标**：让「个人工作台」真正从“工具集合”升级为“统一工作台 + 跨端协同闭环”。

- [ ] **工作台「今日概览」首页**：在新会话首页（`wuli/client.js`）或行动中心顶栏增加轻量状态摘要（待处理远程审批数、未读会话、最近创作任务、当前 RSI 生效版本与记忆条数），支持一键跳转。
- [ ] **打通跨端长期记忆（解决 `TD-04`）**：
  - `custom/relay/` 新增受 `X-Client-Token` 保护的 `/api/memory/list`、`/api/memory/upsert`、`/api/memory/invalidate` 队列或同步接口；
  - `custom/plugins/bridge/` 对接 `temporalMemory` 服务，双向同步用户在小程序「资料 → 长期记忆」与 Web 端「评测与进化 → 双时序记忆」的规则与偏好；
  - 小程序端保留离线缓存与冲突提示（以服务端 `updatedAt`/`supersededBy` 为准）。
- [ ] **升级 `bridge` 到真流式与审批**：
  - 支持将远程任务执行进度实时写入 `relay` 事件时间线（解决长任务“盲等”）；
  - 为高危操作（如批量删除、付费视频批量生成、本地 Shell 命令）触发 `approval_request` 推送，用户在小程序点击「允许 / 拒绝」后继续执行。
- [ ] **技能与模板互通**：统一 `custom/skills/`（YAML frontmatter + Markdown）与小程序 `templates.vue` 的场景字段，支持一键导入/导出个人常用指令包。
- **验收标准**：小程序新增一条个人偏好规则 → Web 端对话与 `/rsi` 可立即查到并注入；远程发起 `kb_search` / `agent` / `canvas_create` 任务可实时看到进度事件并支持审批。

---

### Phase 9：评测与 RSI 生产化（预计 2–3 周）

**目标**：从“单领域基础闭环”升级为“多基准、语义仲裁、可回放真实轨迹的工程化自我优化平台”。

- [ ] **新增 `code-repair` 代码修复基准集（`custom/benchmarks/code-repair/`）**：
  - 先落 10 题 `train` + 6 题 `hidden_val` 微型 TypeScript 缺陷样本（后续扩至 15+10）；
  - 隔离临时目录应用补丁并运行 `node --test`，以客观 `pass@1` 判定；
  - `/rsi` 页面顶栏增加领域切换下拉（`text2sql` / `code-repair`）。
- [ ] **扩充 `text2sql` 基准集**：从 `8 train + 6 hidden_val` 扩充至 `30 train + 20 hidden_val`，增加窗口函数、CTE、自连接、时区与边界空集题型。
- [ ] **语义冲突仲裁器（升级 `temporal-memory`）**：复用 `kb` 的 Embedding 能力，当新写入规则与已有有效规则余弦相似度 `> 0.82` 时，调用默认对话模型判断是“同义重复”还是“口径冲突”；确认冲突后自动执行 `expired_at` 非破坏性覆盖。
- [ ] **真实对话轨迹回流**：支持从 `dsh-home/sessions/` JSONL 读取真实对话轨迹，手动勾选失败/高冗余对话导入 `eval-engine` 做回归题并沉淀 `Reflexion` 教训。
- [ ] **Prompt / 规则 Diff 与夜间回归**：`/rsi` 版本注册表增加行级 Diff 对比弹层；支持通过定时任务每日只读运行 Hidden Val 回归集，发现指标退化时告警但不自动修改线上版本。
- **验收标准**：双领域（`text2sql` / `code-repair`）在 `/rsi` 可独立查看版本进化曲线、执行真实模型评测、触发门禁晋升与拒绝记录，并支持一键回滚。

---

### Phase 10：多用户账号体系、HTTPS 与安全加固（预计 3–4 周）

**目标**：当需要开放给团队成员或外部用户时，具备正式的账户认证、多租户隔离与公网安全标准。

- [ ] **架构演进路线**：
  - 保持 `dsh-workspace`（`3080`）作为管理员内部算力/调试台（仅绑定内网或前置 Nginx 登录）；
  - 在 `custom/relay/`（或新增 `custom/gateway/`）建设独立对外认证与业务网关，承载多用户前端（可复用 `custom/mobile/` 构建出的 H5 网页版或独立 Web 客户端）。
- [ ] **正式认证与租户隔离**：
  - 账号注册/登录（密码使用 `node:crypto` `scrypt` 加盐哈希 + Access/Refresh Token），后续可选接微信小程序 `code2Session`；
  - 所有表（`devices`、`tasks`、`memories`、`kb_collections`、`assets`、`api_keys`）统一增加 `user_id` 索引并在接口层强制校验归属；
  - **BYOK（用户自带密钥）**：密钥经服务端主密钥 **AES-256-GCM** 加密存储，接口只回传脱敏占位符，永不明文回显。
- [ ] **域名、HTTPS、WSS 与对象存储**：
  - 接入正式域名 + Nginx 反代 + Let's Encrypt 自动续期；
  - `relay` 从 HTTP 轮询升级为 **WSS 双向推送**（保留 HTTP 轮询作为断线兜底）；
  - 视频/音频/大图片交付物接入 **腾讯云 COS** 签名直传与有效期下载链接。
- [ ] **安全护栏与运维备份**：
  - 远程操作分级审批矩阵（只读检索免批、付费生成/文件修改按策略确认、Shell/删除强制确认）；
  - API 速率限制与审计日志（操作人、来源 IP、时间、动作、结果）；
  - 服务器配置每日定时备份 `custom/deploy/data/` 中的 SQLite（使用 `VACUUM INTO` 或 `.backup` 安全热备）并异地归档。
- **验收标准**：双账号并行使用互不可见数据与密钥；全站 HTTPS/WSS 通信；恢复演练验证 SQLite 备份可完整还原。

---

### Phase 11：创作流水线与桌面端发行（长期持续）

- [ ] **标准视频流水线编排**：基于 `packages/workflow` 与 `packages/jobs` 串联「选题 → 脚本 → 分镜确认 → 素材并行生成 → 配音字幕 → 混音渲染 → 交付预览」。
- [ ] **字幕精度升级**：接入 STT 逐字/逐句时间轴对齐，替换纯字数比例断句估算。
- [ ] **桌面端定制发行**：定制 `apps/desktop` 打包配置，预置 `custom/` 插件 Bundle，完成 Windows / macOS 安装包验证。

---

## 6. 核心 API 与数据存储总览

### 6.1 持久化存储路径映射

| 模块 | 开发态路径（`custom/.dsh-dev/`） | 生产容器路径（`/data/dsh-home/` 或 `/data/relay/`） | 关键表 |
| :--- | :--- | :--- | :--- |
| `kb` | `kb/kb.sqlite`、`kb/uploads/` | `dsh-home/kb/` | collections / documents / chunks / fts / bindings |
| `assets` | `assets/assets.sqlite`、`assets/files/` | `dsh-home/assets/` | assets（sha256 去重索引） |
| `studio` | `studio/studio.sqlite` | `dsh-home/studio/` | jobs（任务队列与断点 `externalTaskId`） |
| `canvas` | `canvas/canvas.sqlite` | `dsh-home/canvas/` | canvas_projects / canvas_shots |
| `rsi-loop` | `rsi/eval.sqlite`、`rsi/temporal-memory.sqlite`、`rsi/rsi.sqlite` | `dsh-home/rsi/` | eval_runs / eval_results / temporal_facts / episodic_reflections / rsi_versions / rsi_active / rsi_iterations |
| `bridge` | `bridge/identity.json` | `dsh-home/bridge/` | 设备 ID 与设备令牌 |
| `relay` | `custom/relay/data/relay.sqlite` | `relay/relay.sqlite` | relay_devices / relay_pair_codes / relay_client_tokens / relay_tasks / relay_events / relay_approvals |

### 6.2 HTTP 路由前缀与鉴权

| 前缀 | 所属服务 | 鉴权方式 | 用途 |
| :--- | :--- | :--- | :--- |
| `/kb`、`/kb-api/*` | `kb` | `dsh` Host Auth（`required`） | 知识库管理台、文档导入、检索与向量配置 |
| `/studio`、`/studio-api/*` | `studio` | `dsh` Host Auth（`required`） | 创作中心页面、生图/生视频/配音队列与素材预览 |
| `/canvas`、`/canvas-api/*` | `canvas` | `dsh` Host Auth（`required`） | 无限画布页面、分镜/评审/配音/异步成片导出 |
| `/rsi`、`/rsi-api/*` | `rsi-loop` | `dsh` Host Auth（`required`） | 评测与进化工作台、演示/真实 LLM 进化、双时序规则与回滚 |
| `/wuli-skills`、`/wuli-models/*` | `wuli` | `dsh` Host Auth（`required`） | 自建技能 CRUD 与多模态模型配置管理 |
| `/bridge-api/*` | `bridge` | `dsh` Host Auth（`required`） | 查看在线状态与生成 6 位配对码 |
| `/health`、`/api/*` | `relay`（`3090`） | 设备端 `X-Device-Token`；客户端 `X-Client-Token` | 跨端配对、心跳、任务分发、审批与产物查询 |

---

## 7. 协作、CI/CD 与质量门禁

### 7.1 标准开发与发版流

```text
develop ──(checkout -b feat/xxx)──► 本地开发与单测 ──► git push -u origin feat/xxx
                                                              │
                                                     PR + Review + CI 绿灯
                                                              │
                                                              ▼
腾讯云 ◄──(GitHub Actions CD)── git tag wuli-v* ◄── 合并至 origin/develop
```

1. **分支铁律**：基于最新 `develop` 切 `feat/*` / `fix/*` / `chore/*`；合并后删除临时分支。
2. **本地提交流程**：只暂存当前任务相关文件，确保 `lefthook`（`pre-commit` lint/空白符、`pre-push` 双端 typecheck）正常通过，不习惯性使用 `--no-verify`。
3. **发版铁律**：**先 `git pull origin develop` 确认包含目标 PR 合并提交**，再打递增 `wuli-v*` 标签并推送；绝不挪动已成功发布的旧标签。
4. **回滚铁律**：线上异常时优先在 GitHub Actions 选中上一个全绿的 `wuli-v*` 标签重新运行 `deploy` 止血，再排查根因。
5. **跨平台约定**：凡涉及模块入口判定、路径与换行符，统一使用 `pathToFileURL` / 独立 `main.ts` / LF 换行；数据库列表排序一律加二级键（如 `rowid DESC`）避免同毫秒 CI 抖动。

### 7.2 单测与验收 Checklist

每次 PR 合并前确认：

- [ ] 新增或修改 `custom/` 功能时，补充对应单元测试并加入 `.github/workflows/wuli-ci-deploy.yml` 的测试清单。
- [ ] 新增 `custom/plugins/<pkg>/` 插件时，确认 4 处对齐：
  1. `package.json` 的 `name` 与 `src/client.js` 的 `id`/`name`、`src/index.ts` 的 `export const name` 完全一致；
  2. `sidebar.panellist` 的 `order` 不与已有面板重复；
  3. `custom/cordis.patch.yml` 已挂载；
  4. `custom/deploy/docker-compose.yml` 已补 `:ro` 挂载卷，`entrypoint.sh` 已补持久化目录，`wuli-ci-deploy.yml` / `deploy.ps1` 白名单已包含所需目录。
- [ ] 改了 `custom/relay/` 接口时，保持对已发布小程序版本的**向后兼容**。
- [ ] SQLite 表结构变更均采用**幂等迁移**（`CREATE TABLE IF NOT EXISTS` / 缺列 `ALTER TABLE`），不要求人工登服务器改库。

---

## 8. 建议近期 4 周执行节奏

| 周期 | 目标 | 关键交付物 |
| :--- | :--- | :--- |
| **第 1 周（Sprint 1）** | Phase 7：线上一致性与技术债清零 | 验收 `wuli-v0.1.9`、修复 `TD-02`/`TD-03`/`TD-05`/`TD-06`、迁移 `ui-action-center` 与 `ui-command-palette` 到 `custom/plugins/`、`temporal-memory` 注册 4 个工具 |
| **第 2 周（Sprint 2）** | Phase 8：工作台总览与跨端联动 | 「今日概览」摘要、小程序 ↔ Web 双时序记忆同步、`bridge` 实时进度与审批拦截 |
| **第 3 周（Sprint 3）** | Phase 9：评测与 RSI 生产化 | `code-repair` 基准集、`/rsi` 双领域切换、`text2sql` 扩题、语义冲突仲裁器 |
| **第 4 周（Sprint 4）** | Phase 10 启动：安全与多用户底座 | 正式域名 + HTTPS/WSS 方案落地、SQLite 热备脚本、`relay` 多用户账号体系原型与租户隔离设计 |

---

## 9. 变更记录

| 日期 | 变更内容 |
| :--- | :--- |
| 2026-12-26 | 基于仓库真实代码状态（`wuli-v0.1.9`）新建个人工作台总纲开发文档，整合现有 10 个自研插件、`relay`、`mobile`、`benchmarks`、CI/CD 规范、7 项已知技术债及 Phase 7–11 详细路线图 |
| 2026-12-27 | 在分支 `feat/phase7-to-10-workbench` 完成 Phase 7–10 全部核心代码交付：`rsi-loop` 流式 `text-delta` 去重与双领域 `/rsi` 切换、`kb/package-lock.json` 放行与 CI `npm ci`、`temporal-memory` Cordis 4 工具插件与双向冲突仲裁、`custom/plugins/workbench`（行动中心 + `Ctrl+K` 命令面板 + 今日概览）、`relay` 跨端记忆同步 + 多用户 `scrypt` 账号 + BYOK `AES-256-GCM`、`bridge` 双向记忆同步与审批拦截、`code-repair` 基准集、`text2sql` 扩题至 12+8、`eval-engine` Session JSONL 回流与 `backup.sh` 热备脚本（108/108 测试验证） |
| 2026-12-27 | 完成 Phase 8–10 深度补完：`text2sql` 扩充至 **30+20（50 题）**、`code-repair` 扩充至 **15+10（25 题）** 并全部通过客观执行校验；`real-runner.ts` 接入 `code-repair` 真实 LLM 闭环；`/rsi` 增加版本 Diff 对比弹层与 Session JSONL 回流入口；`bridge` 增加流式阶段进度上报；`relay` 补充 `relay_user_devices`、`relay_audit_logs`、滑动窗口限流与 `/api/tasks/stream` SSE 实时推送（修复同步完成任务触发 TDZ `ERR_HTTP_HEADERS_SENT` 缺陷）；小程序 `kb.vue` 接入云端长期记忆同步 UI、`bind.vue` 接入云端账号与 BYOK 脱敏管理并完成 `build:mp-weixin` 编译验证；`nginx.conf.example` 补齐 `/relay/` HTTPS/SSE/WSS 反代模板 |
