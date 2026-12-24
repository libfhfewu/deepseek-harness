import type { EvalMetricsSummary, EvalRunDiff } from '../../eval-engine/src/types.ts'

/** 受控版本快照：仅允许修改 Prompt 片段、工具提示与程序性规则，禁止直接改代码。 */
export interface RsiVersionSnapshot {
  readonly versionId: string
  readonly domain: string
  readonly parentVersionId: string | null
  readonly status: 'baseline' | 'promoted' | 'rejected' | 'rolled_back'
  readonly promptPatch: string
  readonly toolHintPatch: string
  readonly rulesSummary: string
  readonly createdAt: number
  readonly metrics: EvalMetricsSummary | null
  readonly note: string
}

/** 失败样本反向归因生成的文本梯度（TextGrad 风格）。 */
export interface FailureGradient {
  readonly taskId: string
  readonly failureSignature: string
  readonly failedStep: number | null
  readonly target: 'memory_rule' | 'system_prompt' | 'tool_hint'
  readonly diagnosis: string
  readonly suggestedPatch: string
}

/** 候选进化补丁（GEPA 反思进化风格）。 */
export interface CandidatePatch {
  readonly candidateId: string
  readonly versionId: string
  readonly label: string
  readonly promptPatch: string
  readonly toolHintPatch: string
  readonly rulesDelta: ReadonlyArray<{ topicKey: string; content: string }>
  readonly reflectionsDelta: ReadonlyArray<{ failureSignature: string; rootCause: string; lessonRule: string }>
}

/** 隐藏验证集硬门禁约束配置。 */
export interface GatePolicy {
  /** 成功率至少提升幅度（默认 0，支持成功率持平但效率大幅提升）。 */
  readonly minSuccessDelta: number
  /** 成功率持平时要求死循环率/冗余步数至少下降比例（默认 0.15）。 */
  readonly minEfficiencyGainWhenTied: number
  /** 最大允许回退样本数（默认 0；净增益 >= 2 时可放宽至 1）。 */
  readonly maxRegressions: number
  /** 平均 Token 成本最大允许增幅（默认 0.20 = 20%）。 */
  readonly maxTokenIncreaseRatio: number
}

/** 门禁判定结果。 */
export interface GateDecision {
  readonly passed: boolean
  readonly reasons: readonly string[]
  readonly diff: EvalRunDiff
}

/** 单轮 RSI 迭代审计日志。 */
export interface RsiIterationRecord {
  readonly iterationId: string
  readonly domain: string
  readonly baseVersionId: string
  readonly selectedVersionId: string | null
  readonly outcome: 'promoted' | 'rejected'
  readonly gradients: readonly FailureGradient[]
  readonly candidates: ReadonlyArray<{
    readonly candidateId: string
    readonly versionId: string
    readonly label: string
    readonly summary: EvalMetricsSummary
    readonly gate: GateDecision
  }>
  readonly createdAt: number
}
