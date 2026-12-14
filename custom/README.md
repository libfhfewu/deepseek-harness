# 自研插件与独立开发环境（Phase 0 基线）

本目录用于存放所有二次开发代码、配置与独立运行数据，**对上游 `packages/` 与 `apps/` 源码保持零侵入**。

## WuLi Agent 创作台

自定义配置停用官方品牌插件，由 `plugins/wuli/client.js` 直接提供侧栏标识、标签页图标和新会话首页。选择工作区后，场景按钮在当前草稿开头插入对应的 Skill 命令。切换场景保留正文，按发送后才执行。使用 `web` 启动即可，无需单独打包品牌插件。

### 本地模拟账号

在左下角注册测试账号后，点击头像可修改昵称、打开模型设置或退出。账号、昵称、密码盐值、密码派生值和当前账号标识保存在当前浏览器的同源本地存储中，不上传服务器。请使用测试密码。清除该站点数据会删除模拟账号，换浏览器、主机名或端口也不会同步。

模拟登录不限制工作台访问，不隔离文件、会话或知识库，也不登录或退出模型服务。请勿将它用作远程访问认证。

## 技能中心

在侧栏打开「技能中心」，按分类、名称、描述或斜杠命令查找当前会话的技能。点击图钉将技能加入「我的常用」，固定列表保存在当前浏览器的同源存储，模拟账号之间共享。固定不会改变模型的调用权限。

打开技能后可填写任务或使用示例。「带入对话」把命令和任务插入当前草稿开头，不自动发送。新增技能后可刷新目录。

「新建技能」将名称、用途和执行指令写入 `custom/.user-skills/my-<命令>/SKILL.md`。命令使用小写字母、数字和连字符，保存后不可改名。技能仅供手动调用，可从「我创建的」编辑。该目录由本机模拟账号共享，不随开发环境重置或 Git 提交，请自行备份。技能指令会在调用时提供给模型，不要填写密钥。

## 模型管理

在「系统设置 → 模型」管理对话提供商，在会话输入框选择对话模型。向量检索、结果重排、图片生成、视频生成和语音合成各自支持多套配置。首个模型自动选中，添加或测试备用项不改变当前选择。点击「切换使用」保存选择，只有备用项可删除。编辑同一配置时地址不变且密钥留空表示保留，新增配置不继承其他密钥。配置由本机用户共享，退出模拟账号不会移除密钥。

向量和重排配置与知识库共用本机 SQLite，保存后立即生效，重启优先使用已保存的值（包括空值）。连接测试会向选定服务发送示例文本，可能计费。更换向量模型后请重建索引。

图片、视频、语音设置保存在本机凭据服务。测试只请求 API 地址下的 `GET /models` 并匹配 `data[].id`，不能验证生成权限。三类生成工作流尚未接入。

## 知识库

首次运行或更新依赖时，在仓库根目录执行 `npm install --prefix custom/plugins/kb`。从已认证的工作台进入「知识库」，新建库后导入文档或本机目录。支持 Markdown、纯文本、CSV、含文本的 PDF、DOCX 和 XLSX（可见工作表的单元格文本，不计算公式）。库图标保存在当前浏览器。未配置向量服务时可用本地关键词检索。

「开始问答」将选中的库绑定到当前会话，不会发送草稿。聊天输入栏可多选、选全部或关闭优先检索。此范围只约束自动检索，不是访问权限。检索测试和回答中的原文链接按文档版本定位，删除或重建后需重新检索。原文指解析后的段落，不是源文件的版式预览。

导入文档会在本机保存数据。启用外部向量或重排服务会向所选服务发送查询或文档内容；问答会将检索片段发给对话模型。只在受信任的本地环境使用。测试命令：`node --import tsx/esm --test custom/plugins/kb/tests/kb.test.ts`。

## 目录结构

```text
custom/
├── .gitignore                  # 忽略本地隔离运行数据与 mcp-servers/node_modules
├── cordis.patch.yml            # 统一插件、Skills 与 MCP 挂载配置
├── mcp-servers/                # 本地独立管理的 MCP Server 依赖（memory / context7 / playwright）
│   └── package.json
├── skills/                     # 自研业务 Skills（自动被 skill-filesystem 热监听）
│   └── custom-dev-guide/
│       └── SKILL.md
├── plugins/                    # 自研 Cordis 插件目录
│   ├── hello-starter/          # 最小样板插件（Service + Config + defineTool + effect）
│   │   └── src/index.ts
│   └── kb/                     # Agentic RAG 知识库插件（node:sqlite + FTS5 + 向量混合检索 + 6 个工具）
│       ├── src/
│       └── tests/kb.test.ts
└── scripts/
    └── dev.ps1                 # Windows 隔离开发一键启动脚本
```

## 常用命令

```powershell
# 1. 验证配置合并与插件挂载（不启动服务）
.\custom\scripts\dev.ps1 dump

# 2. 开发模式启动 Web UI（自动构建 + 监听前端改动）
.\custom\scripts\dev.ps1 dev-web

# 3. 使用已构建产物直接启动 Web UI（支持透传参数）
.\custom\scripts\dev.ps1 web --no-open --port 3081

# 4. 启动 Desktop 桌面端
.\custom\scripts\dev.ps1 desktop
.\custom\scripts\dev.ps1 start-desktop

# 5. 清空隔离开发数据（不会影响日常 C:\Users\<user>\.dsh）
.\custom\scripts\dev.ps1 reset
```

## 新增自研插件步骤

1. 复制 `custom/plugins/hello-starter/` 为 `custom/plugins/<你的插件名>/`。
2. 在 `custom/cordis.patch.yml` 的 `- insert:` 下添加一条挂载配置。
3. 运行 `.\custom\scripts\dev.ps1 dump` 检查配置无误后，启动 `web` 或 `desktop` 调试。
