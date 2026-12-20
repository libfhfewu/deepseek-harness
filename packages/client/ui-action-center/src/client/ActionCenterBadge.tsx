/** 行动中心侧栏行尾角标组件，展示需要关注的会话总数。 */
import { useMemo } from 'react'
import clsx from 'clsx'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { buildActionCenterModel } from './items.ts'
import type { NS } from './locales.ts'
import css from './ActionCenterPage.module.css'

/** 行动中心角标 props。 */
export type ActionCenterBadgeProps =
  & PropsRuntime<'sidebar.panellist.trailing'>
  & PropsLocale<typeof NS>

/**
 * 当存在待确认、异常或未读会话时，在侧栏“行动中心”行尾渲染数字角标。
 * @param props - 侧栏宽度状态、选中态及标准全局钩子。
 * @returns 待关注数量角标；无待办时返回 null。
 */
export function ActionCenterBadge({ wide, useSessions, useWorkspaces, useSessionStatus, t }: ActionCenterBadgeProps) {
  const sessions = useSessions(s => s)
  const workspaces = useWorkspaces(s => s)
  const statuses = useSessionStatus(s => s)

  const badge = useMemo(
    () => buildActionCenterModel(sessions, workspaces, statuses).counts.badge,
    [sessions, workspaces, statuses],
  )

  if (badge <= 0) return null

  const label = badge > 99 ? '99+' : String(badge)
  return (
    <span
      className={clsx(css.sidebarBadge, !wide && css.sidebarBadgeCompact)}
      aria-label={t('badge.label', { count: badge })}
    >
      {label}
    </span>
  )
}
