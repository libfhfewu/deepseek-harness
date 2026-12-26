# DeepSeek Harness 二次开发计划与路线图

> 本文档用于持续规划、细化和追踪基于 DeepSeek Harness (`dsh`) 底座的功能扩展与跨端联动开发。
>
> **最新个人工作台总纲（截至 `wuli-v0.1.9`）**：见 [PERSONAL_WORKBENCH_PLAN.md](./PERSONAL_WORKBENCH_PLAN.md)（包含全部 10 个自研插件盘点、已知技术债及 Phase 7–11 路线图）。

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

### Phase 2.5：创作中心与统一素材库（第一阶段已完成 ✅）

**目标**：打通第一条多媒体生成能力，并让产物有统一归属，供后续视频/配音流程复用。

- [x] **统一素材库（`custom/plugins/assets/`）**：`ctx.assets` 服务，SQLite 元数据 + sha256 内容寻址文件存储，图片/视频/音频/文档共用；相同内容只落一份文件
- [x] **图片生成（`custom/plugins/studio/`）**：
  - [x] OpenAI 兼容 `/images/generations`（文生图）与 `/images/edits`（参考图）
  - [x] 能力描述表 `presets`：按接口主机匹配，声明比例、分辨率、张数上限、反向提示词处理方式与参考图支持，界面按声明渲染参数
  - [x] 独立任务队列：并发可配、可取消、失败保留原因、结束任务可重新生成，重启清理中断任务
  - [x] 提示词优化：复用当前对话模型改写正向/反向提示词
