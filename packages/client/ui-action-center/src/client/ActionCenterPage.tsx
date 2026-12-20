/** 行动中心主面板组件：按优先级分组展示等待处理、运行中、异常与未读会话，支持筛选、搜索、跳转与标为已读。 */
import { useCallback, useMemo, useState } from 'react'
import clsx from 'clsx'
import { Button, StateDot, Tag, type StateDotState, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  buildActionCenterModel,
  filterActionItems,
  interactionLabelKey,
  type ActionFilter,
  type ActionItem,
  type ActionItemGroup,
} from './items.ts'
import type { NS } from './locales.ts'
import css from './ActionCenterPage.module.css'

/** 由客户端插件注入的行动中心业务回调。 */
export interface ActionCenterInjected {
  /** 打开并切换到指定会话。 */
  openSession: (sessionId: SessionId) => void
  /** 将指定会话标记为已读。 */
  markRead: (sessionId: SessionId) => Promise<void>
  /** 将当前列表中所有未读会话批量标记为已读。 */
  markAllRead: (sessionIds: readonly SessionId[]) => Promise<void>
}

/** 行动中心主面板 props。 */
export type ActionCenterPageProps =
  & PropsRuntime<'main'>
  & PropsLocale<typeof NS>
  & ActionCenterInjected

const GROUP_ORDER: readonly ActionItemGroup[] = ['attention', 'running', 'failed', 'unread']

const GROUP_TITLE_KEY = {
  attention: 'group.attention',
  running: 'group.running',
  failed: 'group.failed',
  unread: 'group.unread',
} as const

const GROUP_BADGE_KEY = {
  attention: 'badge.attention',
  running: 'badge.running',
  failed: 'badge.failed',
  unread: 'badge.unread',
} as const

const GROUP_DOT_STATE: Record<ActionItemGroup, StateDotState> = {
  attention: 'warning',
  running: 'ongoing',
  failed: 'error',
  unread: 'done',
}

const GROUP_TAG_TONE: Record<ActionItemGroup, TagTone> = {
  attention: 'warning',
  running: 'info',
  failed: 'danger',
  unread: 'neutral',
}

const FILTER_OPTIONS: readonly { readonly id: ActionFilter; readonly labelKey: `filter.${ActionFilter}` }[] = [
  { id: 'all', labelKey: 'filter.all' },
  { id: 'attention', labelKey: 'filter.attention' },
  { id: 'running', labelKey: 'filter.running' },
  { id: 'unread', labelKey: 'filter.unread' },
]

interface ActionCenterRowProps {
  readonly item: ActionItem
  readonly busy: boolean
  readonly workspaceLabel: string
  readonly t: PropsLocale<typeof NS>['t']
  readonly openSession: (sessionId: SessionId) => void
  readonly onMarkRead: (sessionId: SessionId) => Promise<void>
}

function ActionCenterRow({
  item,
  busy,
  workspaceLabel,
  t,
  openSession,
  onMarkRead,
}: ActionCenterRowProps) {
  const handleOpen = useCallback(() => {
    openSession(item.sessionId)
  }, [item.sessionId, openSession])

  const handleMarkReadClick = useCallback(() => {
    void onMarkRead(item.sessionId)
  }, [item.sessionId, onMarkRead])

  return (
    <div className={css.row}>
      <button
        type="button"
        className={css.rowMain}
        onClick={handleOpen}
      >
        <StateDot state={GROUP_DOT_STATE[item.group]} />
        <span className={css.rowText}>
          <span className={css.rowTitle}>{item.title}</span>
          <span className={css.rowMeta}>
            <span>{workspaceLabel}</span>
            {item.interactionKind !== undefined && (
              <span>· {t(interactionLabelKey(item.interactionKind))}</span>
            )}
          </span>
        </span>
      </button>
      <div className={css.rowActions}>
        <Tag tone={GROUP_TAG_TONE[item.group]}>
          {t(GROUP_BADGE_KEY[item.group])}
        </Tag>
        {item.completionUnread && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={handleMarkReadClick}
          >
            {t('action.markRead')}
          </Button>
        )}
        <Button
          variant="outline"
          onClick={handleOpen}
        >
          {t('action.open')}
        </Button>
      </div>
    </div>
  )
}

