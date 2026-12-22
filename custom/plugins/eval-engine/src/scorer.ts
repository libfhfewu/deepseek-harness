import { createHash } from 'node:crypto'
import type { EvalMetricsSummary, EvalTask, EvalTranscript, OutcomeScore, TaskEvalResult, ToolCallTrace } from './types.ts'

/** 规范化工具参数对象并生成稳定哈希，用于检测重复调用死循环。 */
export function hashToolCall(call: Pick<ToolCallTrace, 'toolName' | 'args'>): string {
  const keys = Object.keys(call.args).sort()
  const canonical: Record<string, unknown> = {}
  for (const key of keys) {
    canonical[key] = call.args[key]
  }
  const raw = `${call.toolName}:${JSON.stringify(canonical)}`
  return createHash('sha1').update(raw).digest('hex').slice(0, 12)
}

/**
 * 基于客观终态得分与执行轨迹计算单题五维评分。
 * - taskSuccess: 由业务校验器给出（0 / 1）
 * - toolAccuracy: 合法成功工具调用数 / 总调用数（无调用时按 1 计）
 * - loopDetected / duplicateCalls: 相同 (toolName, argsHash) 出现次数 > 1 视为重复调用；>= 2 次重复或连续重复判定死循环
 * - redundantSteps: max(0, steps - expectedSteps)
 * - tokens / latency: 直接汇总轨迹成本与延迟
 */
export function scoreTaskTranscript<TMeta>(
  task: EvalTask<TMeta>,
  transcript: EvalTranscript,
  outcome: OutcomeScore,
): TaskEvalResult {
  const toolTotal = transcript.toolCalls.length
  const toolOk = transcript.toolCalls.filter((call) => call.ok).length
  const toolAccuracy = toolTotal === 0 ? 1 : toolOk / toolTotal

  const seen = new Map<string, number>()
  let duplicateCalls = 0
  let consecutiveRepeat = false
  let prevHash = ''

  for (const call of transcript.toolCalls) {
    const hash = hashToolCall(call)
    const count = (seen.get(hash) ?? 0) + 1
    seen.set(hash, count)
    if (count > 1) duplicateCalls += 1
    if (hash === prevHash) consecutiveRepeat = true
    prevHash = hash
  }

  const loopDetected = consecutiveRepeat || duplicateCalls >= 2
  const redundantSteps = Math.max(0, transcript.steps - task.expectedSteps)

  return {
    taskId: task.id,
    domain: task.domain,
    split: task.split,
    passed: outcome.passed,
    reason: outcome.reason,
    toolTotal,
    toolOk,
    toolAccuracy,
    loopDetected,
    duplicateCalls,
    redundantSteps,
    steps: transcript.steps,
    inputTokens: transcript.inputTokens,
    outputTokens: transcript.outputTokens,
    cachedTokens: transcript.cachedTokens ?? 0,
    latencyMs: transcript.latencyMs,
    transcript,
  }
}

/** 汇总一组单题评测结果为五维指标向量。 */
export function summarizeEvalResults(results: readonly TaskEvalResult[]): EvalMetricsSummary {
  const totalTasks = results.length
  if (totalTasks === 0) {
    return {
      totalTasks: 0,
      passedTasks: 0,
      successRate: 0,
      toolAccuracy: 0,
      loopRate: 0,
      avgRedundantSteps: 0,
      avgSteps: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      avgTokensPerTask: 0,
      avgLatencyMs: 0,
    }
  }

  const passedTasks = results.filter((r) => r.passed).length
  const totalTools = results.reduce((sum, r) => sum + r.toolTotal, 0)
  const okTools = results.reduce((sum, r) => sum + r.toolOk, 0)
  const toolAccuracy = totalTools === 0 ? 1 : okTools / totalTools
  const loopTasks = results.filter((r) => r.loopDetected).length
  const totalRedundant = results.reduce((sum, r) => sum + r.redundantSteps, 0)
  const totalSteps = results.reduce((sum, r) => sum + r.steps, 0)
  const totalInputTokens = results.reduce((sum, r) => sum + r.inputTokens, 0)
  const totalOutputTokens = results.reduce((sum, r) => sum + r.outputTokens, 0)
  const totalLatencyMs = results.reduce((sum, r) => sum + r.latencyMs, 0)

  return {
    totalTasks,
    passedTasks,
    successRate: passedTasks / totalTasks,
    toolAccuracy,
    loopRate: loopTasks / totalTasks,
    avgRedundantSteps: totalRedundant / totalTasks,
    avgSteps: totalSteps / totalTasks,
    totalInputTokens,
    totalOutputTokens,
    avgTokensPerTask: (totalInputTokens + totalOutputTokens) / totalTasks,
    avgLatencyMs: totalLatencyMs / totalTasks,
  }
}
