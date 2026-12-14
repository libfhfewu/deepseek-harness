# DeepSeek Harness 二次开发计划与路线图

> 本文档用于持续规划、细化和追踪基于 DeepSeek Harness (`dsh`) 底座的功能扩展与跨端联动开发。

---

## 1. 总体目标

基于 DeepSeek Harness 的 Cordis 全插件底座，逐步建设以下核心能力：

1. **Skills 技能体系**：沉淀业务 SOP 与可复用指令集，支持本地与团队共享。
2. **MCP 生态接入**：接入通用及自研 MCP Server，扩展外部系统与工具能力。
3. **知识库（RAG）**：实现多格式文档解析、向量检索、引用溯源与可视化管理。
4. **视频创作工作流**：打通“脚本 → 分镜 → 素材生成 → 配音字幕 → 合成渲染 → 成片交付”全链路。
5. **跨端联动（小程序 / App ↔ 桌面端 / 网页版）**：支持在小程序或 App 中下发指令，通过云端中继调度用户本地桌面端/网页版执行小程序不具备的能力（如本地文件、知识库、FFmpeg 视频渲染、浏览器/桌面操控等），并实时回传进度、审批与产物。

---

## 2. 底座复用与扩展策略

| 模块 | 底座现有能力 | 扩展策略 |
|---|---|---|
| **Skills** | `packages/skill/*`（目录发现、热监听、`/name` 调用、`skill` 工具） | 直接复用；编写业务 Skill，后续按需扩展远端 Skill Provider |
| **MCP** | `packages/mcp/*`（`mcp-manager` 运行时管理、资源读取、OAuth） | 直接复用；通过 Profile 预置常用 MCP，自研服务优先封装为标准 MCP |
| **知识库** | `packages/storage/*`、`packages/document/*`、`packages/attachment/*` | **新建插件家族**：`kb`（接口）+ `kb-local`/`kb-cloud`（实现）+ `tool-kb`（工具）+ `ui-kb`（界面） |
| **视频创作** | `packages/workflow/*`、`packages/jobs/*`、`packages/deliverables/*`、`packages/experimental/text-to-speech` | **组合落地**：封装原子生图/生视频/TTS/FFmpeg 工具 + Workflow 编排 + 后台 Job 托管 + 交付物预览 |
| **跨端联动** | `ctx.agents`、`packages/host/device-hub`、`packages/api/remote-access`、`packages/experimental/im` | **新建云端中继网关 + 本地 Bridge 插件 + 小程序/App 客户端** |

### 核心架构原则

- **插件外挂，不侵入上游核心**：业务功能以独立 Cordis 插件 + 自定义 Profile / `cordis.patch.yml` 挂载，降低后续同步上游代码的维护成本。
- **遵循 Capability Seam（三层解耦）**：能力统一拆分为 Service Definition（接口）、Service Provider（实现）、Consumer（模型工具 / UI）。
- **跨端采用出站长连接中继**：桌面端主动出站连接云端 WSS 中继网关，规避内网穿透和小程序 HTTPS/WSS 域名限制。
- **远程执行默认最小权限**：来自小程序/App 的远程指令必须经过身份鉴权、设备绑定校验以及更严格的沙箱与二次确认策略。

---

## 3. 总体跨端架构

```mermaid
flowchart LR
    MP["小程序 / App"] <-->|"HTTPS / WSS"| Relay["云端中继网关 (Relay)"]
    Relay <-->|"出站 WSS 长连接"| Bridge["本地 DSH Bridge 插件"]
    Bridge -->|"ctx.agents / session/event"| Core["DSH Host 核心 (Desktop / Web)"]
    Core --> KB["知识库插件 (RAG)"]
    Core --> Video["视频创作工作流 & Jobs"]
    Core --> MCP["MCP Manager & Skills"]
    Core --> Local["本地能力 (FS / Shell / FFmpeg / CUA)"]
    Core -->|"大文件产物上传"| OSS["对象存储 (OSS/COS)"]
    OSS -->|"签名下载/预览链接"| MP
```

---

## 4. 分阶段开发路线图

### Phase 0：工程基线与开发规范（已完成 ✅）

**目标**：建立独立开发环境与插件开发闭环，确保后续功能模块化落地。

- [x] 配置隔离的开发环境变量（独立 `DSH_HOME` 与 `DSH_DESKTOP_USER_DATA_DIR`，见 `custom/scripts/dev.ps1`）
- [x] 建立自定义开发 Profile 覆写配置（`custom/cordis.patch.yml`，对上游源码零侵入）
- [x] 跑通最小示例插件与 Skill（`custom/plugins/hello-starter/src/index.ts` 与 `custom/skills/custom-dev-guide/SKILL.md`，已通过 Web 模式真机加载验证）
- [x] 确定自研插件目录规划与约定（统一收口在 `custom/` 目录，见 `custom/README.md`）

---

### Phase 1：Skills 与 MCP 生态落地（预计 1–2 周）