- [x] **创作中心界面**：侧栏入口 + `/studio` 工作台（图片 / 视频 / 作品三个标签），支持预览层、下载、删除、用作参考图与图生视频，浅/暗主题跟随主界面
- [x] **创作中心界面重做**：与画布统一为深色优先的设计语言——衬线标题与等宽编号小标、渐变品牌标、顶部素材统计与胶囊式标签切换；参数区按 `01 模型 / 02 提示词 …` 编号分段，比例改成带形状的比例 chip、数量改成 chip、视频给时长与清晰度 chip；右侧台面拆成「本次结果」与「任务队列」，卡片悬停浮出查看/下载/参考操作条，点开弹预览层（图片可一键设为参考图或首帧）；文件缺失时卡片给出「素材文件已丢失」而不是空图；补上浅色/深色双主题、入场动画与 `prefers-reduced-motion` 降级
- [x] **视频创作画布（`custom/plugins/canvas/`）**：无限画布分镜编排（平移/缩放/节点拖拽/拖拽连线/框选批量/右键菜单/快捷键）、素材插入画布、镜头多图切换与大图预览、生成进度与取消、以图生变体、自动整理布局；项目与布局持久化
- [x] **画布多模态节点**：图片/视频/音频/文本/便签/表格/主体七类节点与分组新建菜单（3D 模型、时间线、导演工具箱、导演台、图层编辑、工作流模板标注待接入）；节点内联参数（图片比例与数量、视频时长与清晰度）；节点左右 `＋` 接续并自动连线；底部提示词条支持 `@` 引用节点素材、参数摘要与一键生成；图片、mp4、mp3/wav 本地上传直接成为节点；旧库自动补齐节点类型、参数与多参考列
- [x] **画布体验打磨**：图片节点可选生成模型（创作中心里的多套图片模型，比例与数量上限跟随所选模型的尺寸表）；`@` 引用与提示词文本双向对齐（手打即引用、删词即失效）；参数改动只原地更新控件、不重建卡片，提示词输入框不再失焦；框选、自动整理与适应视图按节点实测高度计算；取消生成只给提示不再显示为失败
- [x] **画布视频生成**：画布能力读入系统设置里的视频模型配置（模型、服务商、时长与清晰度档位、是否支持首帧），视频节点可直接排队生成视频，参考节点或 `@` 引用的图片作为首帧，时长与清晰度收敛到所选模型支持的档位；「生成全部」覆盖图片与视频节点；去掉音画同步、智能分镜等无服务商支撑的假开关
- [x] **画布界面重做**：深色优先主题，节点改为「标题行 + 圆角媒体卡」，未选中只看画面、选中浮出图标操作条与参数区；顶栏、右键菜单、提示词条与缩放控件统一为紧凑深色面板
- [x] **画布视觉细节**：画布加环境光晕与暗角、卡片内嵌高光，选中操作条带浮入动效；顶栏把生成相关按钮收进同一组胶囊，图片节点的模型下拉独占一行不再截断；空画布提示改为图标加说明
- [x] **画布分镜与任务抽屉**：顶栏「分镜」打开右侧抽屉。分镜页按镜头序号排缩略卡（序号、类型、台词或提示词、时长、状态），点击定位节点，`↑`/`↓` 与拖拽调整镜头顺序（只写 seq，不动画布坐标）；任务页只列生成中与失败镜头，可定位、取消、重试；抽屉打开时选中节点自动避开右侧，滚轮在抽屉内不缩放画布，`Esc` 收起
- [x] **画布编排效率**：拖动节点吸附到其它节点的边与中线并显示参考线（`Shift` 临时关闭）；多选右键可按左中右、顶中底对齐与水平/垂直等距分布；空白处右键把整张画布导出为 Markdown 分镜表（提示词、台词、时长、参考关系、素材数与状态）
- [x] **画布成片导出**：空白处右键「导出成片（mp4）」，按序号把有素材的图片与视频镜头拼成一条 1280×720 / 30fps 的 mp4 写入素材库并弹出预览；图片镜头按节点时长生成静帧、视频按源长度，音频与文本类节点跳过；每段先统一分辨率与帧率再无损拼接，临时文件结束后清理；ffmpeg 缺失时返回带安装提示的错误，插件配置新增可选 `ffmpegPath`
- [x] **画布 AI 分镜**：顶栏「AI 分镜」用当前对话模型把一句话拆成 3/5/8 个镜头草稿（类型、可编辑提示词、时长），草稿只在面板里预览；确认后按顺序在视口中央建节点，`ref` 转成节点间参考连线，可勾选「创建后立即生成」一并排队。模型输出经 `parsePlan` 校验：空提示词丢弃、引用越界清 0、视频时长收敛到 6/10 秒；模型未配置时返回 409/503 可读错误
- [x] **画布镜头评审**：图片与视频节点工具条加「评审」，调当前对话模型给提示词与参数打分（1–10），列出优点、待调整点与改写后的提示词；「用建议改写提示词」只替换提示词。评审依据提示词、时长、参考镜头与是否已有画面；新增 `POST /canvas-api/critique` 与 `critique.ts`（分数收敛、字段清洗）
- [x] **画布看图评审**：评审时把镜头最近一张素材作为图片内容发给模型——图片直接读文件，视频用 ffmpeg 抽首帧后写入附件服务；模型不支持视觉时框架自动退回文字占位。接口返回 `withImage`，面板用「已结合画面」徽标标明本次是否看了图；素材超过附件上限或抽帧失败时静默退回纯文字评审
- [x] **画布音频节点配音**：音频节点在正文写台词后点「生成配音」，用系统设置里的「语音合成」模型（`wuli/speech`）读出音频并存入素材库；`speech.ts` 处理两类协议（MiniMax `t2a_v2` 十六进制返回、OpenAI 兼容 `/audio/speech` 二进制返回），节点音色下拉可指定模型；未配置时返回 409 并引导到「系统设置 → 模型 → 语音合成」
- [x] **成片混音**：音频节点连线指向某个镜头时，导出成片把这配音混入该镜头；没连线的音频不参与，没有配音的镜头补静音轨，所有段统一 AAC 44.1kHz 立体声后 concat，保证音画同步。实测两段（图片 3s + 视频 2s，视频段带 440Hz 配音）输出 5.02s、h264+aac、音频均值 -28.5dB
- [x] AI 配音工作台（`/studio`「配音」标签页 + `POST /studio-api/speech`，支持模型/音色/语速与在线播放下载）
- [x] 短视频自动化工作台（脚本 → 分镜 → 逐镜生图 → 视频/配音 → 字幕 BGM → FFmpeg 合成，含对话内 `canvas_*` 工具集）

