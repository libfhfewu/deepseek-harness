import { createHash } from 'node:crypto'
import type { Shot } from './types.ts'

/** 确定性估算文本 Token 数（CJK 字符约 1.5 tokens，其他字符约 0.28 tokens）。 */
export function estimateTextTokens(text: string): number {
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

/** 提示词去重压缩结果。 */
export interface PromptCompressionResult {
  prompt: string
  removedCount: number
  savedChars: number
  estimatedSavedTokens: number
}

/**
 * 去除提示词中重复的风格/运镜/画质分句并规整标点空白，降低冗余 Token 与重复词权重干扰。
 * @param raw - 原始提示词。
 * @returns 去重压缩后的提示词与节省统计。
 */
export function compressAndDedupePrompt(raw: string): PromptCompressionResult {
  const original = raw.trim()
  if (!original) {
    return { prompt: '', removedCount: 0, savedChars: 0, estimatedSavedTokens: 0 }
  }
  const parts = original
    .split(/[，,；;。\n]+/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const seen = new Set<string>()
  const kept: string[] = []
  let removedCount = 0
  for (const part of parts) {
    const norm = part.toLowerCase().replace(/[\s\-_]+/g, '')
    if (!norm) continue
    if (seen.has(norm)) {
      removedCount += 1
      continue
    }
    seen.add(norm)
    kept.push(part)
  }
  const prompt = kept.join('，')
  const savedChars = Math.max(0, original.length - prompt.length)
  const estimatedSavedTokens = Math.max(0, estimateTextTokens(original) - estimateTextTokens(prompt))
  return { prompt, removedCount, savedChars, estimatedSavedTokens }
}

/**
 * 将被引用 `subject` 主体节点的外观设定前置注入下游提示词，并执行去重压缩。
 * @param target - 目标图片或视频节点。
 * @param refShot - 可选的上游节点；仅当其为 `subject` 类型时注入角色设定。
 * @returns 合并压缩后的结果。
 */
export function mergeSubjectContext(target: Shot, refShot?: Shot): PromptCompressionResult {
  const base = target.prompt.trim()
  if (!refShot || refShot.type !== 'subject') {
    return compressAndDedupePrompt(base)
  }
  const roleName = refShot.text.trim()
  const appearance = refShot.prompt.trim()
  const prefixParts: string[] = []
  if (roleName && !base.includes(roleName)) prefixParts.push(`主角「${roleName}」`)
  if (appearance) prefixParts.push(appearance)
  const combined = [...prefixParts, base].filter(Boolean).join('，')
  return compressAndDedupePrompt(combined)
}

/**
 * 生成轻量级语义规范化缓存键：剔除常见客套/停用词、标点与空白后做 sha256，
 * 用于 AI 分镜与评审接口命中同义请求，避免重复消耗 LLM Token。
 * @param namespace - 命名空间（如 `plan` / `critique`）。
 * @param text - 待归一化文本。
 * @param extra - 额外区分因子（如镜头数、模型名、素材 ID）。
 */
export function normalizeSemanticKey(namespace: string, text: string, extra = ''): string {
  const cleaned = text
    .toLowerCase()
    .replace(/请帮我|帮我|麻烦|一下|生成一个?|生成|制作|关于|的(?=视频|分镜|画面|$)|画面|视频|分镜/g, '')
    .replace(/[\p{P}\p{S}\s]+/gu, '')
  return createHash('sha256').update(`${namespace}|${extra}|${cleaned}`).digest('hex')
}

/** 轻量级带 TTL 与上限淘汰的内存语义缓存。 */
export class SemanticTtlCache<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>()

  constructor(
    private readonly ttlMs = 60 * 60 * 1000,
    private readonly maxSize = 64,
  ) {}

  /** 读取未过期的缓存条目。 */
  get(key: string, now = Date.now()): T | undefined {
    const hit = this.entries.get(key)
    if (!hit) return undefined
    if (hit.expiresAt <= now) {
      this.entries.delete(key)
      return undefined
    }
    return hit.value
  }

  /** 写入缓存条目；超上限时淘汰最早插入的一项。 */
  set(key: string, value: T, now = Date.now()): void {
    if (this.entries.has(key)) this.entries.delete(key)
    while (this.entries.size >= this.maxSize) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    this.entries.set(key, { value, expiresAt: now + this.ttlMs })
  }
}
