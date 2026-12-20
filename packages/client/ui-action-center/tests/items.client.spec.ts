/** 行动中心数据聚合与筛选逻辑单元测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { buildActionCenterModel, filterActionItems, interactionLabelKey, type ActionStatusInput } from '../src/client/items.ts'

function sessionRow(id: string, displayTitle: string, running = false): SessionSummary {
  const sessionId = id as SessionId
  return {
    id: sessionId,
    displayTitle,
    running,
    retainedBy: {},
  } as SessionSummary
}

function makeSessions(rows: SessionSummary[]): SessionListState {
  const byId: Record<SessionId, SessionSummary> = {}
  const ids: SessionId[] = []
  for (const row of rows) {
    ids.push(row.id)
    byId[row.id] = row
  }
  return {
    ids,
    byId,
    phase: 'ready',
    projectionsBySession: {},
  }
}

function makeWorkspaces(archived: string[] = []): WorkspaceSnapshot {
  return {
    items: [
      {
        workspaceId: 'ws-1' as WorkspaceId,
        title: '个人知识库',
        path: '/tmp/ws-1',
        sessionIds: ['s-pending' as SessionId, 's-running' as SessionId],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    archivedSessionIds: archived as SessionId[],
    pinnedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
  }
}

function makeStatus(partial: Partial<ActionStatusInput>): ActionStatusInput {
  return {
    running: partial.running,
    pendingInteraction: partial.pendingInteraction,
    completionUnread: partial.completionUnread ?? false,
    completionFailed: partial.completionFailed ?? false,
  }
}

void test('按优先级分组、跳过归档会话并正确计算角标总数', () => {
  const sessions = makeSessions([
    sessionRow('s-idle', '空闲会话'),
    sessionRow('s-pending', '需要审批的部署'),
    sessionRow('s-running', '正在生成周报', true),
    sessionRow('s-failed', '同步脚本报错'),
    sessionRow('s-unread', '会议纪要整理完成'),
    sessionRow('s-archived', '已归档未读'),
  ])
  const workspaces = makeWorkspaces(['s-archived'])
  const statuses = new Map<SessionId, ActionStatusInput>([
    ['s-pending' as SessionId, makeStatus({
      running: true,
      pendingInteraction: { kind: 'approval' },
    })],
    ['s-running' as SessionId, makeStatus({ running: true })],
    ['s-failed' as SessionId, makeStatus({ completionUnread: true, completionFailed: true })],
    ['s-unread' as SessionId, makeStatus({ completionUnread: true, completionFailed: false })],
    ['s-archived' as SessionId, makeStatus({ completionUnread: true, completionFailed: true })],
  ])

  const model = buildActionCenterModel(sessions, workspaces, statuses)
  assert.deepEqual(
    model.items.map(item => [item.sessionId, item.group, item.workspaceTitle]),
    [
      ['s-pending', 'attention', '个人知识库'],
      ['s-running', 'running', '个人知识库'],
      ['s-failed', 'failed', undefined],
      ['s-unread', 'unread', undefined],
    ],
  )
  assert.deepEqual(model.counts, {
    attention: 1,
    running: 2,
    failed: 1,
    unread: 1,
    badge: 3,
  })
})

void test('filterActionItems 支持按筛选标签和搜索关键字过滤', () => {
  const sessions = makeSessions([
    sessionRow('s-pending', '发布检查'),
    sessionRow('s-running', '写周报', true),
    sessionRow('s-unread', '整理飞书纪要'),
  ])
  const workspaces = makeWorkspaces()
  const statuses = new Map<SessionId, ActionStatusInput>([
    ['s-pending' as SessionId, makeStatus({
      running: true,
      pendingInteraction: { kind: 'question' },
    })],
    ['s-running' as SessionId, makeStatus({ running: true })],
    ['s-unread' as SessionId, makeStatus({ completionUnread: true })],
  ])
  const { items } = buildActionCenterModel(sessions, workspaces, statuses)

  assert.deepEqual(
    filterActionItems(items, 'attention', '').map(i => i.sessionId),
    ['s-pending'],
  )
  assert.deepEqual(
    filterActionItems(items, 'running', '').map(i => i.sessionId),
    ['s-pending', 's-running'],
  )
  assert.deepEqual(
    filterActionItems(items, 'unread', '').map(i => i.sessionId),
    ['s-unread'],
  )
  assert.deepEqual(
    filterActionItems(items, 'all', '周报').map(i => i.sessionId),
    ['s-running'],
  )
  assert.deepEqual(
    filterActionItems(items, 'all', '个人知识库').map(i => i.sessionId),
    ['s-pending', 's-running'],
  )
})

void test('interactionLabelKey 将常见交互类型映射为对应文案键', () => {
  assert.equal(interactionLabelKey('approval'), 'kind.approval')
  assert.equal(interactionLabelKey('permission-request'), 'kind.approval')
  assert.equal(interactionLabelKey('ask-user'), 'kind.question')
  assert.equal(interactionLabelKey('custom-step'), 'kind.interaction')
  assert.equal(interactionLabelKey(undefined), 'kind.interaction')
})
