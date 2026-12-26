import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scoreCodeRepair } from '../../../benchmarks/code-repair/scorer.ts'
import { createEcommerceEvalDb, ECOMMERCE_SCHEMA_PROMPT } from '../../../benchmarks/text2sql/schema.ts'
import { scoreText2Sql } from '../../../benchmarks/text2sql/scorer.ts'
import { runEvalSuite, type EvalRunRecord, type EvalTask, type EvalTranscript } from '../../eval-engine/src/index.ts'
import type { EvalStore } from '../../eval-engine/src/store.ts'
import type { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { runRsiIteration } from './loop.ts'
import type { RsiRegistryStore } from './registry.ts'
import type { CandidatePatch, RsiIterationRecord, RsiVersionSnapshot } from './types.ts'

/** 流式模型响应分片最小结构。 */
export interface LlmStreamChunk {
  readonly type: string
  readonly text?: string
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number }
}

/**
 * 聚合流式模型响应，仅累加 `type === 'text-delta'` 的增量文本，
 * 避免供应商结束帧重复携带全文导致输出拼接翻倍。
 */
export async function collectLlmStream(
  stream: AsyncIterable<LlmStreamChunk>,
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  let text = ''
  let inputTokens = 0
  let outputTokens = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text
    }
    if (chunk.usage) {
      if (typeof chunk.usage.inputTokens === 'number') inputTokens = chunk.usage.inputTokens
      if (typeof chunk.usage.outputTokens === 'number') outputTokens = chunk.usage.outputTokens
    }
  }
  return { text, inputTokens, outputTokens }
}

/** 真实 LLM 调用结果（用于汇总真实 Token 成本与延迟）。 */
export interface RsiLlmResponse {
  readonly text: string
  readonly inputTokens: number
  readonly outputTokens: number
  readonly latencyMs: number
}

/** 宿主注入的统一对话模型调用函数。 */
export type RsiLlmCaller = (input: {
  system: string
  user: string
  maxTokens?: number
  signal?: AbortSignal
}) => Promise<RsiLlmResponse>

interface RawSqlTask {
  id: string
  question: string
  goldSql: string
  expectedSteps: number
  tags: string[]
}

interface SqlDataset {
  train: RawSqlTask[]
  hidden_val: RawSqlTask[]
}

/** 剥离模型输出中的 Markdown 代码围栏，提取纯净 JSON 文本。 */
function extractJsonBlock(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) return fenced[1].trim()
  const firstBrace = raw.indexOf('{')
  const lastBrace = raw.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return raw.slice(firstBrace, lastBrace + 1)
  }
  return raw.trim()
}

