---
description: "Web 客户端全局命令面板浮层（桌面端 Mod+K，Web 端 Mod+Alt+K），支持快速搜索与跳转操作、侧栏面板、工作区与未归档会话。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-command-palette

[English](README.md) | 中文

## 概述

通过 `shell.overlay` 注册全局命令面板浮层，桌面端默认快捷键为 `Mod+K`，macOS/Windows Web 端为 `Mod+Alt+K`（避免与浏览器地址栏搜索冲突）。面板动态汇总快捷操作（新建会话、切换左侧栏）、所有已注册的 `sidebar.panellist` 页面、工作区以及最近未归档会话（附带 `ctx.uiSession.sessionStatus` 状态标签），使用 `TextSearchIndex` 进行模糊搜索，并支持 `↑`/`↓`、`Enter`、`Esc` 全键盘操作。

## 配置

无。

## 扩展点

无。任意注册到 `sidebar.panellist` 的插件面板都会自动出现在 **页面与面板** 分组中。

## Model Experience

无。本包为纯浏览器端 UI 插件，不注册任何面向模型的工具、提示词或会话事件。

#### KV Cache effect

无。本包不组装也不发送模型请求。

## Known Limitations and Deferred Work

- Linux Web 端默认不绑定快捷键，避免与浏览器冲突；用户可在设置中自行绑定。
- 空搜索词下默认最多展示最近 20 条未归档会话。
