/** 全局命令面板弹窗组件：支持模糊搜索、分组显示与键盘上下导航。 */
import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import { IconSearchOutlineRegular, Modal, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import {
  buildPaletteItems,
  filterPaletteItems,
  type PaletteGroup,
  type PaletteItem,
  type PalettePanelEntry,
  type PaletteSessionTone,
} from './items.ts'
import type { NS } from './locales.ts'
import type { createCommandPaletteStore } from './store.ts'
import css from './CommandPalette.module.css'

/** 命令面板业务注入接口。 */
export interface CommandPaletteInjected {
  /** 动态读取当前注册的侧栏全局面板列表。 */
  readPanels: () => readonly PalettePanelEntry[]
  /** 执行选中的命令面板条目。 */
  execute: (item: PaletteItem) => void
}

/** 命令面板组件 props。 */
export type CommandPaletteProps =
  & PropsRuntime<'shell.overlay'>
  & PropsLocale<typeof NS>
  & PropsStore<ReturnType<typeof createCommandPaletteStore>>
  & CommandPaletteInjected

const GROUP_LABEL_KEY = {
  actions: 'group.actions',
  panels: 'group.panels',
  workspaces: 'group.workspaces',
  sessions: 'group.sessions',
} as const

const STATUS_LABEL_KEY = {
  attention: 'status.attention',
  running: 'status.running',
  failed: 'status.failed',
  unread: 'status.unread',
} as const

const STATUS_TONE: Record<PaletteSessionTone, TagTone> = {
  attention: 'warning',
  running: 'info',
  failed: 'danger',
  unread: 'neutral',
}

/**
 * 渲染全局命令面板浮层，支持 Ctrl/Cmd+K（Web 为 Mod+Alt+K）唤起、模糊搜索与回车执行。
 * @param props - 标准全局钩子、store 状态/动作与面板读取/执行回调。
 * @returns 命令面板弹窗；关闭时由 Modal 返回 null。
 */
export function CommandPalette({
  useSessions,
  useWorkspaces,
  useSessionStatus,
  t,
  useStore,
  actions,
  readPanels,
  execute,
}: CommandPaletteProps) {
  const open = useStore(state => state.open)
  const query = useStore(state => state.query)
  const activeIndex = useStore(state => state.activeIndex)
  const sessions = useSessions(s => s)
  const workspaces = useWorkspaces(s => s)
  const statuses = useSessionStatus(s => s)
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map())

  const allItems = useMemo(() => {
    if (!open) return []
    return buildPaletteItems(readPanels(), sessions, workspaces, statuses, {
      newSession: t('action.newSession'),
      newSessionHint: t('action.newSessionHint'),
      toggleSidebar: t('action.toggleSidebar'),
      toggleSidebarHint: t('action.toggleSidebarHint'),
      workspaceStartHint: t('workspace.startHint'),
      ungrouped: t('workspace.ungrouped'),
    })
  }, [open, readPanels, sessions, workspaces, statuses, t])

  const filtered = useMemo(
    () => filterPaletteItems(allItems, query),
    [allItems, query],
  )

  const clampedIndex = filtered.length === 0 ? -1 : Math.min(Math.max(activeIndex, 0), filtered.length - 1)

  useEffect(() => {
    if (!open || clampedIndex < 0) return
    itemRefs.current.get(clampedIndex)?.scrollIntoView({ block: 'nearest' })
  }, [open, clampedIndex])

  const runItem = useCallback((item: PaletteItem) => {
    actions.close()
    execute(item)
  }, [execute, actions])

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      if (filtered.length === 0) return
      event.preventDefault()
      actions.setActiveIndex((clampedIndex + 1) % filtered.length)
      return
    }
    if (event.key === 'ArrowUp') {
      if (filtered.length === 0) return
      event.preventDefault()
      actions.setActiveIndex((clampedIndex - 1 + filtered.length) % filtered.length)
      return
    }
    if (event.key === 'Enter') {
      const target = clampedIndex >= 0 ? filtered[clampedIndex] : undefined
      if (target === undefined) return
      event.preventDefault()
      runItem(target)
    }
  }, [clampedIndex, filtered, runItem, actions])

  let previousGroup: PaletteGroup | undefined

  return (
    <Modal
      open={open}
      onClose={actions.close}
      title={t('title')}
      shortcutModal="command-palette"
      {...(css.dialog !== undefined ? { className: css.dialog } : {})}
      headless
    >
      <div className={css.searchBar}>
        <IconSearchOutlineRegular size={16} className={css.searchIcon} aria-hidden="true" />
        <input
          type="text"
          className={css.input}
          value={query}
          placeholder={t('placeholder')}
          aria-label={t('placeholder')}
          data-modal-autofocus="true"
          onChange={(event) => { actions.setQuery(event.currentTarget.value) }}
          onKeyDown={handleKeyDown}
        />
      </div>

      <div className={css.list} role="listbox" aria-label={t('title')}>
        {filtered.length === 0
          ? <div className={css.empty}>{t('empty')}</div>
          : filtered.map((item, index) => {
            const showHeading = query.trim() === '' && item.group !== previousGroup
            previousGroup = item.group
            const isActive = index === clampedIndex
            return (
              <div key={item.id}>
                {showHeading && (
                  <div className={css.groupLabel}>{t(GROUP_LABEL_KEY[item.group])}</div>
                )}
                <button
                  ref={(node) => {
                    if (node === null) itemRefs.current.delete(index)
                    else itemRefs.current.set(index, node)
                  }}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={clsx(css.item, isActive && css.itemActive)}
                  onMouseEnter={() => { actions.setActiveIndex(index) }}
                  onClick={() => { runItem(item) }}
                >
                  <span className={css.itemMain}>
                    <span className={css.itemTitle}>{item.title}</span>
                    {item.detail !== undefined && (
                      <span className={css.itemDetail}>{item.detail}</span>
                    )}
                  </span>
                  {item.status !== undefined && (
                    <span className={css.itemTrailing}>
                      <Tag tone={STATUS_TONE[item.status]}>
                        {t(STATUS_LABEL_KEY[item.status])}
                      </Tag>
                    </span>
                  )}
                </button>
              </div>
            )
          })}
      </div>

      <div className={css.footer}>
        <span>{t('hint.navigate')}</span>
        <span>{t('hint.select')}</span>
        <span>{t('hint.close')}</span>
      </div>
    </Modal>
  )
}