/** 解析并校验 LLM 生成的候选补丁 JSON。 */
export function parseProposedCandidates(
  rawText: string,
  versionPrefix: string,
  maxCandidates = 2,
): CandidatePatch[] {
  const cleaned = extractJsonBlock(rawText)
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch (error) {
    throw new Error(`反思提案输出不是合法 JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('反思提案 JSON 顶层必须是对象')
  }
  const list = (parsed as { candidates?: unknown }).candidates
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('反思提案缺少非空 candidates 数组')
  }

  return list.slice(0, Math.max(1, maxCandidates)).map((item, index) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : `候选补丁 ${index + 1}`
    const promptPatch = typeof obj.promptPatch === 'string' ? obj.promptPatch.trim() : ''
    const toolHintPatch = typeof obj.toolHintPatch === 'string' ? obj.toolHintPatch.trim() : ''
    const rulesDelta = Array.isArray(obj.rulesDelta)
      ? obj.rulesDelta
          .filter((r): r is { topicKey: string; content: string } => {
            if (!r || typeof r !== 'object') return false
            const row = r as Record<string, unknown>
            return typeof row.topicKey === 'string' && Boolean(row.topicKey.trim()) && typeof row.content === 'string' && Boolean(row.content.trim())
          })
          .map((r) => ({ topicKey: r.topicKey.trim(), content: r.content.trim() }))
      : []
    const reflectionsDelta = Array.isArray(obj.reflectionsDelta)
      ? obj.reflectionsDelta
          .filter((r): r is { failureSignature: string; rootCause: string; lessonRule: string } => {
            if (!r || typeof r !== 'object') return false
            const row = r as Record<string, unknown>
            return (
              typeof row.failureSignature === 'string' &&
              Boolean(row.failureSignature.trim()) &&
              typeof row.rootCause === 'string' &&
              typeof row.lessonRule === 'string' &&
              Boolean(row.lessonRule.trim())
            )
          })
          .map((r) => ({
            failureSignature: r.failureSignature.trim(),
            rootCause: r.rootCause.trim(),
            lessonRule: r.lessonRule.trim(),
          }))
      : []

    return {
      candidateId: `cand-${index + 1}`,
      versionId: `${versionPrefix}-c${index + 1}`,
      label,
      promptPatch,
      toolHintPatch,
      rulesDelta,
      reflectionsDelta,
    }
  })
}

function loadText2SqlDataset(): SqlDataset {
  const path = join(import.meta.dirname, '..', '..', '..', 'benchmarks', 'text2sql', 'dataset.json')
  return JSON.parse(readFileSync(path, 'utf8')) as SqlDataset
}

function buildSqlSystemPrompt(options: {
  promptPatch: string
  toolHintPatch: string
  memoryContext: string
  extraRules: ReadonlyArray<{ topicKey: string; content: string }>
}): string {
  const parts = [
    '你是一个严谨的 SQLite Text2SQL 专家。请只输出一条可执行的只读 SELECT/WITH SQL 语句，不要解释。',
    ECOMMERCE_SCHEMA_PROMPT,
  ]
  if (options.promptPatch.trim()) {
    parts.push(`系统策略补充：\n${options.promptPatch.trim()}`)
  }
  if (options.toolHintPatch.trim()) {
    parts.push(`工具使用提示：\n${options.toolHintPatch.trim()}`)
  }
  if (options.memoryContext.trim()) {
    parts.push(options.memoryContext.trim())
  }
  if (options.extraRules.length > 0) {
    parts.push(
      '候选业务规则：\n' + options.extraRules.map((r) => `- [${r.topicKey}] ${r.content}`).join('\n'),
    )
  }
  return parts.join('\n\n')
}

/** 构造调用真实 LLM 生成 SQL 并在内存 SQLite 验证的 Solver。 */
function createRealSqlSolver(
  callLlm: RsiLlmCaller,
  memoryStore: TemporalMemoryStore,
  db: ReturnType<typeof createEcommerceEvalDb>,
  patch: {
    promptPatch: string
    toolHintPatch: string
    extraRules?: ReadonlyArray<{ topicKey: string; content: string }>
  },
) {
  return async (task: EvalTask<{ goldSql: string }>): Promise<EvalTranscript> => {
    const memoryContext = memoryStore.buildPreStepContext(task.prompt, { domain: 'text2sql', topK: 3 })
    const system = buildSqlSystemPrompt({
      promptPatch: patch.promptPatch,
      toolHintPatch: patch.toolHintPatch,
      memoryContext,
      extraRules: patch.extraRules ?? [],
    })
    const resp = await callLlm({
      system,
      user: `问题：${task.prompt}\n只输出一条 SQLite SQL：`,
      maxTokens: 320,
    })
    const sqlText = resp.text.replace(/```sql\s*|```/gi, '').trim().replace(/;+\s*$/, '')
    const check = scoreText2Sql(db, sqlText, task.meta.goldSql)
    return {
      finalOutput: sqlText,
      steps: 1,
      inputTokens: resp.inputTokens,
      outputTokens: resp.outputTokens,
      latencyMs: resp.latencyMs,
      toolCalls: [
        {
          step: 1,
          toolName: 'sql_query',
          args: { sql: sqlText },
          ok: check.passed,
          error: check.passed ? undefined : check.reason,
          durationMs: resp.latencyMs,
        },
      ],
    }
  }
}

/** 基于 Train 失败轨迹（严禁触碰 Hidden Val）调用真实 LLM 生成候选补丁。 */
async function proposeCandidatesFromTrain(
  callLlm: RsiLlmCaller,
  trainRun: EvalRunRecord,
  baseVersion: RsiVersionSnapshot,
  versionPrefix: string,
  maxCandidates = 2,
): Promise<CandidatePatch[]> {
  const failures = trainRun.results.filter((r) => r.split === 'train' && !r.passed)
  const sampleText = failures
    .slice(0, 6)
    .map(
      (f) =>
        `- 题目ID: ${f.taskId}\n  失败原因: ${f.reason}\n  模型SQL: ${f.transcript.finalOutput.slice(0, 300)}`,
    )
    .join('\n')

  const system = [
    '你是 RSI 自我改进系统的归因与提案器（TextGrad + GEPA）。',
    '请仅根据给定的 Train 失败样本，提出可泛化的 System Prompt 补充、工具提示和业务规则候选，禁止硬编码具体答案或数字。',
    '严格输出如下 JSON 格式，不要输出其他解释：',
    JSON.stringify({
      candidates: [
        {
          label: '简短方案标题',
          promptPatch: '补充到 System Prompt 的通用策略',
          toolHintPatch: '工具调用注意事项',
          rulesDelta: [{ topicKey: 'rule_key', content: '通用业务规则' }],
          reflectionsDelta: [{ failureSignature: 'error_tag', rootCause: '原因', lessonRule: '纠正规则' }],
        },
      ],
    }),
  ].join('\n\n')

  const user = [
    `当前基线版本: ${baseVersion.versionId}`,
    `当前 promptPatch: ${baseVersion.promptPatch || '（空）'}`,
    `Train 成功率: ${(trainRun.summary.successRate * 100).toFixed(1)}% (${trainRun.summary.passedTasks}/${trainRun.summary.totalTasks})`,
    `Train 失败样本：\n${sampleText || '（无失败样本，请尝试精简提示降低冗余与 Token）'}`,
    `请生成 ${maxCandidates} 个互补候选方案。`,
  ].join('\n\n')

  const resp = await callLlm({ system, user, maxTokens: 900 })
  return parseProposedCandidates(resp.text, versionPrefix, maxCandidates)
}

export interface RealRsiCycleResult {
  readonly status: 'completed' | 'already_optimal'
  readonly baselineVersionId: string
  readonly promotedVersionId: string | null
  readonly iteration: RsiIterationRecord | null
  readonly message: string
}

/**
 * 运行一轮接入真实对话模型的 Text2SQL RSI 闭环：
 * Train 基线评估 → 仅基于 Train 失败样本反思提案 → Hidden Val 客观门禁验收 → 晋升或自动回滚。
 */
export async function runRealText2SqlRsiCycle(deps: {
  callLlm: RsiLlmCaller
  evalStore: EvalStore
  memoryStore: TemporalMemoryStore
  registry: RsiRegistryStore
  maxCandidates?: number
}): Promise<RealRsiCycleResult> {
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

    const existingCount = deps.registry.listVersions('text2sql').length
    const prefix = `real-v${existingCount + 1}`

    const currentActive = deps.registry.getActiveVersion('text2sql')
    const basePromptPatch = currentActive?.promptPatch ?? ''
    const baseToolHint = currentActive?.toolHintPatch ?? ''

    const baseSolver = createRealSqlSolver(deps.callLlm, deps.memoryStore, db, {
      promptPatch: basePromptPatch,
      toolHintPatch: baseToolHint,
    })

    const baseTrain = await runEvalSuite({
      domain: 'text2sql',
      split: 'train',
      versionId: `${prefix}-base`,
      tasks: trainTasks,
      store: deps.evalStore,
      solver: baseSolver,
      scorer,
    })

    const baseVal = await runEvalSuite({
      domain: 'text2sql',
      split: 'hidden_val',
      versionId: `${prefix}-base`,
      tasks: valTasks,
      store: deps.evalStore,
      solver: baseSolver,
      scorer,
    })

    const baseVersion: RsiVersionSnapshot = {
      versionId: `${prefix}-base`,
      domain: 'text2sql',
      parentVersionId: currentActive?.versionId ?? null,
      status: 'baseline',
      promptPatch: basePromptPatch,
      toolHintPatch: baseToolHint,
      rulesSummary: '真实 LLM 基线评测',
      createdAt: Date.now(),
      metrics: baseVal.summary,
      note: `真实模型基线：Train ${baseTrain.summary.passedTasks}/${baseTrain.summary.totalTasks}，Hidden Val ${baseVal.summary.passedTasks}/${baseVal.summary.totalTasks}`,
    }
    deps.registry.saveVersion(baseVersion, true)

    if (baseTrain.summary.passedTasks === baseTrain.summary.totalTasks && baseVal.summary.passedTasks === baseVal.summary.totalTasks) {
      return {
        status: 'already_optimal',
        baselineVersionId: baseVersion.versionId,
        promotedVersionId: baseVersion.versionId,
        iteration: null,
        message: '当前真实模型已在 Train 与 Hidden Val 全部通过，无需触发反思改写。',
      }
    }

    const candidates = await proposeCandidatesFromTrain(
      deps.callLlm,
      baseTrain,
      baseVersion,
      prefix,
      deps.maxCandidates ?? 2,
    )

    const iteration = await runRsiIteration({
      domain: 'text2sql',
      baseVersion,
      baseValRun: baseVal,
      trainRun: baseTrain,
      valTasks,
      candidates,
      evalStore: deps.evalStore,
      memoryStore: deps.memoryStore,
      registry: deps.registry,
      scorer,
      createSolver: (candidate) =>
        createRealSqlSolver(deps.callLlm, deps.memoryStore, db, {
          promptPatch: candidate.promptPatch || basePromptPatch,
          toolHintPatch: candidate.toolHintPatch || baseToolHint,
          extraRules: candidate.rulesDelta,
        }),
    })

    return {
      status: 'completed',
      baselineVersionId: baseVersion.versionId,
      promotedVersionId: iteration.selectedVersionId,
      iteration,
      message: iteration.selectedVersionId
        ? `门禁通过，已晋升真实模型新版本 ${iteration.selectedVersionId}`
        : `所有候选未通过 Hidden Val 门禁，已自动保持基线 ${baseVersion.versionId}`,
    }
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
 * 运行一轮接入真实对话模型的 code-repair（pass@1）RSI 闭环：
 * 严格隔离 hidden_val，仅用 train 失败样本反思提案并在 hidden_val 客观跑断言门禁。
 */
export async function runRealCodeRepairRsiCycle(deps: {
  callLlm: RsiLlmCaller
  evalStore: EvalStore
  memoryStore: TemporalMemoryStore
  registry: RsiRegistryStore
  maxCandidates?: number
}): Promise<RealRsiCycleResult> {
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

  const existingCount = deps.registry.listVersions('code-repair').length
  const prefix = `cr-real-v${existingCount + 1}`
  const currentActive = deps.registry.getActiveVersion('code-repair')
  const basePromptPatch = currentActive?.promptPatch ?? ''
  const baseToolHint = currentActive?.toolHintPatch ?? ''

  const makeSolver = (promptPatch: string, toolHintPatch: string, extraRules: ReadonlyArray<{ topicKey: string; content: string }> = []) =>
    async (task: EvalTask<RawCodeTask>): Promise<EvalTranscript> => {
      const memCtx = deps.memoryStore.buildPreStepContext(task.prompt, { domain: 'code-repair', topK: 3 })
      const system = [
        '你是严谨的 JavaScript/TypeScript 缺陷修复专家。只输出修复后的完整 ESM 模块代码，不要解释。',
        promptPatch ? `策略补充：\n${promptPatch}` : '',
        toolHintPatch ? `工具提示：\n${toolHintPatch}` : '',
        memCtx,
        extraRules.length ? '候选规则：\n' + extraRules.map((r) => `- [${r.topicKey}] ${r.content}`).join('\n') : '',
      ].filter(Boolean).join('\n\n')
      const resp = await deps.callLlm({
        system,
        user: `任务：${task.prompt}\n\n缺陷代码：\n\`\`\`js\n${task.meta.buggyCode}\n\`\`\`\n请只输出修复后的代码：`,
        maxTokens: 500,
      })
      const check = await scoreCodeRepair(resp.text, task.meta.testCode)
      return {
        finalOutput: resp.text,
        steps: 1,
        inputTokens: resp.inputTokens,
        outputTokens: resp.outputTokens,
        latencyMs: resp.latencyMs,
        toolCalls: [{ step: 1, toolName: 'node_test', args: { id: task.id }, ok: check.passed, error: check.passed ? undefined : check.reason }],
      }
    }

  const baseSolver = makeSolver(basePromptPatch, baseToolHint)
  const baseTrain = await runEvalSuite({ domain: 'code-repair', split: 'train', versionId: `${prefix}-base`, tasks: trainTasks, store: deps.evalStore, solver: baseSolver, scorer })
  const baseVal = await runEvalSuite({ domain: 'code-repair', split: 'hidden_val', versionId: `${prefix}-base`, tasks: valTasks, store: deps.evalStore, solver: baseSolver, scorer })

  const baseVersion: RsiVersionSnapshot = {
    versionId: `${prefix}-base`, domain: 'code-repair', parentVersionId: currentActive?.versionId ?? null,
    status: 'baseline', promptPatch: basePromptPatch, toolHintPatch: baseToolHint, rulesSummary: 'code-repair 真实模型基线',
    createdAt: Date.now(), metrics: baseVal.summary,
    note: `Train ${baseTrain.summary.passedTasks}/${baseTrain.summary.totalTasks}，Hidden Val ${baseVal.summary.passedTasks}/${baseVal.summary.totalTasks}`,
  }
  deps.registry.saveVersion(baseVersion, true)

  if (baseTrain.summary.passedTasks === baseTrain.summary.totalTasks && baseVal.summary.passedTasks === baseVal.summary.totalTasks) {
    return {
      status: 'already_optimal', baselineVersionId: baseVersion.versionId, promotedVersionId: baseVersion.versionId,
      iteration: null, message: 'code-repair 真实模型在 Train 与 Hidden Val 全部通过，无需改写。',
    }
  }

  const candidates = await proposeCandidatesFromTrain(deps.callLlm, baseTrain, baseVersion, prefix, deps.maxCandidates ?? 2)
  const iteration = await runRsiIteration({
    domain: 'code-repair', baseVersion, baseValRun: baseVal, trainRun: baseTrain, valTasks, candidates,
    evalStore: deps.evalStore, memoryStore: deps.memoryStore, registry: deps.registry, scorer,
    createSolver: (c) => makeSolver(c.promptPatch || basePromptPatch, c.toolHintPatch || baseToolHint, c.rulesDelta),
  })

  return {
    status: 'completed', baselineVersionId: baseVersion.versionId, promotedVersionId: iteration.selectedVersionId, iteration,
    message: iteration.selectedVersionId ? `门禁通过，已晋升 ${iteration.selectedVersionId}` : `候选未通过门禁，保持基线 ${baseVersion.versionId}`,
  }
}
