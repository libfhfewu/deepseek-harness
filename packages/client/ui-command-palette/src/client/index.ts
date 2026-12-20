/**
 * 全局命令面板客户端插件：注册快捷键（桌面端 Mod+K，Web 端 Mod+Alt+K）与
 * 顶层浮层弹窗，聚合快捷操作、已注册面板、工作区与未归档会话。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { closeTopModal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { CommandPalette, type CommandPaletteInjected } from './CommandPalette.tsx'
import type { PaletteItem, PalettePanelEntry } from './items.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh, type CommandPaletteKey } from './locales.ts'
import { createCommandPaletteStore } from './store.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** 全局命令面板文案。 */
    'command-palette': CommandPaletteKey
  }
}

/** 插件依赖的浏览器端服务。 */
export const inject = [
  'shortcuts',
  'locale',
  'slots',
  'layout',
  'uiWorkspace',
]

/**
 * 读取当前侧栏面板注册项的显示名称与 ID。
 * @param ctx - 浏览器端上下文。
 * @returns 可跳转到主区域的面板列表。
 */
function readSidebarPanels(ctx: ClientContext): readonly PalettePanelEntry[] {
  const result: PalettePanelEntry[] = []
  for (const { options } of ctx.slots.entriesOfSlot('sidebar.panellist')) {
    if (options.id === undefined) continue
    const rawLabel = options.label
    const resolved = typeof rawLabel === 'function' ? rawLabel() : rawLabel
    result.push({
      id: options.id as MainPanelId,
      label: resolved ?? options.id,
    })
  }
  return result
}

/**
 * 执行选中的命令面板动作。
 * @param ctx - 浏览器端上下文。
 * @param item - 被选中的条目。
 */
function executeItem(ctx: ClientContext, item: PaletteItem): void {
  const { target } = item
  switch (target.kind) {
    case 'new-session':
      ctx.uiWorkspace.startSession()
      return
    case 'toggle-sidebar':
      ctx.layout.toggleSidebar()
      return
    case 'panel':
      ctx.layout.selectPanel(target.panelId)
      return
    case 'workspace':
      ctx.uiWorkspace.startSession(target.workspaceId)
      return
    case 'session':
      ctx.uiWorkspace.openSession(target.sessionId)
      return
  }
}

/**
 * 注册命令面板字典、全局快捷键以及 `shell.overlay` 浮层。
 * @param ctx - 插件拥有的浏览器端 Cordis 上下文。
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(
    () => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }),
    'ui-command-palette: dictionaries',
  )
  const t = ctx.locale.bind(NS)
  const handle = createCommandPaletteStore()
  const instance = handle.create()
  const store: typeof handle = { ...handle, create: () => instance }

  const injected = (): CommandPaletteInjected => ({
    readPanels: () => readSidebarPanels(ctx),
    execute: (item) => { executeItem(ctx, item) },
  })

  ctx.slots.inject('shell.overlay', () => {
    const disposeCommand = ctx.shortcuts.register({
      id: 'command-palette.open' as ShortcutCommandId,
      label: () => t('open'),
      aliases: ['command palette', 'quick open', 'search'],
      defaults: {
        'desktop:macos': { code: 'KeyK', modifiers: ['primary'] },
        'desktop:windows': { code: 'KeyK', modifiers: ['primary'] },
        'desktop:linux': { code: 'KeyK', modifiers: ['primary'] },
        'web:macos': { code: 'KeyK', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'KeyK', modifiers: ['primary', 'alt'] },
      },
      regions: ['page', 'editable', 'terminal'],
      modals: ['settings', 'shortcuts', 'command-palette'],
      resolve: ({ modal }) => {
        if (modal !== null && modal !== 'settings' && modal !== 'shortcuts' && modal !== 'command-palette') {
          return { status: 'blocked', reason: 'modal' }
        }
        return {
          status: 'handled',
          run: () => {
            if (modal === 'command-palette') closeTopModal(document)
            else instance.actions.open()
          },
        }
      },
    })
    const disposeSlot = ctx.slots.register({
      name: 'shell.overlay',
      id: 'command-palette',
      locale: NS,
      store,
      inject: injected,
    }, CommandPalette)
    return () => {
      disposeCommand()
      disposeSlot()
    }
  })
}
