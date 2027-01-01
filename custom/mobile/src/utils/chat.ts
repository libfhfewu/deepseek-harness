/**
 * 零依赖对话时间轴合并、去重、日期分组与风格字典工具。
 * 与 Node 单元测试完全兼容，不依赖小程序全局 uni 对象。
 */

export type ReplyStyle = 'balanced' | 'concise' | 'detailed' | 'reasoning'

export interface StyleOption {
  readonly value: ReplyStyle
  readonly label: string
  readonly desc: string
}

/** 回复风格字典（与 Bridge 端 payload.style 对齐）。 */
export const REPLY_STYLES: StyleOption[] = [
  { value: 'balanced', label: '均衡', desc: '结构清晰、适度展开' },
  { value: 'concise', label: '简洁', desc: '直给结论、少废话' },
  { value: 'detailed', label: '详细', desc: '分点深入、附示例' },
  { value: 'reasoning', label: '推理', desc: '先拆解步骤再给答案' },
]

export function replyStyleLabel(style: string): string {
  return REPLY_STYLES.find((s) => s.value === style)?.label || '均衡'
}

export interface TimelineTaskLike {
  readonly taskId: string
  readonly createdAt?: number
  readonly updatedAt?: number
}

export interface TimelineMsgLike {
  readonly id: number | string
  readonly source: string
  readonly role: string
  readonly externalId?: string
  readonly createdAt?: number
}

export type MergedTimelineItem<TTask extends TimelineTaskLike, TMsg extends TimelineMsgLike> =
  | { readonly key: string; readonly kind: 'task'; readonly ts: number; readonly task: TTask; readonly dateLabel: string; readonly showDate: boolean }
  | { readonly key: string; readonly kind: 'web_msg'; readonly ts: number; readonly msg: TMsg; readonly dateLabel: string; readonly showDate: boolean }

/**
 * 将时间戳转换为对话流日期分隔条文案（今天 / 昨天 / M月D日 / YYYY年M月D日）。
 * @param ts 毫秒时间戳
 * @param nowMs 可选参考当前时间（便于单元测试固定时钟）
 * @returns 中文日期分组文案
 */
export function formatDateDivider(ts: number, nowMs = Date.now()): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const target = new Date(ts)
  const now = new Date(nowMs)
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const dayDiff = Math.round((startOf(now) - startOf(target)) / 86_400_000)
  if (dayDiff === 0) return '今天'
  if (dayDiff === 1) return '昨天'
  if (target.getFullYear() === now.getFullYear()) {
    return `${target.getMonth() + 1}月${target.getDate()}日`
  }
  return `${target.getFullYear()}年${target.getMonth() + 1}月${target.getDate()}日`
}

/**
 * 将任务列表与跨端消息列表合并为时间正序、按 externalId 精确去重且带日期分隔标志的时间轴。
 * 保留所有无 taskId 关联的消息（包括无设备时直发的 source === 'mobile' 消息）。
 * @param tasks 任务数组
 * @param messages 跨端聊天消息数组
 * @param nowMs 可选参考时间
 * @returns 合并排序后的时间轴条目
 */
export function mergeChatTimeline<TTask extends TimelineTaskLike, TMsg extends TimelineMsgLike>(
  tasks: TTask[],
  messages: TMsg[],
  nowMs = Date.now(),
): Array<MergedTimelineItem<TTask, TMsg>> {
  const taskIdSet = new Set(tasks.map((t) => t.taskId))
  const raw: Array<
    | { key: string; kind: 'task'; ts: number; task: TTask }
    | { key: string; kind: 'web_msg'; ts: number; msg: TMsg }
  > = tasks.map((task) => ({
    key: `task:${task.taskId}`,
    kind: 'task',
    ts: task.createdAt || task.updatedAt || 0,
    task,
  }))

  for (const msg of messages) {
    const ext = msg.externalId || ''
    if (ext) {
      const matchedTaskId = ext.replace(/:(prompt|result)$/, '')
      if (taskIdSet.has(matchedTaskId)) continue
    }
    raw.push({
      key: `msg:${msg.id}`,
      kind: 'web_msg',
      ts: msg.createdAt || 0,
      msg,
    })
  }

  raw.sort((a, b) => a.ts - b.ts)

  let prevDate = ''
  return raw.map((item) => {
    const dateLabel = item.ts ? formatDateDivider(item.ts, nowMs) : ''
    const showDate = Boolean(dateLabel && dateLabel !== prevDate)
    if (dateLabel) prevDate = dateLabel
    return { ...item, dateLabel, showDate }
  })
}

/** 将消息来源映射为用户可读中文标签。 */
export function messageSourceLabel(source: string): string {
  if (source === 'desktop') return '桌面端'
  if (source === 'web') return '网页端'
  if (source === 'task') return '工作区'
  return '小程序'
}

/**
 * 将当前话题时间轴导出为结构化 Markdown 文档，便于用户一键复制归档。
 * @param title 话题标题
 * @param entries 已合并排序的时间轴条目
 */
export function exportTimelineToMarkdown(
  title: string,
  entries: Array<
    | { kind: 'task'; task: { prompt: string; resultText?: string; error?: string; status?: string } }
    | { kind: 'web_msg'; msg: { role: string; source: string; content: string } }
  >,
): string {
  const lines: string[] = [`# ${title || '默认对话'}`, '']
  for (const entry of entries) {
    if (entry.kind === 'web_msg') {
      const who = entry.msg.role === 'user' ? `我（${messageSourceLabel(entry.msg.source)}）` : 'WuLi 助手'
      lines.push(`**${who}**：`, '', entry.msg.content.trim(), '')
    } else {
      lines.push('**我**：', '', entry.task.prompt.trim(), '')
      const reply = (entry.task.resultText || '').trim() || (entry.task.error ? `（执行失败：${entry.task.error}）` : '（等待回复）')
      lines.push('**WuLi 助手**：', '', reply, '')
    }
  }
  return lines.join('\n').trim()
}

/**
 * 将长期记忆列表导出为可备份的 Markdown 清单。
 * @param items 记忆数组
 */
export function exportMemoriesToMarkdown(
  items: Array<{ title: string; category: string; text: string }>,
): string {
  if (items.length === 0) return '# 我的长期记忆\n\n暂无记录。'
  const lines = ['# 我的长期记忆', '']
  for (const item of items) {
    lines.push(`## ${item.title}（${item.category}）`, '', item.text.trim(), '')
  }
  return lines.join('\n').trim()
}
