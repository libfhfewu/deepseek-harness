/**
 * 行动中心纯数据聚合模块：将 Session 列表、Workspace 归属与 SessionStatus 快照
 * 合并为按优先级分组的行动项与统计指标。
 */
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'

/** 行动中心计算所需的最小会话状态字段。 */
export interface ActionStatusInput {
  readonly running: boolean | undefined
  readonly pendingInteraction?: { readonly kind: string } | undefined
  readonly completionUnread: boolean
  readonly completionFailed: boolean
}

/** 行动项分组类别，优先级从高到低依次为 attention、running、failed、unread。 */
export type ActionItemGroup = 'attention' | 'running' | 'failed' | 'unread'

/** 行动中心视图筛选标签。 */
export type ActionFilter = 'all' | 'attention' | 'running' | 'unread'

/** 单个可展示、可跳转的行动中心条目。 */
export interface ActionItem {
  /** 对应会话的唯一标识。 */
  readonly sessionId: SessionId
  /** 人类可读的会话标题。 */
  readonly title: string
  /** 所属工作区名称；未归属任何工作区时为 undefined。 */
  readonly workspaceTitle: string | undefined
  /** 当前所处最高优先级分组。 */
  readonly group: ActionItemGroup
  /** 待处理交互的领域类型（仅当存在 pendingInteraction 时有值）。 */
  readonly interactionKind: string | undefined
  /** 是否正在运行。 */
  readonly running: boolean
  /** 是否处于未读状态（可提供标为已读操作）。 */
  readonly completionUnread: boolean
  /** 最新未读轮次是否异常结束。 */
  readonly completionFailed: boolean
  /** 在 Host 会话列表中的原始顺序索引，用于稳定排序。 */
  readonly order: number
}

/** 行动中心汇总统计数字。 */
export interface ActionCounts {
  readonly attention: number
  readonly running: number
  readonly failed: number
  readonly unread: number
  /** 侧栏角标展示的待关注总数（待处理 + 异常 + 未读）。 */
  readonly badge: number
}

/** 聚合后的完整行动中心视图模型。 */
export interface ActionCenterModel {
  readonly items: readonly ActionItem[]
  readonly counts: ActionCounts
}

/**
 * 构建 sessionId 到所属工作区显示标题的映射表。
 * @param workspaces - 当前工作区快照。
 * @returns sessionId 与工作区标题的只读映射。
 */
function buildWorkspaceTitleMap(workspaces: WorkspaceSnapshot): ReadonlyMap<SessionId, string> {
  const map = new Map<SessionId, string>()
  for (const workspace of workspaces.items) {
    const label = workspace.title
    for (const sessionId of workspace.sessionIds) {
      if (!map.has(sessionId)) map.set(sessionId, label)
    }
  }
  return map
}

/**
 * 将单个会话的状态归入最高优先级分组。
 * @param running - 是否运行中。
 * @param hasPending - 是否有待处理交互。
 * @param completionUnread - 是否未读。
 * @param completionFailed - 是否异常未读。
 * @returns 对应分组；无须关注时返回 undefined。
 */
function classifyGroup(
  running: boolean,
  hasPending: boolean,
  completionUnread: boolean,
  completionFailed: boolean,
): ActionItemGroup | undefined {
  if (hasPending) return 'attention'
  if (running) return 'running'
  if (completionUnread && completionFailed) return 'failed'
  if (completionUnread) return 'unread'
  return undefined
}

/**
 * 从会话列表、工作区快照和状态表聚合行动中心条目与统计计数。
 * 已归档会话会被过滤，不出现在行动中心或角标计数中。
 * @param sessions - 当前 Session 列表快照。
 * @param workspaces - 当前 Workspace 快照。
 * @param statuses - 统一 Session 状态表快照。
 * @returns 聚合后的行动项与计数。
 */
export function buildActionCenterModel(
  sessions: SessionListState,
  workspaces: WorkspaceSnapshot,
  statuses: ReadonlyMap<SessionId, ActionStatusInput>,
): ActionCenterModel {
  const archived = new Set(workspaces.archivedSessionIds)
  const workspaceTitles = buildWorkspaceTitleMap(workspaces)
  const items: ActionItem[] = []
  let attention = 0
  let running = 0
  let failed = 0
  let unread = 0

  for (let order = 0; order < sessions.ids.length; order += 1) {
    const sessionId = sessions.ids[order]
    if (sessionId === undefined || archived.has(sessionId)) continue
    const summary = sessions.byId[sessionId]
    if (summary === undefined) continue
    const status = statuses.get(sessionId)
    const isRunning = status?.running ?? summary.running
    const interactionKind = status?.pendingInteraction?.kind
    const isUnread = status?.completionUnread ?? false
    const isFailed = status?.completionFailed ?? false

    if (interactionKind !== undefined) attention += 1
    if (isRunning) running += 1
    if (isUnread && isFailed) failed += 1
    else if (isUnread) unread += 1

    const group = classifyGroup(isRunning, interactionKind !== undefined, isUnread, isFailed)
    if (group === undefined) continue

    items.push({
      sessionId,
      title: summary.displayTitle,
      workspaceTitle: workspaceTitles.get(sessionId),
      group,
      interactionKind,
      running: isRunning,
      completionUnread: isUnread,
      completionFailed: isFailed,
      order,
    })
  }

  return {
    items,
    counts: {
      attention,
      running,
      failed,
      unread,
      badge: attention + failed + unread,
    },
  }
}

/**
 * 按筛选标签与搜索关键字过滤行动项。
 * @param items - 全部行动项。
 * @param filter - 当前筛选标签。
 * @param query - 搜索关键字（为空时不按文本过滤）。
 * @returns 过滤后的行动项列表，保留原始顺序。
 */
export function filterActionItems(
  items: readonly ActionItem[],
  filter: ActionFilter,
  query: string,
): readonly ActionItem[] {
  const scoped = items.filter((item) => {
    if (filter === 'attention' && item.group !== 'attention') return false
    if (filter === 'running' && !item.running) return false
    if (filter === 'unread' && !item.completionUnread) return false
    return true
  })
  const trimmed = query.trim()
  if (trimmed === '') return scoped
  const index = new TextSearchIndex(scoped, item => ({
    fuzzy: [item.title, item.workspaceTitle],
    substring: [item.sessionId],
  }))
  return index.search(trimmed)
}

/**
 * 将待处理交互的 kind 映射为本地化文案键。
 * @param kind - 交互领域类型字符串。
 * @returns 对应的翻译键。
 */
export function interactionLabelKey(kind: string | undefined): 'kind.approval' | 'kind.question' | 'kind.interaction' {
  if (kind === undefined) return 'kind.interaction'
  const lower = kind.toLowerCase()
  if (lower.includes('approval') || lower.includes('permission')) return 'kind.approval'
  if (lower.includes('question') || lower.includes('ask')) return 'kind.question'
  return 'kind.interaction'
}