**目标**：快速复用底座能力，跑通第一批高频业务场景。

- [x] 整理首批需要接入的外部 MCP Server 清单并配置到 `custom/cordis.patch.yml`（已完成本地安装与接入：`memory`、`context7`、`playwright`）
- [x] 验证 MCP 工具调用与启动连接（已通过 `.\custom\scripts\dev.ps1 web` 零报错启动验证）
- [x] 建立业务 Skills 目录（通过 `custom-skills` 自动挂载与热监听），已完成首批核心 Skill：
  - [x] `memory-workflow`：个人记忆与知识问答规范 Skill
  - [x] `video-script-storyboard`：视频脚本文案与分镜拆解 Skill
  - [x] `web-research-brief`：网页深度调研与资料整理 Skill
  - [x] `custom-dev-guide`：自研插件开发指引 Skill
- [ ] （可选）评估并设计云端/团队共享 Skill Provider（`skill-remote`）

---

### Phase 2：知识库（RAG）插件开发（M1 核心引擎已完成 ✅，M2 前端面板待开发）

**目标**：实现可控、可溯源的本地/云端 Agentic RAG 知识库检索能力。

- [x] **接口与类型层（`custom/plugins/kb/src/types.ts`）**：定义知识库集合、文档目录树（TOC）、父子切片、混合检索结果数据结构
- [x] **解析与索引层（`custom/plugins/kb/src/`）**：
  - [x] 可插拔文档解析（`parser.ts`）：支持 Markdown、TXT、代码、JSON、PDF（`unpdf`）、Word（`mammoth`），预留 MinerU/Docling 扩展口
  - [x] 章节树提取 + 上下文路径注入 + 父子切片（`chunker.ts`）
  - [x] 单文件 SQLite 存储与中文 bigram FTS5 倒排索引 + 向量 BLOB 存储（`store-sqlite.ts`，基于 Node 26 内置 `node:sqlite`，支持 `sha256` 增量更新）
  - [x] OpenAI 兼容 Embedding 与 Reranker 客户端（`embedder.ts`）+ RRF 混合检索引擎（`search.ts`）
- [x] **模型工具与 Skill 层（`custom/plugins/kb/src/index.ts`、`custom/skills/kb-rag/SKILL.md`）**：
  - [x] 注册 6 个 Agentic RAG 工具：`kb_list`、`kb_ingest`、`kb_tree`、`kb_search`、`kb_read_section`、`kb_delete`
  - [x] 检索结果自动回溯父块并返回文档路径、章节路径与 `docId`/`seq` 锚点
  - [x] 自动化全链路测试（`node --test custom/plugins/kb/tests/kb.test.ts`）与 Web 模式真机加载验证通过
- [x] **可视化管理台（`/kb`，`custom/plugins/kb/src/web-api.ts`、`web-ui.ts`）**：
  - [x] 知识库集合新建/删除与检索模式展示
  - [x] 拖拽/点击上传本地多文件自动解析入库 + 本机目录路径批量增量导入
  - [x] 文档列表、层级目录树（TOC）展开与章节原文精读、单文档删除
  - [x] 在线混合检索调试台（实时查看得分、召回通道与父块全文）
- [x] **深度聊天界面集成（已完成 ✅）**：
  - [x] 主界面左侧导航栏原生「知识库」入口 + 浅/暗主题自适应 + 界面内直接配置 Embedding/Rerank 与一键全库向量化
  - [x] 聊天输入框工具栏「知识库」选择按钮（`conversation.input.left`）+ 选中后发消息自动优先检索注入上下文（`agent/pre-step`）

---

### Phase 3：视频创作工作流（预计 2–4 周）

**目标**：跑通自动化短视频/演示视频生成与本地合成交付闭环。

- [ ] **原子能力封装（工具 / MCP）**：
  - [ ] 视觉生成：接入生图模型与图生视频/文生视频模型 API
  - [ ] 音频与字幕：接入 TTS 配音（可参考 `packages/experimental/text-to-speech`）与字幕时间戳生成（STT 对齐）
  - [ ] 本地剪辑合成：封装 FFmpeg（或 Remotion）合成工具（拼接、转场、字幕烧录、BGM 混音）
- [ ] **编排与异步长任务**：
  - [ ] 基于 `packages/workflow` 编排标准视频生产流水线（脚本 → 分镜确认 → 素材并行生成 → 配音字幕 → 合成渲染）
  - [ ] 接入 `packages/jobs` 托管长耗时生成与渲染任务，支持进度汇报、失败重试与取消
- [ ] **交付与预览**：
  - [ ] 接入 `packages/deliverables` 归档成片与中间素材
  - [ ] 在客户端增加视频预览与分镜重生成交互卡片

---

### Phase 4：小程序 / App 跨端联动（预计 3–4 周）

**目标**：实现在小程序/App 下发任务，远程驱动本地桌面端/网页版执行并回传结果。

