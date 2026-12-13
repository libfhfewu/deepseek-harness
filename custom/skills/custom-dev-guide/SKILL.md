---
name: custom-dev-guide
description: 协助规划与开发基于 DeepSeek Harness 底座的自研插件（知识库、MCP、视频创作、跨端联动）。
whenToUse: 当用户询问如何新建自研插件、挂载配置或推进 DEVELOPMENT_PLAN.md 中的阶段任务时使用。
---

# 自研插件开发指引

当协助开发本项目自研功能时，遵循以下约定：

1. 所有自研插件统一放在 `custom/plugins/<plugin-name>/` 下，避免修改上游 `packages/` 与 `apps/` 核心代码。
2. 新建插件后，在 `custom/cordis.patch.yml` 的 `insert` 列表中注册并配置。
3. 能力设计遵循 Capability Seam 三层解耦：Service Definition（接口）、Service Provider（实现）、Consumer（面向模型的 Tool 或前端 UI）。
4. 开发调试统一使用 `.\custom\scripts\dev.ps1`，确保隔离使用 `custom/.dsh-dev/`，不影响日常 `C:\Users\J\.dsh` 数据。
