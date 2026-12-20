---
description: "Cross-session action center panel in the Web client sidebar: aggregates pending interactions, running tasks, failed runs, and unread completions with a live badge count and one-click session jump."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-action-center

English | [中文](README.zh.md)

## Summary

Adds an **Action center** entry to the sidebar navigation (`sidebar.panellist`), a live trailing badge (`sidebar.panellist.trailing`) counting sessions that need attention (pending interactions, failed runs, and unread completions), and a `main` panel that groups those sessions by priority with filtering, search, one-click navigation, and mark-as-read actions. It is a browser-only plugin that reuses `ctx.uiSession.sessionStatus`, `ctx.sessions`, `ctx.workspaces`, and `ctx.uiWorkspace.openSession`.

## Configuration

None. The plugin registers its dictionary, sidebar entry, trailing badge, and main panel without configuration fields.

## Extension points

None.

## Model Experience

None, as this package is a browser-side UI plugin that adds no tools, prompts, or Session events.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- Read/unread state comes from `ui-session-status`, which keeps records in Host memory and resets on Host restart.
- Archived sessions are excluded from the list and the badge count.