- [ ] **通信协议设计**：
  - [ ] 定义设备注册/心跳、能力声明（Capabilities）、任务下发、流式事件推送、远程审批、产物回传的 JSON 消息协议
- [ ] **云端中继网关（Relay Service）**：
  - [ ] 账号体系与扫码配对绑定（桌面端生成配对码，小程序扫码绑定）
  - [ ] 设备在线状态维护与离线任务队列
  - [ ] 小程序/App（HTTPS/WSS）与桌面端（出站 WSS）的双向消息路由
  - [ ] 对象存储（OSS/COS）集成：签名直传与临时下载/预览链接分发
- [ ] **本地 DSH Bridge 插件**：
  - [ ] 启动后自动建立并维持与云端中继的 WSS 长连接（断线重连 + 心跳）
  - [ ] 将远程设备注册到 `ctx.deviceHub`，上报本机可用能力清单
  - [ ] 收到远程命令后调用 `ctx.agents` 创建/续跑 Session，实时转发 `session/event` 与 `jobs` 进度
  - [ ] 拦截人工审批（Approval）与提问（`ask_user`），推送至小程序/App 等待确认后回填结果
  - [ ] 将生成的视频/文档等交付物上传对象存储并回传链接
- [ ] **小程序 / App 端开发**：
  - [ ] 扫码绑定设备、设备列表与在线状态展示
  - [ ] 快捷指令面板（如“查本地知识库”、“一键生成视频”、“执行本地任务”）与对话窗口
  - [ ] 任务实时进度展示、远程审批弹窗、视频/文档预览与保存

---

### Phase 5：安全加固与发布分发（持续）

- [ ] 基于 `packages/api/remote-access` 为远程来源配置独立权限策略与资源隔离
- [ ] 为远程下发的任务默认绑定更严格的 `permission-presets` 与进程沙箱规则
- [ ] 增加远程操作审计日志（记录指令来源、执行时间、涉及文件与命令）
- [ ] 定制 `apps/desktop` 打包配置，内置自研插件 Bundle 并完成 Windows/macOS 安装包验证

---

## 5. 待细化专题清单

后续可在本文档或独立子文档中逐步展开以下详细设计：

- [ ] 知识库切片与向量存储技术选型（SQLite-vec vs LanceDB vs Qdrant）
- [ ] 视频创作外部模型选型与成本估算（生图 / 生视频 / TTS）
- [ ] 小程序 ↔ 云端中继 ↔ 本地 Bridge 的完整信令协议与鉴权设计
- [ ] 远程执行高危操作（Shell / 文件删除 / 浏览器操作）的审批策略矩阵

---

## 6. 变更记录

| 日期 | 变更内容 |
|---|---|
| 2026-12-13 | 初始化开发路线图文档，明确 5 个阶段的里程碑与架构策略 |
| 2026-12-13 | 完成 Phase 0 工程基线：建立 `custom/` 独立目录、隔离启动脚本 `dev.ps1`、统一 `cordis.patch.yml`、样板插件 `hello-starter` 与示例 Skill，并通过真机加载验证 |
| 2026-12-14 | 推进 Phase 1：在 `custom/mcp-servers/` 本地安装并接入 `memory`、`context7`、`playwright` 三个 MCP Server，通过 Web 模式零报错启动验证 |
| 2026-12-14 | 完成 Phase 1 首批业务 Skills：新增 `memory-workflow`、`video-script-storyboard`、`web-research-brief`（连同 `custom-dev-guide` 共 4 个，已由 `custom-skills` 热监听挂载） |
| 2026-12-14 | 完成 Phase 2 M1 Agentic RAG 知识库插件：`custom/plugins/kb/`（单文件 `node:sqlite` + 中文 FTS5 + 可选 Embedding/Rerank + 父子切片 + 目录树导航 + 6 个工具 + `kb-rag` Skill），单测与 Web 真机加载均通过 |
| 2026-12-14 | 完成知识库可视化管理台（`/kb` 与 `/kb-api/*`）：支持建库删库、拖拽上传文件解析、目录批量导入、目录树章节阅读与在线检索调试，并通过端到端 HTTP 验证 |
| 2026-12-14 | 完成 Phase 2 全功能闭环：原生侧边栏集成、浅/暗主题自适应、`.docx` 表格转 Markdown、中文问句停用词过滤、界面内配置 Embedding/Rerank 与一键全库向量化、以及聊天输入框「知识库」按钮与 `agent/pre-step` 自动优先检索注入 |
| 2026-12-14 | 完成腾讯云 CentOS 7.6（3 核 4G）Docker 部署套件（`custom/deploy/`）：基于 `node:26-bookworm-slim` + 官方 `@deepseek-ai/dsh` 绕开 glibc 2.17 与 4G 构建内存限制，含 `Dockerfile`、`docker-compose.yml`、`entrypoint.sh`、`nginx.conf.example` 与上线指南 |
