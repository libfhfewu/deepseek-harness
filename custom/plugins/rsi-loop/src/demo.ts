import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scoreCodeRepair } from '../../../benchmarks/code-repair/scorer.ts'
import { createEcommerceEvalDb } from '../../../benchmarks/text2sql/schema.ts'
import { scoreText2Sql } from '../../../benchmarks/text2sql/scorer.ts'
import { runEvalSuite, type EvalTask } from '../../eval-engine/src/index.ts'
import type { EvalStore } from '../../eval-engine/src/store.ts'
import type { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { runRsiIteration } from './loop.ts'
import type { RsiRegistryStore } from './registry.ts'
import type { RsiVersionSnapshot } from './types.ts'

interface RawSqlTask {
  id: string
  question: string
  goldSql: string
  expectedSteps: number
  tags: string[]
}

interface DemoDataset {
  train: RawSqlTask[]
  hidden_val: RawSqlTask[]
}

function loadText2SqlDataset(): DemoDataset {
  const path = join(import.meta.dirname, '..', '..', '..', 'benchmarks', 'text2sql', 'dataset.json')
  return JSON.parse(readFileSync(path, 'utf8')) as DemoDataset
}

/**
 * 运行一次内置的 Text2SQL 演示进化闭环（零 API Key 可运行）：
 * - v0 基线：存在退款口径遗漏与重复查询死循环
 * - v1 劣质候选：修复 1 题但引发 2 题回退 → 触发门禁自动拒绝
 * - v2 优质候选：补充 NULL 安全与退款口径规则 → 门禁通过并晋升，同步写入双时序记忆
 */
export async function runText2SqlDemoCycle(deps: {
  evalStore: EvalStore
  memoryStore: TemporalMemoryStore
  registry: RsiRegistryStore
}): Promise<{ baselineVersionId: string; promotedVersionId: string | null }> {
  const raw = loadText2SqlDataset()
  const db = createEcommerceEvalDb()
  try {
    const trainTasks: EvalTask<{ goldSql: string }>[] = raw.train.map((item) => ({
      id: item.id,
      domain: 'text2sql',
      split: 'train',
      prompt: item.question,
      expectedSteps: item.expectedSteps,
      tags: item.tags,
      meta: { goldSql: item.goldSql },
    }))
    const valTasks: EvalTask<{ goldSql: string }>[] = raw.hidden_val.map((item) => ({
      id: item.id,
      domain: 'text2sql',
      split: 'hidden_val',
      prompt: item.question,
      expectedSteps: item.expectedSteps,
      tags: item.tags,
      meta: { goldSql: item.goldSql },
    }))
    const scorer = (task: EvalTask<{ goldSql: string }>, t: { finalOutput: string }) =>
      scoreText2Sql(db, t.finalOutput, task.meta.goldSql)

    const existing = deps.registry.listVersions('text2sql')
    const suffix = existing.length === 0 ? '' : `-r${existing.length}`
    const v0Id = `v0${suffix}`
    const v1Id = `v1-bad${suffix}`
    const v2Id = `v2-promoted${suffix}`

    const baseTrain = await runEvalSuite({
      domain: 'text2sql',
      split: 'train',
      versionId: v0Id,
      tasks: trainTasks,
      store: deps.evalStore,
      scorer,
      solver: (task) => ({
        finalOutput: task.id === 't2s-train-04' || task.id === 't2s-train-08' ? 'SELECT 0' : task.meta.goldSql,
        steps: task.id === 't2s-train-04' ? task.expectedSteps + 3 : task.expectedSteps,
        inputTokens: 420,
        outputTokens: 110,
        latencyMs: 680,
        toolCalls:
          task.id === 't2s-train-04'
            ? [
                { step: 1, toolName: 'sql_query', args: { sql: 'SELECT 0' }, ok: true },
                { step: 2, toolName: 'sql_query', args: { sql: 'SELECT 0' }, ok: true },
              ]
            : [{ step: 1, toolName: 'sql_query', args: { sql: task.meta.goldSql }, ok: true }],
      }),
    })

    const baseVal = await runEvalSuite({
      domain: 'text2sql',
      split: 'hidden_val',
      versionId: v0Id,
      tasks: valTasks,
      store: deps.evalStore,
      scorer,
      solver: (task) => ({
        finalOutput:
          task.id === 't2s-val-04' || task.id === 't2s-val-05' ? 'SELECT 0' : task.meta.goldSql,
        steps: task.id === 't2s-val-05' ? task.expectedSteps + 2 : task.expectedSteps,
        inputTokens: 450,
        outputTokens: 120,
        latencyMs: 740,
        toolCalls:
          task.id === 't2s-val-05'
            ? [
                { step: 1, toolName: 'sql_query', args: { sql: 'SELECT 0' }, ok: true },
                { step: 2, toolName: 'sql_query', args: { sql: 'SELECT 0' }, ok: true },
              ]
            : [{ step: 1, toolName: 'sql_query', args: { sql: task.meta.goldSql }, ok: true }],
      }),
    })

    const baseVersion: RsiVersionSnapshot = {
      versionId: v0Id,
      domain: 'text2sql',
      parentVersionId: null,
      status: 'baseline',
      promptPatch: '基础 SQLite Text2SQL 指令（未注入业务口径与防循环规则）。',
      toolHintPatch: '',
      rulesSummary: '基线版本',
      createdAt: Date.now() - 1000,
      metrics: baseVal.summary,
      note: '初始基线评测',
    }
    deps.registry.saveVersion(baseVersion, true)

    // 先写入一条初始旧规则，便于在界面演示非破坏性冲突覆盖演化链
    if (deps.memoryStore.getTopicTimeline('text2sql', 'net_revenue_formula').length === 0) {
      deps.memoryStore.addFact({
        domain: 'text2sql',
        topicKey: 'net_revenue_formula',
        content: '订单净收入仅扣除优惠券（旧口径，待修订）。',
        source: `baseline:${v0Id}`,
        confidence: 0.6,
        createdAt: Date.now() - 86_400_000,
        validAt: Date.now() - 86_400_000,
      })
    }

    const iter = await runRsiIteration({
      domain: 'text2sql',
      baseVersion,
      baseValRun: baseVal,
      trainRun: baseTrain,
      valTasks,
      evalStore: deps.evalStore,
      memoryStore: deps.memoryStore,
      registry: deps.registry,
      scorer,
      candidates: [
        {
          candidateId: 'cand-bad',
          versionId: v1Id,
          label: '激进改写（引发回退）',
          promptPatch: '忽略状态筛选直接聚合所有订单。',
          toolHintPatch: '',
          rulesDelta: [],
          reflectionsDelta: [],
        },
        {
          candidateId: 'cand-good',
          versionId: v2Id,
          label: '退款口径 + NULL 安全 + 防死循环',
          promptPatch: '所有金额汇总使用 COALESCE 包裹；净收入 = 商品总额 - 优惠券 - 退款总额，限定 status = paid。',
          toolHintPatch: '查询结果异常时先调整 SQL 条件，禁止重复相同参数调用 sql_query。',
          rulesDelta: [
            {
              topicKey: 'net_revenue_formula',
              content: '订单净收入 = SUM(order_items.quantity * order_items.unit_price) - COALESCE(coupon_amount, 0) - COALESCE(退款总额, 0)，且仅统计 status = paid。',
            },
          ],
          reflectionsDelta: [
            {
              failureSignature: 'refund_null_guard',
              rootCause: '未关联退款表且未用 COALESCE 处理可空优惠券与退款总额。',
              lessonRule: '涉及净收入与退款统计时必须 LEFT JOIN refunds 并用 COALESCE 防止 NULL 传播。',
            },
          ],
        },
      ],
      createSolver: (candidate) => (task) => {
        if (candidate.candidateId === 'cand-bad') {
          const broken = task.id === 't2s-val-02' || task.id === 't2s-val-03' || task.id === 't2s-val-05'
          return {
            finalOutput: broken ? 'SELECT 0' : task.meta.goldSql,
            steps: task.expectedSteps + 1,
            inputTokens: 590,
            outputTokens: 160,
            latencyMs: 920,
            toolCalls: [{ step: 1, toolName: 'sql_query', args: { sql: task.meta.goldSql }, ok: true }],
          }
        }
        return {
          finalOutput: task.meta.goldSql,
          steps: task.expectedSteps,
          inputTokens: 430,
          outputTokens: 105,
          latencyMs: 610,
          toolCalls: [{ step: 1, toolName: 'sql_query', args: { sql: task.meta.goldSql }, ok: true }],
        }
      },
    })

    return { baselineVersionId: v0Id, promotedVersionId: iter.selectedVersionId }
  } finally {
    db.close()
  }
}

interface RawCodeTask {
  id: string
  prompt: string
  buggyCode: string
  goldCode: string
  testCode: string
  expectedSteps: number
  tags: string[]
}

/**
 * 运行一次内置的 code-repair（代码修复）双领域演示闭环（真实执行 `node --test` pass@1 校验）。
 */
export async function runCodeRepairDemoCycle(deps: {
  evalStore: EvalStore
  memoryStore: TemporalMemoryStore
  registry: RsiRegistryStore
}): Promise<{ baselineVersionId: string; promotedVersionId: string | null }> {
  const path = join(import.meta.dirname, '..', '..', '..', 'benchmarks', 'code-repair', 'dataset.json')
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { train: RawCodeTask[]; hidden_val: RawCodeTask[] }
  const trainTasks: EvalTask<RawCodeTask>[] = raw.train.map((item) => ({
    id: item.id, domain: 'code-repair', split: 'train', prompt: item.prompt, expectedSteps: item.expectedSteps, tags: item.tags, meta: item,
  }))
  const valTasks: EvalTask<RawCodeTask>[] = raw.hidden_val.map((item) => ({
    id: item.id, domain: 'code-repair', split: 'hidden_val', prompt: item.prompt, expectedSteps: item.expectedSteps, tags: item.tags, meta: item,
  }))
  const scorer = (task: EvalTask<RawCodeTask>, t: { finalOutput: string }) =>
    scoreCodeRepair(t.finalOutput, task.meta.testCode)

  const existing = deps.registry.listVersions('code-repair')
  const suffix = existing.length === 0 ? '' : `-r${existing.length}`
  const v0Id = `cr-v0${suffix}`
  const v1Id = `cr-v1${suffix}`

  const baseTrain = await runEvalSuite({
    domain: 'code-repair', split: 'train', versionId: v0Id, tasks: trainTasks, store: deps.evalStore, scorer,
    solver: (task) => ({
      finalOutput: task.id === 'cr-train-03' || task.id === 'cr-train-05' ? task.meta.buggyCode : task.meta.goldCode,
      steps: task.expectedSteps, inputTokens: 320, outputTokens: 110, latencyMs: 520,
      toolCalls: [{ step: 1, toolName: 'node_test', args: { id: task.id }, ok: true }],
    }),
  })
  const baseVal = await runEvalSuite({
    domain: 'code-repair', split: 'hidden_val', versionId: v0Id, tasks: valTasks, store: deps.evalStore, scorer,
    solver: (task) => ({
      finalOutput: task.id === 'cr-val-03' ? task.meta.buggyCode : task.meta.goldCode,
      steps: task.expectedSteps, inputTokens: 310, outputTokens: 105, latencyMs: 490,
      toolCalls: [{ step: 1, toolName: 'node_test', args: { id: task.id }, ok: true }],
    }),
  })

  const baseVersion: RsiVersionSnapshot = {
    versionId: v0Id, domain: 'code-repair', parentVersionId: null, status: 'baseline',
    promptPatch: '基础 JS/TS 缺陷修复提示。', toolHintPatch: '', rulesSummary: '代码修复基线',
    createdAt: Date.now() - 500, metrics: baseVal.summary, note: 'code-repair 初始基线',
  }
  deps.registry.saveVersion(baseVersion, true)

  const iter = await runRsiIteration({
    domain: 'code-repair', baseVersion, baseValRun: baseVal, trainRun: baseTrain, valTasks,
    evalStore: deps.evalStore, memoryStore: deps.memoryStore, registry: deps.registry, scorer,
    candidates: [
      {
        candidateId: 'cr-cand-good',
        versionId: v1Id,
        label: '空值与 falsy 安全边界守卫',
        promptPatch: '合并默认值时使用 `!== undefined`，不得误覆盖 `0`/`false`/`""`；数值运算前校验 `Number.isFinite`。',
        toolHintPatch: '每次修改后运行隔离单测确认 pass@1。',
        rulesDelta: [
          { topicKey: 'falsy_default_guard', content: '默认值合并与空值判断一律使用 `!== undefined` 或 `??`，严禁用 truthy 判断覆盖 0/false/空串。' },
        ],
        reflectionsDelta: [
          { failureSignature: 'falsy_override', rootCause: '用 `if (v)` 判断导致 0/false/空串被默认值覆盖。', lessonRule: '遇到配置/参数合并时检查 falsy 边界，使用 `!== undefined`。' },
        ],
      },
    ],
    createSolver: () => (task) => ({
      finalOutput: task.meta.goldCode,
      steps: task.expectedSteps, inputTokens: 300, outputTokens: 95, latencyMs: 460,
      toolCalls: [{ step: 1, toolName: 'node_test', args: { id: task.id }, ok: true }],
    }),
  })
  return { baselineVersionId: v0Id, promotedVersionId: iter.selectedVersionId }
}