---

### Phase 3：视频创作工作流（预计 2–4 周）

**目标**：跑通自动化短视频/演示视频生成与本地合成交付闭环。

- [ ] **原子能力封装（工具 / MCP）**：
  - [x] 视觉生成（生图）：创作中心已接入 OpenAI 兼容 `/images/generations` 与 `/images/edits`，含能力描述表、任务队列与素材库
  - [x] 视觉生成（图生视频 / 文生视频）：创作中心视频标签与画布视频节点均已接入 MiniMax 海螺视频（6/10 秒、768P/1080P、首帧参考）
  - [x] 音频与字幕：TTS 配音已在 `studio/src/speech.ts`、独立配音工作台与画布音频节点接入（MiniMax `t2a_v2` / OpenAI 兼容 `/audio/speech`，支持音色与语速）；成片导出支持智能断句 SRT 时间轴生成、硬字幕烧录与 `.srt` 归档（STT 逐字对齐后续按需增强）
  - [x] 本地剪辑合成：画布已支持 FFmpeg 多画幅/720P&1080P 异步导出、淡入淡出转场、保留原声与配音混音、全局 BGM 轨，并注册 `canvas_list_projects`/`canvas_create_storyboard`/`canvas_generate_project`/`canvas_render_film` 工具
- [ ] **编排与异步长任务**：
  - [ ] 基于 `packages/workflow` 编排标准视频生产流水线（脚本 → 分镜确认 → 素材并行生成 → 配音字幕 → 合成渲染）
  - [ ] 接入 `packages/jobs` 托管长耗时生成与渲染任务，支持进度汇报、失败重试与取消
- [ ] **交付与预览**：
  - [ ] 接入 `packages/deliverables` 归档成片与中间素材
  - [ ] 在客户端增加视频预览与分镜重生成交互卡片

---

### Phase 4：小程序 / App 跨端联动（预计 3–4 周）

**目标**：实现在小程序/App 下发任务，远程驱动本地桌面端/网页版执行并回传结果。

- [x] **通信协议设计**：
  - [x] 定义设备注册/心跳、能力声明（Capabilities）、任务下发、流式事件推送、远程审批、产物回传的 JSON 消息协议（`custom/relay/src/protocol.ts`）
- [ ] **云端中继网关（Relay Service，`custom/relay/`）**：
  - [x] 6 位配对码绑定设备、设备令牌鉴权与持久化队列（`node:sqlite`）
  - [x] 小程序/App 与本地 Bridge 的双向 HTTP 信令、事件时间线与审批接口（已通过端到端测试）
  - [ ] WSS 实时推送升级与对象存储（OSS/COS）大文件签名直传
- [ ] **本地 DSH Bridge 插件（`custom/plugins/bridge/`）**：
  - [x] 主动连接 Relay 注册设备、上报能力清单、定时心跳与任务拉取分发（支持 `canvas_create`/`canvas_render`/`speech`/`kb_search`），提供 `/bridge-api/status` 与 `/bridge-api/pair`
  - [ ] 对接 `ctx.agents` 创建/续跑 Session 实时流式转发、拦截 `ask_user`/Approval 与上传大文件交付物
- [x] **小程序 / App 端开发（uni-app Vue 3，`custom/mobile/`）**：
  - [x] 遥控台首页（在线状态、快捷指令、快速下发、最近任务）
  - [x] 设备绑定页（Relay 地址配置、6 位配对码绑定/解绑、能力标签）
  - [x] 任务进度与远程审批页（实时时间线、允许/拒绝审批操作）
  - [x] 产物中心页（汇总视频/音频/图片/文档链接）

---

