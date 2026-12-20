/** 全局命令面板聚合与模糊搜索逻辑单元测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { buildPaletteItems, filterPaletteItems, type PaletteLabels, type PaletteStatusInput } from '../src/client/items.ts'

const LABELS: PaletteLabels = {
  newSession: '新建会话',
  newSessionHint: '开始新对话',
  toggleSidebar: '切换左侧栏',
  toggleSidebarHint: '展开或收起',
  workspaceStartHint: '在此工作区新建会话',
  ungrouped: '未分组',
}

function makeSession(id: string, displayTitle: string, running = false): SessionSummary {
  return {
    id: id as SessionId,
    displayTitle,
    running,
    retainedBy: {},
  } as SessionSummary
}

function makeStatus(partial: Partial<PaletteStatusInput>): PaletteStatusInput {
  return {
    running: partial.running,
    pendingInteraction: partial.pendingInteraction,
    completionUnread: partial.completionUnread ?? false,
    completionFailed: partial.completionFailed ?? false,
  }
}

void test('buildPaletteItems 按动作、面板、工作区、会话顺序聚合并过滤已归档会话', () => {
  const sessions: SessionListState = {
    ids: ['s-1' as SessionId, 's-2' as SessionId, 's-archived' as SessionId],
    byId: {
      ['s-1' as SessionId]: makeSession('s-1', '撰写产品周报'),
      ['s-2' as SessionId]: makeSession('s-2', '修复构建报错', true),
      ['s-archived' as SessionId]: makeSession('s-archived', '旧归档会话'),
    },
    phase: 'ready',
    projectionsBySession: {},
  }
  const workspaces: WorkspaceSnapshot = {
    items: [
      {
        workspaceId: 'ws-1' as WorkspaceId,
        title: '个人工作台',
        path: '/tmp/ws-1',
        sessionIds: ['s-1' as SessionId],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    archivedSessionIds: ['s-archived' as SessionId],
    pinnedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
  }
  const statuses = new Map<SessionId, PaletteStatusInput>([
    ['s-1' as SessionId, makeStatus({
      pendingInteraction: { kind: 'approval' },
    })],
    ['s-2' as SessionId, makeStatus({ running: true })],
  ])

  const items = buildPaletteItems(
    [{ id: 'action-center' as MainPanelId, label: '行动中心' }],
    sessions,
    workspaces,
    statuses,
    LABELS,
  )

  assert.deepEqual(
    items.map(i => [i.id, i.group, i.status]),
    [
      ['action:new-session', 'actions', undefined],
      ['action:toggle-sidebar', 'actions', undefined],
      ['panel:action-center', 'panels', undefined],
      ['workspace:ws-1', 'workspaces', undefined],
      ['session:s-1', 'sessions', 'attention'],
      ['session:s-2', 'sessions', 'running'],
    ],
  )
  assert.equal(items.find(i => i.id === 'session:s-1')?.detail, '个人工作台')
  assert.equal(items.find(i => i.id === 'session:s-2')?.detail, '未分组')
})

void test('filterPaletteItems 支持关键字模糊匹配', () => {
  const sessions: SessionListState = {
    ids: ['s-1' as SessionId, 's-2' as SessionId],
    byId: {
      ['s-1' as SessionId]: makeSession('s-1', '整理会议纪要'),
      ['s-2' as SessionId]: makeSession('s-2', '代码重构计划'),
    },
    phase: 'ready',
    projectionsBySession: {},
  }
  const workspaces: WorkspaceSnapshot = {
    items: [],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
  }
  const items = buildPaletteItems(
    [{ id: 'action-center' as MainPanelId, label: '行动中心' }],
    sessions,
    workspaces,
    new Map(),
    LABELS,
  )

  assert.deepEqual(filterPaletteItems(items, '').length, items.length)
  assert.deepEqual(filterPaletteItems(items, '会议').map(i => i.id), ['session:s-1'])
  assert.deepEqual(filterPaletteItems(items, '行动').map(i => i.id), ['panel:action-center'])
  assert.deepEqual(filterPaletteItems(items, 'sidebar').map(i => i.id), ['action:toggle-sidebar'])
})
