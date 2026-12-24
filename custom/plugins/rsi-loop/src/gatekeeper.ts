import type { EvalRunDiff } from '../../eval-engine/src/types.ts'
import type { GateDecision, GatePolicy } from './types.ts'

export const DEFAULT_GATE_POLICY: GatePolicy = {
  minSuccessDelta: 0.0001,
  minEfficiencyGainWhenTied: 0.15,
  maxRegressions: 0,
  maxTokenIncreaseRatio: 0.2,
}

/**
 * 隐藏验证集硬门禁评估器（Gatekeeper）。
 * 只有同时满足：主指标提升（或持平且效率显著提升）、回退受控、死循环率不升、Token 增幅 <= 20% 时才允许晋升。
 */
export function evaluateGate(
  diff: EvalRunDiff,
  baselineAvgTokens: number,
  policy: Partial<GatePolicy> = {},
): GateDecision {
  const rules: GatePolicy = { ...DEFAULT_GATE_POLICY, ...policy }
  const reasons: string[] = []

  const successImproved = diff.deltaSuccessRate >= rules.minSuccessDelta
  const tied = Math.abs(diff.deltaSuccessRate) < rules.minSuccessDelta
  const efficiencyImproved =
    diff.deltaLoopRate <= -rules.minEfficiencyGainWhenTied ||
    diff.deltaAvgRedundantSteps <= -rules.minEfficiencyGainWhenTied

  if (!successImproved && !(tied && efficiencyImproved)) {
    reasons.push(
      `主指标未严格提升：Δ成功率=${(diff.deltaSuccessRate * 100).toFixed(1)}%，Δ死循环率=${(diff.deltaLoopRate * 100).toFixed(1)}%`,
    )
  }

  const netGain = diff.improvements.length - diff.regressions.length
  const regressionAllowed = netGain >= 2 ? Math.max(rules.maxRegressions, 1) : rules.maxRegressions
  if (diff.regressions.length > regressionAllowed) {
    reasons.push(`存在回退样本 (${diff.regressions.join(', ')})，超出允许上限 ${regressionAllowed}`)
  }

  if (diff.deltaLoopRate > 0.0001) {
    reasons.push(`死循环率上升 +${(diff.deltaLoopRate * 100).toFixed(1)}%`)
  }

  if (baselineAvgTokens > 0) {
    const tokenRatio = diff.deltaAvgTokens / baselineAvgTokens
    if (tokenRatio > rules.maxTokenIncreaseRatio) {
      reasons.push(
        `平均 Token 成本增幅 +${(tokenRatio * 100).toFixed(1)}% 超出上限 ${(rules.maxTokenIncreaseRatio * 100).toFixed(0)}%`,
      )
    }
  }

  const passed = reasons.length === 0
  if (passed) {
    reasons.push(
      `门禁通过：Δ成功率=${diff.deltaSuccessRate >= 0 ? '+' : ''}${(diff.deltaSuccessRate * 100).toFixed(1)}%，提升 ${diff.improvements.length} 题，回退 ${diff.regressions.length} 题`,
    )
  }

  return { passed, reasons, diff }
}
