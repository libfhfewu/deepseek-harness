/** 轻量跨端消息结构，用于拼装多轮对话上下文（零外部依赖，便于独立测试）。 */
export interface BridgeChatHistoryItem {
  readonly role: string
  readonly content: string
  readonly source?: string
}

/**
 * 将跨端历史消息与本轮用户输入拼装为严格符合 LLM 接口要求的多轮 messages：
 * 1. 只保留最近 maxTurns 条非空 user/assistant 消息；
 * 2. 若末尾刚好等于本轮原始提问（relay 刚入库），自动去重避免重复发送；
 * 3. 合并相邻同角色消息并确保首条为 user，防止严格协议接口报错。
 */
export function buildMultiTurnMessages(
  history: readonly BridgeChatHistoryItem[],
  currentUserText: string,
  rawPrompt: string,
  maxTurns = 10,
): Array<{ role: 'user' | 'assistant'; content: Array<{ type: 'text'; text: string }> }> {
  const cleaned = history
    .filter((item): item is { role: 'user' | 'assistant'; content: string; source?: string } =>
      (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string' && item.content.trim().length > 0,
    )
    .map((item) => ({
      role: item.role,
      text: item.content.trim().slice(0, 1200),
    }))
  const trimmedRaw = rawPrompt.trim()
  if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === 'user' && cleaned[cleaned.length - 1].text === trimmedRaw) {
    cleaned.pop()
  }
  const recent = cleaned.slice(-Math.max(0, maxTurns))
  recent.push({ role: 'user', text: currentUserText })

  const merged: Array<{ role: 'user' | 'assistant'; content: Array<{ type: 'text'; text: string }> }> = []
  for (const entry of recent) {
    if (merged.length === 0 && entry.role !== 'user') continue
    const last = merged[merged.length - 1]
    if (last && last.role === entry.role) {
      last.content[0].text += `\n\n${entry.text}`
    } else {
      merged.push({ role: entry.role, content: [{ type: 'text', text: entry.text }] })
    }
  }
  return merged
}
