import type { IncomingMessage, ServerResponse } from 'node:http'
import { importSessionJsonl } from '../../eval-engine/src/session-import.ts'
import type { EvalStore } from '../../eval-engine/src/store.ts'
import type { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { runCodeRepairDemoCycle, runText2SqlDemoCycle } from './demo.ts'
import { runRealCodeRepairRsiCycle, runRealText2SqlRsiCycle, type RsiLlmCaller } from './real-runner.ts'
import type { RsiRegistryStore } from './registry.ts'

export interface RsiApiDeps {
  evalStore: EvalStore
  memoryStore: TemporalMemoryStore
  registry: RsiRegistryStore
  getLlm?: () => { ready: boolean; modelLabel?: string; callLlm?: RsiLlmCaller }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 512 * 1024) throw new Error('请求体过大')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  return JSON.parse(raw) as Record<string, unknown>
}

/** 处理 `/rsi-api/*` 全部请求。 */
export async function handleRsiApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: RsiApiDeps,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase()
  const url = new URL(req.url ?? '/rsi-api/overview', 'http://127.0.0.1')
  const pathname = url.pathname.replace(/\/+$/, '')

  try {
    if (pathname === '/rsi-api/overview' && method === 'GET') {
      const domain = url.searchParams.get('domain') || 'text2sql'
      const activeVersion = deps.registry.getActiveVersion(domain) ?? null
      const versions = deps.registry.listVersions(domain)
      const iterations = deps.registry.listIterations(domain, 15)
      const evalRuns = deps.evalStore.listRuns({ domain, limit: 20 })
      const activeFacts = deps.memoryStore.listActiveFacts({ domain })
      const reflections = deps.memoryStore.listReflections(domain)
      const timelines: Record<string, ReturnType<TemporalMemoryStore['getTopicTimeline']>> = {}
      const keys = new Set(activeFacts.map((f) => f.topicKey))
      keys.add('net_revenue_formula')
      for (const key of keys) {
        const list = deps.memoryStore.getTopicTimeline(domain, key)
        if (list.length > 0) timelines[key] = list
      }
      const llmInfo = deps.getLlm?.() ?? { ready: false }
      return sendJson(res, 200, {
        domain,
        activeVersion,
        versions,
        iterations,
        evalRuns,
        activeFacts,
        reflections,
        timelines,
        llmStatus: { ready: llmInfo.ready, modelLabel: llmInfo.modelLabel ?? '' },
      })
    }

    if (pathname === '/rsi-api/memory/fact' && method === 'POST') {
      const body = await readBody(req)
      const domain = String(body.domain || 'text2sql').trim()
      const topicKey = String(body.topicKey || '').trim()
      const content = String(body.content || '').trim()
      if (!topicKey || !content) {
        return sendJson(res, 400, { error: 'topicKey 与 content 不能为空' })
      }
      const resFact = deps.memoryStore.addFact({
        domain,
        topicKey,
        content,
        source: 'manual-ui',
        confidence: 0.85,
      })
      return sendJson(res, 200, resFact)
    }

    if (pathname === '/rsi-api/memory/invalidate' && method === 'POST') {
      const body = await readBody(req)
      const id = String(body.id || '').trim()
      if (!id) return sendJson(res, 400, { error: '缺少 id' })
      const ok = deps.memoryStore.invalidateFact(id)
      return sendJson(res, ok ? 200 : 404, { ok })
    }

    if (pathname === '/rsi-api/versions/rollback' && method === 'POST') {
      const body = await readBody(req)
      const domain = String(body.domain || 'text2sql').trim()
      const versionId = String(body.versionId || '').trim()
      if (!versionId) return sendJson(res, 400, { error: '缺少 versionId' })
      const target = deps.registry.rollbackTo(domain, versionId)
      return sendJson(res, 200, { activeVersion: target })
    }

    if (pathname === '/rsi-api/demo/run' && method === 'POST') {
      const body = await readBody(req)
      const domain = String(body.domain || 'text2sql').trim()
      const result = domain === 'code-repair'
        ? await runCodeRepairDemoCycle(deps)
        : await runText2SqlDemoCycle(deps)
      return sendJson(res, 200, result)
    }

    if (pathname === '/rsi-api/versions/diff' && method === 'GET') {
      const baseId = url.searchParams.get('base')?.trim() || ''
      const targetId = url.searchParams.get('target')?.trim() || ''
      const baseVer = deps.registry.getVersion(baseId)
      const targetVer = deps.registry.getVersion(targetId)
      if (!baseVer || !targetVer) {
        return sendJson(res, 404, { error: '未找到要对比的版本快照' })
      }
      return sendJson(res, 200, {
        base: baseVer,
        target: targetVer,
        deltaSuccessRate: (targetVer.metrics?.successRate ?? 0) - (baseVer.metrics?.successRate ?? 0),
        deltaLoopRate: (targetVer.metrics?.loopRate ?? 0) - (baseVer.metrics?.loopRate ?? 0),
        deltaTokens: (targetVer.metrics?.avgTokensPerTask ?? 0) - (baseVer.metrics?.avgTokensPerTask ?? 0),
      })
    }

    if (pathname === '/rsi-api/sessions/import' && method === 'POST') {
      const body = await readBody(req)
      const filePath = String(body.filePath || '').trim()
      const domain = String(body.domain || 'text2sql').trim()
      if (!filePath) return sendJson(res, 400, { error: '请填写 Session JSONL 文件路径' })
      const imported = importSessionJsonl(filePath)
      if (!imported) return sendJson(res, 404, { error: '文件不存在或无法解析出有效轨迹' })
      let reflectionId: string | null = null
      const errorTaxonomy = classifyToolErrors(imported.transcript.toolCalls)
      if (imported.hasToolErrors) {
        const errMsgs = imported.transcript.toolCalls.filter((c) => !c.ok).map((c) => c.error || c.toolName).join('；')
        const refl = deps.memoryStore.recordReflection({
          domain,
          failureSignature: 'session_tool_error',
          rootCause: `回流会话出现工具调用报错：${errMsgs.slice(0, 160)}`,
          lessonRule: `排查工具参数与前置条件后再执行（来源：${filePath.slice(-32)}）。`,
        })
        reflectionId = refl.id
      }
      return sendJson(res, 200, { imported, reflectionId, errorTaxonomy })
    }

    if (pathname === '/rsi-api/sessions/import-text' && method === 'POST') {
      const body = await readBody(req)
      const rawText = String(body.text || '').trim()
      const domain = String(body.domain || 'text2sql').trim()
      if (!rawText) return sendJson(res, 400, { error: '请先粘贴 Session JSONL 内容' })
      const toolCalls: Array<{ step: number; toolName: string; ok: boolean; error?: string }> = []
      let steps = 0
      for (const line of rawText.split(/\r?\n/)) {
        const t = line.trim()
        if (!t) continue
        try {
          const evt = JSON.parse(t) as Record<string, unknown>
          const type = String(evt.type ?? '')
          if (type === 'assistant' || type === 'assistant_message') steps += 1
          if (type === 'tool_call' || type === 'tool_result') {
            toolCalls.push({
              step: Math.max(1, steps),
              toolName: String(evt.toolName ?? evt.name ?? 'unknown'),
              ok: evt.ok !== false && !evt.error,
              error: typeof evt.error === 'string' ? evt.error : undefined,
            })
          }
        } catch {
          // 跳过非 JSON 行
        }
      }
      const errorTaxonomy = classifyToolErrors(toolCalls)
      const failed = toolCalls.filter((c) => !c.ok)
      let reflectionId: string | null = null
      if (failed.length > 0) {
        const refl = deps.memoryStore.recordReflection({
          domain,
          failureSignature: 'session_text_error',
          rootCause: `粘贴回流发现 ${failed.length} 次工具错误：${failed.map((c) => c.error || c.toolName).join('；').slice(0, 160)}`,
          lessonRule: '调用工具前核对参数格式、检索范围与超时重试策略。',
        })
        reflectionId = refl.id
      }
      return sendJson(res, 200, {
        steps: Math.max(steps, toolCalls.length ? 1 : 0),
        toolCalls: toolCalls.length,
        failedCount: failed.length,
        errorTaxonomy,
        reflectionId,
      })
    }

    if (pathname === '/rsi-api/real/run' && method === 'POST') {
      const llmInfo = deps.getLlm?.()
      if (!llmInfo?.ready || !llmInfo.callLlm) {
        return sendJson(res, 400, { error: '尚未检测到可用的默认对话模型，请先在设置中配置模型与 API 密钥。' })
      }
      const body = await readBody(req)
      const domain = String(body.domain || 'text2sql').trim()
      const maxCandidates = typeof body.maxCandidates === 'number' ? Math.max(1, Math.min(3, Math.trunc(body.maxCandidates))) : 2
      const result = domain === 'code-repair'
        ? await runRealCodeRepairRsiCycle({
            callLlm: llmInfo.callLlm,
            evalStore: deps.evalStore,
            memoryStore: deps.memoryStore,
            registry: deps.registry,
            maxCandidates,
          })
        : await runRealText2SqlRsiCycle({
            callLlm: llmInfo.callLlm,
            evalStore: deps.evalStore,
            memoryStore: deps.memoryStore,
            registry: deps.registry,
            maxCandidates,
          })
      return sendJson(res, 200, result)
    }

    return sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` })
  } catch (error) {
    return sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * 对失败的工具调用进行轻量错误分类统计（用于回流评测与反思归因）。
 */
export function classifyToolErrors(
  toolCalls: ReadonlyArray<{ toolName: string; ok: boolean; error?: string }>,
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const call of toolCalls) {
    if (call.ok) continue
    const msg = `${call.toolName} ${call.error ?? ''}`.toLowerCase()
    let bucket = 'other'
    if (/timeout|超时|timed out|abort/.test(msg)) bucket = 'timeout'
    else if (/not found|未命中|\bmiss\b|empty|无结果|0 hits/.test(msg)) bucket = 'retrieval_miss'
    else if (/json|parse|format|格式|syntax/.test(msg)) bucket = 'format_error'
    else if (/param|invalid|missing|缺少|required|schema|400/.test(msg)) bucket = 'invalid_args'
    counts[bucket] = (counts[bucket] ?? 0) + 1
  }
  return counts
}
