import { randomUUID } from 'node:crypto'
import { scoreTaskTranscript, summarizeEvalResults } from './scorer.ts'
import type { EvalStore } from './store.ts'
import type { EvalRunDiff, EvalRunRecord, EvalSplit, EvalTask, EvalTranscript, OutcomeScore } from './types.ts'

/** 离线评测执行器回调：输入评测题，返回完整执行轨迹。 */
export type EvalSolver<TMeta> = (task: EvalTask<TMeta>) => Promise<EvalTranscript> | EvalTranscript

/** 客观结果校验器回调：输入评测题与轨迹，返回 pass/fail 与原因。 */
export type EvalOutcomeScorer<TMeta> = (task: EvalTask<TMeta>, transcript: EvalTranscript) => Promise<OutcomeScore> | OutcomeScore

/**
 * 批量运行一组评测任务，输出五维轨迹汇总指标并可选落盘至 EvalStore。
 */
export async function runEvalSuite<TMeta>(options: {
  domain: string
  split: EvalSplit
  versionId: string
  tasks: readonly EvalTask<TMeta>[]
  solver: EvalSolver<TMeta>
  scorer: EvalOutcomeScorer<TMeta>
  store?: EvalStore
  runId?: string
}): Promise<EvalRunRecord> {
  const results = []
  for (const task of options.tasks) {
    const transcript = await options.solver(task)
    const outcome = await options.scorer(task, transcript)
    results.push(scoreTaskTranscript(task, transcript, outcome))
  }

  const record: EvalRunRecord = {
    runId: options.runId ?? `eval-${Date.now()}-${randomUUID().slice(0, 8)}`,
    domain: options.domain,
    split: options.split,
    versionId: options.versionId,
    createdAt: Date.now(),
    summary: summarizeEvalResults(results),
    results,
  }

  options.store?.saveRun(record)
  return record
}

/** 格式化单次评测报告为易读的终端 Markdown/文本摘要。 */
export function formatEvalReport(record: EvalRunRecord): string {
  const s = record.summary
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`
  const lines = [
    `# 评测报告：${record.domain} [${record.split}] (${record.versionId})`,
    `- Run ID: ${record.runId}`,
    `- 任务成功率: ${s.passedTasks}/${s.totalTasks} (${pct(s.successRate)})`,
    `- 工具准确率: ${pct(s.toolAccuracy)}`,
    `- 死循环率: ${pct(s.loopRate)}`,
    `- 平均冗余步数: ${s.avgRedundantSteps.toFixed(2)}（平均总步数 ${s.avgSteps.toFixed(2)}）`,
    `- 平均 Token 成本: ${s.avgTokensPerTask.toFixed(0)} / 题（总输入 ${s.totalInputTokens} / 总输出 ${s.totalOutputTokens}）`,
    `- 平均延迟: ${s.avgLatencyMs.toFixed(0)} ms`,
    '',
    '## 逐题明细',
    ...record.results.map(
      (r) =>
        `- [${r.passed ? 'PASS' : 'FAIL'}] ${r.taskId} | 工具 ${r.toolOk}/${r.toolTotal} | 步数 ${r.steps}${r.loopDetected ? ' [LOOP]' : ''} | ${r.reason}`,
    ),
  ]
  return lines.join('\n')
}

/** 格式化两次运行的回归对比摘要。 */
export function formatEvalDiff(diff: EvalRunDiff): string {
  const signedPct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`
  return [
    `# 版本回归对比：${diff.baselineVersion} -> ${diff.candidateVersion}`,
    `- 成功率变化: ${signedPct(diff.deltaSuccessRate)}`,
    `- 工具准确率变化: ${signedPct(diff.deltaToolAccuracy)}`,
    `- 死循环率变化: ${signedPct(diff.deltaLoopRate)}`,
    `- 平均冗余步数变化: ${diff.deltaAvgRedundantSteps >= 0 ? '+' : ''}${diff.deltaAvgRedundantSteps.toFixed(2)}`,
    `- 提升样本 (${diff.improvements.length}): ${diff.improvements.join(', ') || '无'}`,
    `- 回退样本 (${diff.regressions.length}): ${diff.regressions.join(', ') || '无'}`,
  ].join('\n')
}
