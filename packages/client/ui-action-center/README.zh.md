---
description: "Web 客户端侧栏的跨会话行动中心面板：集中汇总待处理交互、运行中任务、异常结束与未读完成的会话，并提供实时角标与一键跳转。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-action-center

[English](README.md) | 中文

## 概述

在侧栏导航中注册 **行动中心** 入口（`sidebar.panellist`）、行尾待关注数量角标（`sidebar.panellist.trailing`），以及对应的主区域面板（`main`）。面板复用 `ctx.uiSession.sessionStatus`、`ctx.sessions`、`ctx.workspaces` 与 `ctx.uiWorkspace.openSession`，按优先级分组展示等待处理、正在运行、执行异常与未读完成的会话，支持筛选、搜索、一键跳转与标记已读（含全部标为已读）。

## 配置

无。插件不声明配置项。

## 扩展点

无。

## Model Experience

无。本包为纯浏览器端 UI 插件，不注册任何面向模型的工具、提示词或会话事件。

#### KV Cache effect

无。本包不组装也不发送模型请求。

## Known Limitations and Deferred Work

- 未读与异常状态来自 `ui-session-status`，当前仅保存在 Host 内存中，重启 Host 后会重置。
- 已归档会话不会出现在行动中心列表或角标计数中。
