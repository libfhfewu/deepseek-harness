import { createHash } from 'node:crypto'

/** 各插件 `agent/pre-step` 自动注入的默认上下文 Token 预算上限。 */
export const DEFAULT_CONTEXT_BUDGETS = {
  kbMaxTokens: 2500,
  memoryMaxTokens: 600,
} as const

/** 待装填的单条上下文片段（调用方按相关性/优先级从高到低排序）。 */
export interface BudgetSegment {
  readonly id?: string
  readonly header?: string
  readonly text: string
}

/** 预算裁剪结果。 */
export interface BudgetFitResult {
  readonly kept: ReadonlyArray<{ id?: string; header?: string; text: string; truncated: boolean }>
  readonly usedTokens: number
  readonly originalTokens: number
  readonly savedTokens: number
  readonly dedupedCount: number
  readonly droppedCount: number
  readonly truncatedCount: number
}

/** 确定性估算文本 Token 数（CJK 字符约 1.5 tokens，其他非空白字符约 0.28 tokens）。 */
export function estimateTokens(text: string): number {
  const s = text.trim()
  if (!s) return 0
  let cjk = 0
  let other = 0
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1
    } else if (!/\s/.test(ch)) {
      other += 1
    }
  }
  return Math.max(1, Math.round(cjk * 1.5 + other * 0.28))
}

/** 将片段正文归一化为去重哈希键，消除同一父块或高度重复段落的冗余注入。 */
function segmentDigest(text: string): string {
  const normalized = text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
  return createHash('sha256').update(normalized).digest('hex')
}

/** 在不超过目标 Token 上限的前提下按自然标点或换行截断文本。 */
function truncateToTokenBudget(text: string, maxTokens: number, suffix: string): string {
  if (maxTokens <= 0) return ''
  const clean = text.trim()
  if (estimateTokens(clean) <= maxTokens) return clean
  const budget = Math.max(1, maxTokens - estimateTokens(suffix))
  // 按字符逐段累加，确保不切碎多字节 surrogate pair。
  const chars = Array.from(clean)
  let accTokens = 0
  let cut = 0
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? ''
    const code = ch.codePointAt(0) ?? 0
    const delta =
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
        ? 1.5
        : /\s/.test(ch)
          ? 0
          : 0.28
    if (accTokens + delta > budget) break
    accTokens += delta
    cut = i + 1
  }
  let head = chars.slice(0, cut).join('').trim()
  // 尽量回退到最近一句结尾或换行，保留完整语义。
  const lastBreak = Math.max(head.lastIndexOf('\n'), head.lastIndexOf('。'), head.lastIndexOf('；'), head.lastIndexOf('. '))
  if (lastBreak > Math.floor(head.length * 0.55)) {
    head = head.slice(0, lastBreak + 1).trim()
  }
  return head ? `${head}${suffix}` : ''
}

/**
 * 对有序上下文片段执行「去重 + Token 预算装填 + 语义边界截断」。
 * 特别适用于 Small-to-Big 知识库检索展开多个子块命中同一父块的去重场景。
 */
export function fitSegmentsToBudget(
  segments: readonly BudgetSegment[],
  maxTokens: number,
  options: { minPartialTokens?: number; truncateSuffix?: string } = {},
): BudgetFitResult {
  const limit = Math.max(1, Math.trunc(maxTokens))
  const minPartialTokens = Math.max(20, Math.trunc(options.minPartialTokens ?? 80))
  const suffix = options.truncateSuffix ?? '\n…（已按上下文预算截断）'

  const seen = new Set<string>()
  const kept: Array<{ id?: string; header?: string; text: string; truncated: boolean }> = []
  let usedTokens = 0
  let originalTokens = 0
  let dedupedCount = 0
  let droppedCount = 0
  let truncatedCount = 0

  for (const seg of segments) {
    const body = seg.text.trim()
    const header = seg.header?.trim() ?? ''
    const segTokens = estimateTokens(header) + estimateTokens(body)
    originalTokens += segTokens
    if (!body) {
      droppedCount += 1
      continue
    }

    const digest = segmentDigest(body)
    if (seen.has(digest)) {
      dedupedCount += 1
      continue
    }
    seen.add(digest)

    const remaining = limit - usedTokens
    if (remaining <= 0) {
      droppedCount += 1
      continue
    }

    if (segTokens <= remaining) {
      kept.push({ id: seg.id, header: header || undefined, text: body, truncated: false })
      usedTokens += segTokens
      continue
    }

    const headerTokens = estimateTokens(header)
    const bodyBudget = remaining - headerTokens
    if (bodyBudget < minPartialTokens) {
      droppedCount += 1
      continue
    }

    const clipped = truncateToTokenBudget(body, bodyBudget, suffix)
    if (!clipped) {
      droppedCount += 1
      continue
    }
    kept.push({ id: seg.id, header: header || undefined, text: clipped, truncated: true })
    usedTokens += headerTokens + estimateTokens(clipped)
    truncatedCount += 1
  }

  return {
    kept,
    usedTokens,
    originalTokens,
    savedTokens: Math.max(0, originalTokens - usedTokens),
    dedupedCount,
    droppedCount,
    truncatedCount,
  }
}

/**
 * 按行去重并裁剪纯文本上下文至目标 Token 预算上限（供双时序记忆等注入场景复用）。
 */
export function trimContextText(text: string, maxTokens: number): { text: string; usedTokens: number; savedTokens: number } {
  const clean = text.trim()
  if (!clean) return { text: '', usedTokens: 0, savedTokens: 0 }
  const orig = estimateTokens(clean)
  if (orig <= maxTokens) return { text: clean, usedTokens: orig, savedTokens: 0 }

  const lines = clean.split(/\r?\n/)
  const seen = new Set<string>()
  const keptLines: string[] = []
  let used = 0
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      if (keptLines.length && keptLines[keptLines.length - 1] !== '') keptLines.push('')
      continue
    }
    const digest = segmentDigest(trimmed)
    if (seen.has(digest)) continue
    const t = estimateTokens(trimmed)
    if (used + t > maxTokens) break
    seen.add(digest)
    keptLines.push(line)
    used += t
  }
  const output = keptLines.join('\n').trim()
  if (!output) {
    const clipped = truncateToTokenBudget(clean, maxTokens, '…')
    const usedClipped = estimateTokens(clipped)
    return { text: clipped, usedTokens: usedClipped, savedTokens: Math.max(0, orig - usedClipped) }
  }
  return { text: output, usedTokens: used, savedTokens: Math.max(0, orig - used) }
}
