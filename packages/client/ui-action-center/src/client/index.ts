/**
 * 行动中心客户端插件：在侧栏注册全局入口与待关注角标，并在主区域渲染
 * 跨会话的待处理交互、运行中任务与未读完成汇总视图。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ActionCenterBadge } from './ActionCenterBadge.tsx'
import { ActionCenterIcon } from './ActionCenterIcon.tsx'
import { ActionCenterPage, type ActionCenterInjected } from './ActionCenterPage.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh, type ActionCenterKey } from './locales.ts'

const PANEL_ID = 'action-center' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** 行动中心面板与侧栏角标文案。 */
    'action-center': ActionCenterKey
  }
}

/** 插件依赖的浏览器端服务。 */
export const inject = [
  'slots',
  'locale',
  'uiWorkspace',
  'uiSession',
  'uiSession.sessionStatus',
]

/**
 * 注册行动中心多语言字典、侧栏导航入口、行尾角标以及主区域页面。
 * @param ctx - 插件拥有的浏览器端 Cordis 上下文。
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(
    () => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }),
    'ui-action-center: dictionaries',
  )
  const t = ctx.locale.bind(NS)

  const injected = (): ActionCenterInjected => ({
    openSession: (sessionId: SessionId) => {
      ctx.uiWorkspace.openSession(sessionId)
    },
    markRead: async (sessionId: SessionId) => {
      await ctx.uiSession.sessionStatus.mark(sessionId, false)
    },
    markAllRead: async (sessionIds: readonly SessionId[]) => {
      await Promise.all(sessionIds.map(id => ctx.uiSession.sessionStatus.mark(id, false)))
    },
  })

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: injected,
  }, ActionCenterPage))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 5,
    locale: NS,
    label: () => t('panel'),
  }, ActionCenterIcon))

  ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
    name: 'sidebar.panellist.trailing',
    id: PANEL_ID,
    order: 5,
    locale: NS,
  }, ActionCenterBadge))
}
