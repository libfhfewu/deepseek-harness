---
description: "Global command palette overlay in the Web client (Mod+K on Desktop, Mod+Alt+K on Web) for jumping to actions, sidebar panels, workspaces, and active sessions."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-command-palette

English | [中文](README.zh.md)

## Summary

Registers a global command palette overlay (`shell.overlay`) bound to `Mod+K` on Desktop and `Mod+Alt+K` on macOS/Windows Web (leaving `Mod+K` free for the browser address bar). It aggregates quick actions (new session, toggle sidebar), every registered `sidebar.panellist` panel, workspaces, and non-archived recent sessions with live status badges from `ctx.uiSession.sessionStatus`, using `TextSearchIndex` for fuzzy filtering and arrow/Enter/Escape keyboard navigation.

## Configuration

None.

## Extension points

None. Any panel registered on `sidebar.panellist` appears automatically under the **Panels** group.

## Model Experience

None, as this package is a browser-side UI plugin that adds no tools, prompts, or Session events.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- Linux Web leaves the default shortcut unbound to preserve browser shortcuts; users can bind one in Settings.
- Empty queries show at most the 20 most recent non-archived sessions.
