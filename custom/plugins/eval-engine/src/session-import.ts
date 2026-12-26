import { existsSync, readFileSync } from 'node:fs'
import type { EvalTranscript, ToolCallTrace } from './types.ts'

/** 从真实 DSH Session JSONL 日志提取的单条轨迹样本。 */
export interface ImportedSessionTrace {
  readonly sessionPath: string
  readonly prompt: string
  readonly transcript: EvalTranscript
  readonly hasToolErrors: boolean
}

/**
 * 解析单个 Session JSONL 文件，抽取最近一轮或全部工具调用轨迹，
 * 供 `eval-engine` 做离线回归分析或沉淀为 `Reflexion` 反思教训。
 */
export function importSessionJsonl(filePath: string): ImportedSessionTrace | undefined {
  if (!existsSync(filePath)) return undefined
  const raw = readFileSync(filePath, 'utf8').trim()
  if (!raw) return undefined

  let prompt = ''
  let finalOutput = ''
  let steps = 0
  let inputTokens = 0
  let outputTokens = 0
  let firstTs = 0
  let lastTs = 0
  const toolCalls: ToolCallTrace[] = []

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    let evt: Record<string, unknown>
    try {
      evt = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const ts = typeof evt.timestamp === 'number' ? evt.timestamp : 0
    if (ts > 0) {
      if (firstTs === 0) firstTs = ts
      lastTs = ts
    }
    const type = String(evt.type ?? '')
    if (type === 'user' || type === 'user_message') {
      const text = typeof evt.text === 'string' ? evt.text : typeof evt.content === 'string' ? evt.content : ''
      if (text.trim() && !prompt) prompt = text.trim()
    } else if (type === 'assistant' || type === 'assistant_message') {
      steps += 1
      const text = typeof evt.text === 'string' ? evt.text : typeof evt.content === 'string' ? evt.content : ''
      if (text.trim()) finalOutput = text.trim()
      const usage = evt.usage as { inputTokens?: number; outputTokens?: number } | undefined
      if (usage) {
        if (typeof usage.inputTokens === 'number') inputTokens += usage.inputTokens
        if (typeof usage.outputTokens === 'number') outputTokens += usage.outputTokens
      }
    } else if (type === 'tool_call' || type === 'tool_result') {
      const toolName = String(evt.toolName ?? evt.name ?? 'unknown')
      const args = evt.args && typeof evt.args === 'object' && !Array.isArray(evt.args) ? (evt.args as Record<string, unknown>) : {}
      const ok = evt.ok !== false && !evt.error
      toolCalls.push({
        step: Math.max(1, steps),
        toolName,
        args,
        ok,
        error: typeof evt.error === 'string' ? evt.error : undefined,
      })
    }
  }

  if (!prompt && !finalOutput && toolCalls.length === 0) return undefined
  return {
    sessionPath: filePath,
    prompt,
    transcript: {
      finalOutput,
      toolCalls,
      steps: Math.max(steps, toolCalls.length > 0 ? 1 : 0),
      inputTokens,
      outputTokens,
      latencyMs: firstTs > 0 && lastTs >= firstTs ? lastTs - firstTs : 0,
    },
    hasToolErrors: toolCalls.some((c) => !c.ok),
  }
}