/**
 * 渲染行动中心主页面，聚合所有会话的待办交互、运行状态与未读结果。
 * @param props - 标准全局钩子、本地化函数与跳转/已读操作。
 * @returns 行动中心主页面元素。
 */
export function ActionCenterPage({
  useSessions,
  useWorkspaces,
  useSessionStatus,
  t,
  openSession,
  markRead,
  markAllRead,
}: ActionCenterPageProps) {
  const sessions = useSessions(s => s)
  const workspaces = useWorkspaces(s => s)
  const statuses = useSessionStatus(s => s)

  const [filter, setFilter] = useState<ActionFilter>('all')
  const [query, setQuery] = useState('')
  const [busyIds, setBusyIds] = useState<ReadonlySet<SessionId>>(() => new Set())
  const [markingAll, setMarkingAll] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)

  const model = useMemo(
    () => buildActionCenterModel(sessions, workspaces, statuses),
    [sessions, workspaces, statuses],
  )

  const filteredItems = useMemo(
    () => filterActionItems(model.items, filter, query),
    [model.items, filter, query],
  )

  const grouped = useMemo(() => {
    const map = new Map<ActionItemGroup, ActionItem[]>()
    for (const group of GROUP_ORDER) map.set(group, [])
    for (const item of filteredItems) {
      map.get(item.group)?.push(item)
    }
    return map
  }, [filteredItems])

  const unreadIds = useMemo(
    () => model.items.filter(item => item.completionUnread).map(item => item.sessionId),
    [model.items],
  )

  const handleMarkRead = useCallback(async (sessionId: SessionId) => {
    setErrorText(null)
    setBusyIds((prev) => {
      const next = new Set(prev)
      next.add(sessionId)
      return next
    })
    try {
      await markRead(sessionId)
    }
    catch (_error: unknown) {
      // 错误统一通过页内提示反馈，避免静默吞错或打断页面状态。
      setErrorText(t('error.markRead'))
    }
    finally {
      setBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(sessionId)
        return next
      })
    }
  }, [markRead, t])

  const handleMarkAllRead = useCallback(async () => {
    if (unreadIds.length === 0) return
    setErrorText(null)
    setMarkingAll(true)
    try {
      await markAllRead(unreadIds)
    }
    catch (_error: unknown) {
      // 批量已读失败时保留未读状态并给出明确重试提示。
      setErrorText(t('error.markRead'))
    }
    finally {
      setMarkingAll(false)
    }
  }, [markAllRead, t, unreadIds])

  const handleMarkAllReadClick = useCallback(() => {
    void handleMarkAllRead()
  }, [handleMarkAllRead])

  const isLoading = sessions.phase === 'pending' || workspaces.phase === 'pending'

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <div className={css.titleGroup}>
            <h1 className={css.title}>{t('title')}</h1>
            <p className={css.description}>{t('description')}</p>
          </div>
          {unreadIds.length > 0 && (
            <Button
              variant="outline"
              disabled={markingAll}
              onClick={handleMarkAllReadClick}
            >
              {t('action.markAllRead')}
            </Button>
          )}
        </header>

        <section className={css.summaryGrid} aria-label={t('title')}>
          <button
            type="button"
            className={clsx(css.summaryCard, filter === 'attention' && css.summaryCardActive)}
            onClick={() => { setFilter(prev => prev === 'attention' ? 'all' : 'attention') }}
          >
            <span className={clsx(css.summaryValue, model.counts.attention > 0 && css.summaryValueAttention)}>
              {model.counts.attention}
            </span>
            <span className={css.summaryLabel}>{t('summary.attention')}</span>
          </button>
          <button
            type="button"
            className={clsx(css.summaryCard, filter === 'running' && css.summaryCardActive)}
            onClick={() => { setFilter(prev => prev === 'running' ? 'all' : 'running') }}
          >
            <span className={clsx(css.summaryValue, model.counts.running > 0 && css.summaryValueRunning)}>
              {model.counts.running}
            </span>
            <span className={css.summaryLabel}>{t('summary.running')}</span>
          </button>
          <button
            type="button"
            className={clsx(css.summaryCard, filter === 'unread' && css.summaryCardActive)}
            onClick={() => { setFilter(prev => prev === 'unread' ? 'all' : 'unread') }}
          >
            <span className={css.summaryValue}>{model.counts.unread}</span>
            <span className={css.summaryLabel}>{t('summary.unread')}</span>
          </button>
          <button
            type="button"
            className={clsx(css.summaryCard, filter === 'unread' && css.summaryCardActive)}
            onClick={() => { setFilter(prev => prev === 'unread' ? 'all' : 'unread') }}
          >
            <span className={clsx(css.summaryValue, model.counts.failed > 0 && css.summaryValueFailed)}>
              {model.counts.failed}
            </span>
            <span className={css.summaryLabel}>{t('summary.failed')}</span>
          </button>
        </section>

        <div className={css.toolbar}>
          <div className={css.filters} role="tablist" aria-label={t('title')}>
            {FILTER_OPTIONS.map(option => (
              <button
                key={option.id}
                type="button"
                role="tab"
                aria-selected={filter === option.id}
                className={clsx(css.filterButton, filter === option.id && css.filterButtonActive)}
                onClick={() => { setFilter(option.id) }}
              >
                {t(option.labelKey)}
              </button>
            ))}
          </div>

          <div className={css.searchWrap}>
            <input
              type="search"
              className={css.searchInput}
              value={query}
              placeholder={t('search.placeholder')}
              aria-label={t('search.placeholder')}
              onChange={(event) => { setQuery(event.currentTarget.value) }}
            />
            {query !== '' && (
              <button
                type="button"
                className={css.searchClear}
                aria-label={t('search.clear')}
                onClick={() => { setQuery('') }}
              >
                ×
              </button>
            )}
          </div>
        </div>

        {errorText !== null && (
          <div className={css.errorBanner} role="alert">
            {errorText}
          </div>
        )}

        {isLoading && model.items.length === 0
          ? (
            <div className={css.emptyState}>
              <p className={css.emptyDescription}>{t('loading')}</p>
            </div>
          )
          : filteredItems.length === 0
            ? (
              <div className={css.emptyState}>
                <h2 className={css.emptyTitle}>
                  {model.items.length === 0 ? t('empty.title') : t('empty.filtered')}
                </h2>
                {model.items.length === 0 && (
                  <p className={css.emptyDescription}>{t('empty.description')}</p>
                )}
              </div>
            )
            : (
              <div className={css.sections}>
                {GROUP_ORDER.map((group) => {
                  const rows = grouped.get(group) ?? []
                  if (rows.length === 0) return null
                  return (
                    <section key={group} className={css.section}>
                      <div className={css.sectionHeader}>
                        <span>{t(GROUP_TITLE_KEY[group])}</span>
                        <span className={css.sectionCount}>{rows.length}</span>
                      </div>
                      <div className={css.list}>
                        {rows.map(item => (
                          <ActionCenterRow
                            key={item.sessionId}
                            item={item}
                            busy={busyIds.has(item.sessionId)}
                            workspaceLabel={item.workspaceTitle ?? t('workspace.ungrouped')}
                            t={t}
                            openSession={openSession}
                            onMarkRead={handleMarkRead}
                          />
                        ))}
                      </div>
                    </section>
                  )
                })}
              </div>
            )}
      </div>
    </div>
  )
}
