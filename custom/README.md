# 自研插件与独立开发环境（Phase 0 基线）

本目录用于存放所有二次开发代码、配置与独立运行数据，**对上游 `packages/` 与 `apps/` 源码保持零侵入**。

## WuLi Agent 创作台

自定义配置停用官方品牌插件，由 `plugins/wuli/client.js` 直接提供侧栏标识、标签页图标和新会话首页。选择工作区后，场景按钮在当前草稿开头插入对应的 Skill 命令。切换场景保留正文，按发送后才执行。使用 `web` 启动即可，无需单独打包品牌插件。

### 本地模拟账号

在左下角注册测试账号后，点击头像可修改昵称、打开模型设置或退出。账号、昵称、密码盐值、密码派生值和当前账号标识保存在当前浏览器的同源本地存储中，不上传服务器。请使用测试密码。清除该站点数据会删除模拟账号，换浏览器、主机名或端口也不会同步。

模拟登录不限制工作台访问，不隔离文件、会话或知识库，也不登录或退出模型服务。请勿将它用作远程访问认证。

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
