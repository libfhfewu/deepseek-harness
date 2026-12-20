/** 命令面板条目聚合与模糊搜索逻辑（纯函数，无 React/DOM 依赖）。 */
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** 命令面板计算所需的最小会话状态字段。 */
export interface PaletteStatusInput {
  readonly running: boolean | undefined
  readonly pendingInteraction?: { readonly kind: string } | undefined
  readonly completionUnread: boolean
  readonly completionFailed: boolean
}

/** 命令面板分组类别。 */
export type PaletteGroup = 'actions' | 'panels' | 'workspaces' | 'sessions'

/** 已注册的全局侧栏面板摘要。 */
export interface PalettePanelEntry {
  readonly id: MainPanelId
  readonly label: string
}

/** 单条会话状态标签语义。 */
export type PaletteSessionTone = 'attention' | 'running' | 'failed' | 'unread'

/** 命令面板可执行条目。 */
export interface PaletteItem {
  readonly id: string
  readonly group: PaletteGroup
  readonly title: string
  readonly detail?: string
  readonly keywords?: readonly string[]
  readonly status?: PaletteSessionTone
  readonly target:
    | { readonly kind: 'new-session' }
    | { readonly kind: 'toggle-sidebar' }
    | { readonly kind: 'panel'; readonly panelId: MainPanelId }
    | { readonly kind: 'workspace'; readonly workspaceId: WorkspaceId }
    | { readonly kind: 'session'; readonly sessionId: SessionId }
}

/** 构造命令面板列表所需的可本地化标签。 */
export interface PaletteLabels {
  readonly newSession: string
  readonly newSessionHint: string
  readonly toggleSidebar: string
  readonly toggleSidebarHint: string
  readonly workspaceStartHint: string
  readonly ungrouped: string
}

/**
 * 推导会话在命令面板中展示的状态标签语义。
 * @param running - 是否运行中。
 * @param hasPending - 是否等待人工交互。
 * @param completionUnread - 是否未读。
 * @param completionFailed - 是否异常未读。
 * @returns 最高优先级的状态语义；普通空闲会话返回 undefined。
 */
function sessionToneOf(
  running: boolean,
  hasPending: boolean,
  completionUnread: boolean,
  completionFailed: boolean,
): PaletteSessionTone | undefined {
  if (hasPending) return 'attention'
  if (running) return 'running'
  if (completionUnread && completionFailed) return 'failed'
  if (completionUnread) return 'unread'
  return undefined
}

/**
 * 聚合快捷操作、全局面板、工作区与未归档会话为统一命令面板条目列表。
 * @param panels - 动态读取的 `sidebar.panellist` 注册项。
 * @param sessions - 当前会话列表快照。
 * @param workspaces - 当前工作区快照。
 * @param statuses - 统一会话状态表。
 * @param labels - 当前语言标签。
 * @param maxSessions - 空搜索时最多展示的最近会话数量（默认 20）。
 * @returns 按 actions → panels → workspaces → sessions 排列的完整条目。
 */
export function buildPaletteItems(
  panels: readonly PalettePanelEntry[],
  sessions: SessionListState,
  workspaces: WorkspaceSnapshot,
  statuses: ReadonlyMap<SessionId, PaletteStatusInput>,
  labels: PaletteLabels,
  maxSessions = 20,
): readonly PaletteItem[] {
  const items: PaletteItem[] = [
    {
      id: 'action:new-session',
      group: 'actions',
      title: labels.newSession,
      detail: labels.newSessionHint,
      keywords: ['new', 'session', 'chat', 'create'],
      target: { kind: 'new-session' },
    },
    {
      id: 'action:toggle-sidebar',
      group: 'actions',
      title: labels.toggleSidebar,
      detail: labels.toggleSidebarHint,
      keywords: ['sidebar', 'toggle', 'nav'],
      target: { kind: 'toggle-sidebar' },
    },
  ]

  for (const panel of panels) {
    items.push({
      id: `panel:${panel.id}`,
      group: 'panels',
      title: panel.label,
      keywords: [panel.id],
      target: { kind: 'panel', panelId: panel.id },
    })
  }

  const workspaceTitleBySession = new Map<SessionId, string>()
  for (const ws of workspaces.items) {
    items.push({
      id: `workspace:${ws.workspaceId}`,
      group: 'workspaces',
      title: ws.title,
      detail: labels.workspaceStartHint,
      keywords: [ws.path],
      target: { kind: 'workspace', workspaceId: ws.workspaceId },
    })
    for (const sessionId of ws.sessionIds) {
      if (!workspaceTitleBySession.has(sessionId)) {
        workspaceTitleBySession.set(sessionId, ws.title)
      }
    }
  }

  const archived = new Set(workspaces.archivedSessionIds)
  let sessionCount = 0
  for (const sessionId of sessions.ids) {
    if (archived.has(sessionId)) continue
    const summary = sessions.byId[sessionId]
    if (summary === undefined) continue
    if (sessionCount >= maxSessions) break
    const status = statuses.get(sessionId)
    const isRunning = status?.running ?? summary.running
    const tone = sessionToneOf(
      isRunning,
      status?.pendingInteraction !== undefined,
      status?.completionUnread ?? false,
      status?.completionFailed ?? false,
    )
    items.push({
      id: `session:${sessionId}`,
      group: 'sessions',
      title: summary.displayTitle,
      detail: workspaceTitleBySession.get(sessionId) ?? labels.ungrouped,
      keywords: [sessionId],
      ...(tone !== undefined ? { status: tone } : {}),
      target: { kind: 'session', sessionId },
    })
    sessionCount += 1
  }

  return items
}

/**
 * 对命令面板条目执行多语言模糊搜索。
 * @param items - 全部候选条目。
 * @param query - 搜索关键字。
 * @returns 按匹配度排序的条目列表；空搜索保留原始顺序。
 */
export function filterPaletteItems(
  items: readonly PaletteItem[],
  query: string,
): readonly PaletteItem[] {
  const trimmed = query.trim()
  if (trimmed === '') return items
  const index = new TextSearchIndex(items, item => ({
    fuzzy: [item.title, ...(item.keywords ?? [])],
    substring: [item.detail],
  }))
  return index.search(trimmed)
}