### Phase 5：安全加固与发布分发（持续）

- [ ] 基于 `packages/api/remote-access` 为远程来源配置独立权限策略与资源隔离
- [ ] 为远程下发的任务默认绑定更严格的 `permission-presets` 与进程沙箱规则
- [ ] 增加远程操作审计日志（记录指令来源、执行时间、涉及文件与命令）
- [ ] 定制 `apps/desktop` 打包配置，内置自研插件 Bundle 并完成 Windows/macOS 安装包验证

---

### Phase 6：记忆驱动 + 轨迹评测 + 受控 RSI 自我优化平台（已规划 📋）

> 详细架构、开源项目借鉴（Graphiti / Reflexion / Inspect AI / DeepEval / DSPy GEPA / TextGrad）与分阶段验收标准见独立设计文档：[RSI_AGENT_PLATFORM_PLAN.md](./RSI_AGENT_PLATFORM_PLAN.md)。

- [ ] **Stage 1：垂直基准集与轨迹评测引擎（`custom/benchmarks/` + `custom/plugins/eval-engine/`）**
  - [ ] 构建 Text2SQL（SQLite 执行比对）与代码修复/工具调用（`node --test` `pass@1`）两套 Train / Hidden Val 基准集
  - [ ] 实现 Inspect AI 风格四元抽象与 5 维轨迹自动打分（成功率、工具准确率、死循环/冗余步数、Token 成本、延迟）
- [ ] **Stage 2：时序与情景记忆模块（`custom/plugins/temporal-memory/`）**
  - [ ] 实现 Graphiti 双时序四时间戳模型（非破坏性冲突覆盖）+ Reflexion 情景反思库 + 指数时间衰减加权检索
  - [ ] 通过 `agent/pre-step` 自动按任务域注入高置信度有效记忆
- [ ] **Stage 3：受控 RSI 自我改进闭环（`custom/plugins/rsi-loop/`）**
  - [ ] 实现版本注册表（Prompt / 工具提示 / 程序性规则快照与热回滚）
  - [ ] 实现失败归因器（TextGrad）→ 候选进化器（GEPA）→ Hidden Val 硬门禁晋升/自动回滚
