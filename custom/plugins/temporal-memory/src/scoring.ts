const MS_PER_DAY = 86_400_000

/**
 * 计算中英文混合文本的检索词元集合（ASCII 单词 + 中文双字 bigram）。
 * 零外部依赖，可在离线单测与生产兜底检索中稳定工作。
 */
export function tokenizeText(input: string): Set<string> {
  const normalized = input.toLowerCase().trim()
  const tokens = new Set<string>()
  if (!normalized) return tokens

  const asciiWords = normalized.match(/[a-z0-9_]+/g) ?? []
  for (const word of asciiWords) {
    if (word.length >= 2) tokens.add(word)
  }

  const cjkChunks = normalized.match(/[\u4e00-\u9fff]+/g) ?? []
  for (const chunk of cjkChunks) {
    if (chunk.length === 1) {
      tokens.add(chunk)
      continue
    }
    for (let i = 0; i < chunk.length - 1; i += 1) {
      tokens.add(chunk.slice(i, i + 2))
    }
  }
  return tokens
}

/** 计算查询词元在目标文本中的覆盖率（0–1），兼顾长规则文本不被稀释。 */
export function lexicalRelevance(query: string, target: string): number {
  const qTokens = tokenizeText(query)
  if (qTokens.size === 0) return 0
  const tTokens = tokenizeText(target)
  if (tTokens.size === 0) return 0

  let hits = 0
  for (const token of qTokens) {
    if (tTokens.has(token)) hits += 1
  }
  return hits / qTokens.size
}

/**
 * 计算指数时间衰减因子 exp(-λ * Δt_days)。
 * 当目标时间在未来或等于 nowMs 时，返回 1。
 */
export function timeDecayFactor(referenceMs: number, nowMs: number, lambda = 0.02): number {
  const ageDays = Math.max(0, (nowMs - referenceMs) / MS_PER_DAY)
  if (lambda <= 0 || ageDays === 0) return 1
  return Math.exp(-lambda * ageDays)
}

/**
 * 基于先验置信度与历史命中有效率计算置信度权重（使用平滑先验避免冷启动为 0）。
 */
export function computeConfidenceWeight(baseConfidence: number, hitCount: number, helpedCount: number): number {
  const clampedBase = Math.max(0.1, Math.min(1, baseConfidence))
  if (hitCount <= 0) return clampedBase
  const smoothedRate = (helpedCount + 1) / (hitCount + 2)
  return 0.5 * clampedBase + 0.5 * smoothedRate
}
