import { randomUUID } from 'node:crypto'
import { runEvalSuite, type EvalOutcomeScorer, type EvalSolver } from '../../eval-engine/src/runner.ts'
import type { EvalStore } from '../../eval-engine/src/store.ts'
import type { EvalRunRecord, EvalTask } from '../../eval-engine/src/types.ts'
import type { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { evaluateGate } from './gatekeeper.ts'
import type { RsiRegistryStore } from './registry.ts'
import type { CandidatePatch, FailureGradient, GatePolicy, RsiIterationRecord, RsiVersionSnapshot } from './types.ts'

/**
 * 基于 Train 集失败/高冗余轨迹生成结构化文本梯度（TextGrad 风格）。
 * 严格只读取 train 集轨迹，绝不触碰 hidden_val。
 */
export function reflectTrainFailures(trainRun: EvalRunRecord): FailureGradient[] {
  const gradients: FailureGradient[] = []
  for (const result of trainRun.results) {
    if (result.split !== 'train') continue
    if (result.passed && !result.loopDetected && result.redundantSteps <= 1) continue

    if (result.loopDetected) {
      gradients.push({
        taskId: result.taskId,
        failureSignature: 'tool_loop',
        failedStep: result.steps,
        target: 'tool_hint',
        diagnosis: `连续或重复调用相同工具参数（duplicateCalls=${result.duplicateCalls}）`,
        suggestedPatch: '调用 sql_query 前先核对表名与字段，若结果不符合预期须修改查询条件，禁止原样重试。',
      })
      continue
    }

    if (result.toolAccuracy < 1) {
      gradients.push({
        taskId: result.taskId,
        failureSignature: 'tool_misuse',
        failedStep: result.steps,
        target: 'tool_hint',
        diagnosis: `存在非法或报错的工具调用（toolOk=${result.toolOk}/${result.toolTotal}）`,
        suggestedPatch: '仅使用已声明工具名与只读 SELECT/WITH 语句，避免触发语法或权限错误。',
      })
      continue
    }

    gradients.push({
      taskId: result.taskId,
      failureSignature: /NULL|行|不一致|失败/i.test(result.reason) ? 'sql_semantic_error' : 'task_failure',
      failedStep: result.steps,
      target: 'memory_rule',
      diagnosis: result.reason,
      suggestedPatch: '涉及可空金额字段使用 COALESCE 包裹，涉及净收入需扣除退款并限定 status = \'paid\'。',
    })
  }
  return gradients
}

/**
 * 运行一轮受控 RSI 闭环：
 * 1. 基于当前生效版本与 Train 失败轨迹生成文本梯度；
 * 2. 接收候选补丁列表；
 * 3. 在 Hidden Val 隐藏验证集上逐一跑回归评测并通过硬门禁判定；
 * 4. 最优通过候选晋升为新版本并同步写入双时序记忆；否则全部拒绝并保持基线版本。
 */
export async function runRsiIteration<TMeta>(options: {
  domain: string
  baseVersion: RsiVersionSnapshot
  baseValRun: EvalRunRecord
  trainRun: EvalRunRecord
  valTasks: readonly EvalTask<TMeta>[]
  candidates: readonly CandidatePatch[]
  createSolver: (candidate: CandidatePatch) => EvalSolver<TMeta>
  scorer: EvalOutcomeScorer<TMeta>
  evalStore: EvalStore
  memoryStore: TemporalMemoryStore
  registry: RsiRegistryStore
  policy?: Partial<GatePolicy>
}): Promise<RsiIterationRecord> {
  const gradients = reflectTrainFailures(options.trainRun)
  const evaluated: Array<{
    candidate: CandidatePatch
    run: EvalRunRecord
    gate: ReturnType<typeof evaluateGate>
  }> = []

  for (const candidate of options.candidates) {
    const run = await runEvalSuite({
      domain: options.domain,
      split: 'hidden_val',
      versionId: candidate.versionId,
      tasks: options.valTasks,
      solver: options.createSolver(candidate),
      scorer: options.scorer,
      store: options.evalStore,
    })
    const diff = options.evalStore.diffRuns(options.baseValRun.runId, run.runId)
    const gate = evaluateGate(diff, options.baseValRun.summary.avgTokensPerTask, options.policy)
    evaluated.push({ candidate, run, gate })
  }

  // 在通过门禁的候选中按成功率优先、死循环率与平均 Token 次优选择赢家
  const winners = evaluated
    .filter((item) => item.gate.passed)
    .sort((a, b) => {
      if (b.run.summary.successRate !== a.run.summary.successRate) {
        return b.run.summary.successRate - a.run.summary.successRate
      }
      if (a.run.summary.loopRate !== b.run.summary.loopRate) {
        return a.run.summary.loopRate - b.run.summary.loopRate
      }
      return a.run.summary.avgTokensPerTask - b.run.summary.avgTokensPerTask
    })

  const winner = winners[0] ?? null
  const now = Date.now()

  for (const item of evaluated) {
    const isWinner = winner?.candidate.versionId === item.candidate.versionId
    options.registry.saveVersion(
      {
        versionId: item.candidate.versionId,
        domain: options.domain,
        parentVersionId: options.baseVersion.versionId,
        status: isWinner ? 'promoted' : 'rejected',
        promptPatch: item.candidate.promptPatch,
        toolHintPatch: item.candidate.toolHintPatch,
        rulesSummary: item.candidate.label,
        metrics: item.run.summary,
        note: item.gate.reasons.join('；'),
        createdAt: now,
      },
      isWinner,
    )
  }

  if (winner) {
    for (const rule of winner.candidate.rulesDelta) {
      options.memoryStore.addFact({
        domain: options.domain,
        topicKey: rule.topicKey,
        content: rule.content,
        source: `rsi:${winner.candidate.versionId}`,
        confidence: 0.85,
        createdAt: now,
        validAt: now,
      })
    }
    for (const refl of winner.candidate.reflectionsDelta) {
      options.memoryStore.recordReflection({
        domain: options.domain,
        failureSignature: refl.failureSignature,
        rootCause: refl.rootCause,
        lessonRule: refl.lessonRule,
        confidence: 0.85,
        createdAt: now,
      })
    }
  }

  const record: RsiIterationRecord = {
    iterationId: `rsi-${now}-${randomUUID().slice(0, 6)}`,
    domain: options.domain,
    baseVersionId: options.baseVersion.versionId,
    selectedVersionId: winner ? winner.candidate.versionId : null,
    outcome: winner ? 'promoted' : 'rejected',
    gradients,
    candidates: evaluated.map((item) => ({
      candidateId: item.candidate.candidateId,
      versionId: item.candidate.versionId,
      label: item.candidate.label,
      summary: item.run.summary,
      gate: item.gate,
    })),
    createdAt: now,
  }

  options.registry.saveIteration(record)
  return record
}