- [ ] **Stage 4：原生侧边栏可视化控制台（`/rsi`）**
  - [ ] 版本进化曲线、时序记忆冲突链浏览、评测轨迹明细、Diff 对比与一键回滚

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
| 2026-12-15 | 接入 MiniMax 图片（`image-01` / `H3-Image`）与视频（V1 Hailuo / V2 `MiniMax-H3`）生成；新增高阶规划文档 `RSI_AGENT_PLATFORM_PLAN.md`（借鉴 Graphiti / Reflexion / Inspect AI / DeepEval / DSPy GEPA / TextGrad），并同步纳入 Phase 6 |
| 2026-12-15 | 完成 Phase 2.5 第一阶段：新增统一素材库插件（`ctx.assets`，SQLite 元数据 + sha256 内容寻址存储）与创作中心插件（OpenAI 兼容生图/参考图、能力描述表、独立任务队列、提示词优化、`/studio` 工作台与侧栏入口），单测与本地假服务端到端验证通过 |
| 2026-12-15 | 新增视频创作画布插件（`custom/plugins/canvas/`）：无限画布分镜编排（平移/缩放/节点拖拽/参考连线）、镜头级提示词与时长、逐镜生图并回填、项目与布局持久化；通过 HTTP 与浏览器端到端验证 |
| 2026-12-15 | 画布对齐可灵/即梦交互：拖拽连线建参考、Shift 框选批量移动与删除、右键菜单（复制/图生变体/取消参考）、素材库插入画布、多图切换与大图预览、生成进度与取消、自动整理与快捷键；新增 jsdom 页面交互测试，修复多图翻页 `mediaIndex` 未初始化导致索引为 NaN 的缺陷 |
| 2026-12-15 | 画布升级为多模态节点：七类节点与分组新建菜单（待接入项禁用）、节点内联生成参数（比例/清晰度/时长/数量/音画同步/智能分镜）、左右 `＋` 接续自动连线、底部提示词条 `@` 引用与参数摘要、图片与音视频本地上传；数据层新增 `type`/`params`/`ref_asset_ids` 列并自动迁移旧库，视频/音频生成未接入时明确禁用并说明原因；单测 9 项 + jsdom 页面测试 10 项 + 真实 HTTP 联调全部通过 |
| 2026-12-15 | 画布体验打磨与模型选择：能力表暴露创作中心全部图片模型，图片节点可逐个选模型并在生成时传 `profileId`（节点上选的模型被删除时报 409，不静默换模型）；`@` 引用改由提示词文本解析，chip 与文本双向同步；改参数原地更新控件，不再整块重建节点导致提示词失焦；框选、自动整理、适应视图改用节点实测高度；取消生成清空错误字段、服务端把取消任务按草稿处理；jsdom 页面测试从 10 项增至 16 项，取消生成的错误文案与数据层行为经真实 HTTP 联调确认 |
| 2026-12-15 | 画布编排效率：拖动吸附（边/中线，6px 阈值，参考线，`Shift` 关闭）、多选对齐与等距分布（复用批量坐标接口）、Markdown 分镜导出（Blob 下载，竖线转义与换行处理）；jsdom 页面测试增至 19 项 |
| 2026-12-15 | 修复「生成中」卡住：轮询走局部同步时不更新进度遮罩/错误/操作区，有输入框聚焦就永远停在「正在生成」，改为状态变化时按区域重建节点（保留输入焦点）；单次轮询失败不再永久停摆（连续 3 次才停并提示）；顶栏新增「刷新状态」；任务回流改用 `studio.getJob` 精确查询，任务记录不存在时直接标失败而不是永远挂起；新增回归测试 1 项 |
| 2026-12-15 | 画布节点改为「点选展开」：未选中收起参数只展示画面，点击后浮出操作条（预览、下载、变体、转视频、AI 修图、复制、删除）并展开参数；图片节点画面高度提升到 210px；变体复用节点创建与生成流程，AI 修图类能力标注待接入；拖动期间暂停轮询避免坐标被弹回；新增回归测试 2 项 |
| 2026-12-15 | 创作中心界面重做与画布视觉收尾：`/studio` 重排为「顶部统计 + 胶囊标签 + 编号参数区 + 结果/队列双台面」，新增作品预览层、卡片悬停操作条、缺失素材占位、双主题与入场动效；画布补环境光晕与暗角、分组顶栏、图片节点模型独占一行、空状态图标；浅色与深色主题、作品预览与筛选在浏览器实测通过，48 项测试保持全绿 |
| 2026-12-16 | 画布新增分镜与任务抽屉（借鉴影策 open-ai-canvas 的分镜视图与 DramaCanvas 的活动任务面板）：分镜页按 seq 列镜头卡，支持点击定位、上下箭头与拖拽重排（只写 seq，不动画布坐标）；任务页列生成中与失败镜头，可定位/取消/重试；`ShotPatch` 增加 `seq`、SQLite 更新语句同步；新增 3 项测试（store 重排、分镜抽屉交互、任务面板取消与重试），37 项全绿 |
| 2026-12-16 | 画布成片导出：新增 `POST /canvas-api/render` 与 `render.ts`，用本机 ffmpeg 把图片/视频镜头统一到 1280×720@30fps 后拼接成 mp4 写入素材库；空白处右键「导出成片（mp4）」触发并弹预览；配置新增可选 `ffmpegPath`，缺失时返回 503 与安装提示；端到端实测 1s 静帧 + 3s 视频 + 1s 静帧拼成 9s 成片（0.7s 完成），新增 1 项筛选测试，38 项全绿 |
| 2026-12-16 | 画布 AI 分镜：新增 `POST /canvas-api/plan` 与 `plan.ts`，用当前对话模型把一句话拆成镜头草稿并在面板里预览，确认后批量建节点、按 `ref` 连参考线、可立即排队生成；模型输出解析容错（围栏、空提示词、越界引用、时长收敛）；实测真实模型 3.5s 返回 4 个镜头，浏览器生成 3 条草稿无报错；新增 4 项测试，42 项全绿 |
| 2026-12-16 | 画布镜头评审：新增 `POST /canvas-api/critique` 与 `critique.ts`，节点工具条加「评审」，面板展示 1–10 分、优点、待调整与改写后的提示词，可一键替换提示词；实测真实模型 2s 返回评审，浏览器面板展示正常无报错；新增 4 项测试，46 项全绿 |
| 2026-12-16 | 画布看图评审：评审时附带镜头画面（图片读文件、视频用 ffmpeg 抽首帧），经附件服务转成模型图片内容；返回 `withImage` 并在面板显示「已结合画面」徽标；实测纯红图片与纯蓝视频帧，模型均准确描述画面（2.6s / 2.2s），无视觉能力时自动退回文字评审；46 项测试全绿 |
| 2026-12-16 | 画布音频节点配音：新增 `speech.ts`（MiniMax `t2a_v2` 与 OpenAI 兼容 `/audio/speech` 两套协议、十六进制解码）、`synthesizeSpeech()` 与音频节点的「生成配音」入口；实测未配置语音合成模型时返回 409 并给出设置路径，46 项测试全绿 |
| 2026-12-16 | 成片混音：音频节点用连线绑定镜头，导出时混入该段配音，其余镜头补静音轨，全部统一 AAC 44.1kHz 立体声；实测 3s 图片 + 2s 视频（带 440Hz 配音）输出 5.02s 成片，ffprobe 确认 h264 + aac 双流、音频均值 -28.5dB；46 项测试全绿 |
| 2026-12-18 | 项目体检修复：同步 `custom/deploy/docker-compose.yml` 补全挂载 `wuli`/`assets`/`studio`/`canvas` 插件；`Dockerfile` 补装 `tsx` 并在 `entrypoint.sh` 注入 `NODE_OPTIONS=--import tsx/esm`、补齐持久化目录及 `custom/.user-skills` 映射；清理根目录空目录 `.screenshots/`；同步 Phase 3 音频与合成进度说明 |
| 2026-12-19 | 视频创作台全面收口（P0/P1/P2 + Phase 2.5/3 闭环）：修复 `seq`/`speechModelId` 持久化、批量生成依赖顺延、音频取消与重启防卡死、视频轮询重试与 `externalTaskId` 断点续查；新增 `ratio` 透传、HTTP `Range` 206 拖拽、独立 CSS 拆分、上传前置校验、`lite=1` 轻量轮询、画布 `Ctrl+Z` 撤销重做；上线音频音色/语速、`/studio` 独立配音工作台、导出规格弹窗（720P/1080P、fade 转场、智能断句 SRT 烧录与归档、全局 BGM）、以及 4 个对话内 `canvas_*` 视频创作工具 |
| 2026-12-19 | 启动 Phase 4 跨端联动骨架：新增零依赖 `custom/relay/`（协议 + `node:sqlite` 持久化 + 配对/任务/审批/产物 HTTP 服务与端到端测试）、`custom/plugins/bridge/`（本地 DSH Bridge 插件，默认待机不干扰开发）与 `custom/mobile/`（uni-app Vue 3 工程及遥控台/绑定/任务审批/产物 4 个核心页面） |
| 2026-12-26 | 汇总截至 `wuli-v0.1.9` 的全部进展（Phase 4 隔离加固与 8 页小程序、Web 统一视觉体系、GitHub Actions CI/CD、Phase 6 `eval-engine`/`temporal-memory`/`rsi-loop` 及真实 LLM 闭环与 `/rsi` 工作台），后续路线图切换至 [PERSONAL_WORKBENCH_PLAN.md](./PERSONAL_WORKBENCH_PLAN.md) 持续维护 |
