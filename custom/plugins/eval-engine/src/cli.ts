import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createEcommerceEvalDb } from '../../../benchmarks/text2sql/schema.ts'
import { scoreText2Sql } from '../../../benchmarks/text2sql/scorer.ts'
import { EvalStore, formatEvalReport, runEvalSuite, type EvalSplit, type EvalTask } from './index.ts'

/**
 * Text2SQL 评测底座烟雾运行脚本：验证标准 SQL 基线闭环并打印五维评测报告。
 * 用法：node --import tsx/esm custom/plugins/eval-engine/src/cli.ts [train|hidden_val]
 */
const splitArg = (process.argv[2] === 'train' ? 'train' : 'hidden_val') as EvalSplit
const datasetPath = join(import.meta.dirname, '..', '..', '..', 'benchmarks', 'text2sql', 'dataset.json')
const raw = JSON.parse(readFileSync(datasetPath, 'utf8')) as Record<
  EvalSplit,
  Array<{ id: string; question: string; goldSql: string; expectedSteps: number; tags: string[] }>
>

const tasks: EvalTask<{ goldSql: string }>[] = raw[splitArg].map((item) => ({
  id: item.id,
  domain: 'text2sql',
  split: splitArg,
  prompt: item.question,
  expectedSteps: item.expectedSteps,
  tags: item.tags,
  meta: { goldSql: item.goldSql },
}))

const db = createEcommerceEvalDb()
const store = new EvalStore(':memory:')
try {
  const record = await runEvalSuite({
    domain: 'text2sql',
    split: splitArg,
    versionId: 'v0-oracle-smoke',
    tasks,
    store,
    solver: (task) => ({
      finalOutput: task.meta.goldSql,
      steps: task.expectedSteps,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 0,
      toolCalls: [{ step: 1, toolName: 'sql_query', args: { sql: task.meta.goldSql }, ok: true }],
    }),
    scorer: (task, transcript) => scoreText2Sql(db, transcript.finalOutput, task.meta.goldSql),
  })
  console.log(formatEvalReport(record))
} finally {
  db.close()
  store.close()
}
