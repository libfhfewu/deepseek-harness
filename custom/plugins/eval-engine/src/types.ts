/** 评测数据集切分：train 供 RSI 归因进化，hidden_val 仅用于门禁验收。 */
export type EvalSplit = 'train' | 'hidden_val'

/** 单次工具调用轨迹记录。 */
export interface ToolCallTrace {
  readonly step: number
  readonly toolName: string
  readonly args: Record<string, unknown>
  /** 调用是否合法且执行成功（无参数错误/异常/未知工具）。 */
  readonly ok: boolean
  readonly error?: string
  readonly durationMs?: number
}

/** 单题 Agent 执行完整轨迹（Inspect AI Transcript）。 */
export interface EvalTranscript {
  /** 模型最终输出的答案或 SQL/补丁文本。 */
  readonly finalOutput: string
  /** 顺序记录的全部工具调用。 */
  readonly toolCalls: readonly ToolCallTrace[]
  /** 总推理/执行步数。 */
  readonly steps: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cachedTokens?: number
  readonly latencyMs: number
}

/** 通用评测任务定义。 */
export interface EvalTask<TMeta = Record<string, unknown>> {
  readonly id: string
  readonly domain: string
  readonly split: EvalSplit
  readonly prompt: string
  readonly expectedSteps: number
  readonly tags?: readonly string[]
  readonly meta: TMeta
}

/** 客观结果校验器输出。 */
export interface OutcomeScore {
  readonly passed: boolean
  readonly reason: string
}

/** 单题五维评测结果。 */
export interface TaskEvalResult {
  readonly taskId: string
  readonly domain: string
  readonly split: EvalSplit
  readonly passed: boolean
  readonly reason: string
  readonly toolTotal: number
  readonly toolOk: number
  readonly toolAccuracy: number
  readonly loopDetected: boolean
  readonly duplicateCalls: number
  readonly redundantSteps: number
  readonly steps: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cachedTokens: number
  readonly latencyMs: number
  readonly transcript: EvalTranscript
}

/** 单次跑批的五维汇总指标。 */
export interface EvalMetricsSummary {
  readonly totalTasks: number
  readonly passedTasks: number
  readonly successRate: number
  readonly toolAccuracy: number
  readonly loopRate: number
  readonly avgRedundantSteps: number
  readonly avgSteps: number
  readonly totalInputTokens: number
  readonly totalOutputTokens: number
  readonly avgTokensPerTask: number
  readonly avgLatencyMs: number
}

/** 持久化在 eval.sqlite 中的单次评测运行记录。 */
export interface EvalRunRecord {
  readonly runId: string
  readonly domain: string
  readonly split: EvalSplit
  readonly versionId: string
  readonly createdAt: number
  readonly summary: EvalMetricsSummary
  readonly results: readonly TaskEvalResult[]
}

/** 两次评测 run 之间的逐题与指标对比结果。 */
export interface EvalRunDiff {
  readonly baselineRunId: string
  readonly candidateRunId: string
  readonly baselineVersion: string
  readonly candidateVersion: string
  readonly deltaSuccessRate: number
  readonly deltaToolAccuracy: number
  readonly deltaLoopRate: number
  readonly deltaAvgRedundantSteps: number
  readonly deltaAvgTokens: number
  readonly improvements: readonly string[]
  readonly regressions: readonly string[]
  readonly unchangedPass: readonly string[]
  readonly unchangedFail: readonly string[]
}
