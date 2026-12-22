import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createEcommerceEvalDb } from '../../../benchmarks/text2sql/schema.ts'
import { scoreText2Sql } from '../../../benchmarks/text2sql/scorer.ts'
import { EvalStore, formatEvalDiff, formatEvalReport, runEvalSuite, type EvalTask } from '../src/index.ts'

interface SqlMeta {
  goldSql: string
}

const datasetPath = join(import.meta.dirname, '..', '..', '..', 'benchmarks', 'text2sql', 'dataset.json')
const rawDataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as {
  train: Array<{ id: string; question: string; goldSql: string; expectedSteps: number; tags: string[] }>
  hidden_val: Array<{ id: string; question: string; goldSql: string; expectedSteps: number; tags: string[] }>
}

const valTasks: EvalTask<SqlMeta>[] = rawDataset.hidden_val.map((item) => ({
  id: item.id,
  domain: 'text2sql',
  split: 'hidden_val',
  prompt: item.question,
  expectedSteps: item.expectedSteps,
  tags: item.tags,
  meta: { goldSql: item.goldSql },
}))

test('EvalEngine 完成五维打分、死循环检测、持久化与版本回归对比', async (t) => {
  const db = createEcommerceEvalDb()
  const store = new EvalStore(':memory:')
  t.after(() => {
    db.close()
    store.close()
  })

  // v0 基线：第 1 题答错且触发连续重复工具调用死循环，第 2 题通过
  const v0 = await runEvalSuite({
    domain: 'text2sql',
    split: 'hidden_val',
    versionId: 'v0',
    tasks: valTasks,
    store,
    solver: (task) => {
      if (task.id === 't2s-val-01') {
        return {
          finalOutput: 'SELECT 1',
          steps: 5,
          inputTokens: 400,
          outputTokens: 120,
          latencyMs: 900,
          toolCalls: [
            { step: 1, toolName: 'sql_query', args: { sql: 'SELECT 1' }, ok: true },
            { step: 2, toolName: 'sql_query', args: { sql: 'SELECT 1' }, ok: true },
            { step: 3, toolName: 'bad_tool', args: { x: 1 }, ok: false, error: '未知工具' },
          ],
        }
      }
      return {
        finalOutput: task.meta.goldSql,
        steps: task.expectedSteps,
        inputTokens: 300,
        outputTokens: 80,
        latencyMs: 400,
        toolCalls: [{ step: 1, toolName: 'sql_query', args: { sql: task.meta.goldSql }, ok: true }],
      }
    },
    scorer: (task, transcript) => scoreText2Sql(db, transcript.finalOutput, task.meta.goldSql),
  })

  assert.equal(v0.summary.passedTasks, valTasks.length - 1)
  assert.ok(v0.summary.loopRate > 0)
  assert.ok(v0.summary.toolAccuracy < 1)
  assert.ok(v0.summary.avgRedundantSteps > 0)

  const report = formatEvalReport(v0)
  assert.match(report, /评测报告：text2sql \[hidden_val\] \(v0\)/)
  assert.match(report, /\[LOOP\]/)

  // v1 候选：修好第 1 题且消除死循环，但故意让第 2 题发生回退（regression）
  const v1 = await runEvalSuite({
    domain: 'text2sql',
    split: 'hidden_val',
    versionId: 'v1',
    tasks: valTasks,
    store,
    solver: (task) => ({
      finalOutput: task.id === 't2s-val-02' ? 'SELECT 0' : task.meta.goldSql,
      steps: task.expectedSteps,
      inputTokens: 280,
      outputTokens: 70,
      latencyMs: 350,
      toolCalls: [{ step: 1, toolName: 'sql_query', args: { sql: task.meta.goldSql }, ok: true }],
    }),
    scorer: (task, transcript) => scoreText2Sql(db, transcript.finalOutput, task.meta.goldSql),
  })

  const runs = store.listRuns({ domain: 'text2sql', split: 'hidden_val' })
  assert.equal(runs.length, 2)

  const diff = store.diffRuns(v0.runId, v1.runId)
  assert.deepEqual(diff.improvements, ['t2s-val-01'])
  assert.deepEqual(diff.regressions, ['t2s-val-02'])
  assert.equal(diff.deltaSuccessRate, 0)
  assert.ok(diff.deltaLoopRate < 0)

  const diffText = formatEvalDiff(diff)
  assert.match(diffText, /提升样本 \(1\): t2s-val-01/)
  assert.match(diffText, /回退样本 \(1\): t2s-val-02/)
})
