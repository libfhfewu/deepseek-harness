import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { CallLedger } from '../../wuli/call-ledger.ts'
import type { Context } from '@deepseek-ai/cordis'
import { EvalStore } from '../../eval-engine/src/store.ts'
import { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { collectLlmStream, type LlmStreamChunk, type RsiLlmCaller } from './real-runner.ts'
import { RsiRegistryStore } from './registry.ts'
import { handleRsiApiRequest } from './web-api.ts'
import { renderRsiHtml } from './web-ui.ts'

export * from './types.ts'
export * from './gatekeeper.ts'
export * from './registry.ts'
export * from './loop.ts'
export * from './demo.ts'
export * from './real-runner.ts'
export * from './web-api.ts'
export * from './web-ui.ts'

export interface RsiPluginConfig {
  dataDir?: string
}

interface WebServerLike {
  register(entry: {
    kind: 'exact' | 'prefix'
    path: string
    auth: 'required'
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

interface ChatRuntime {
  controller: { catalog(): Promise<{ default?: { provider?: string; model?: string } | null }> }
  llm: {
    resolveCallConfig(input: { provider: string; model: string }): Promise<{ provider: string; model: string }>
    stream(input: {
      provider: string
      model: string
      system: string
      messages: Array<{ role: 'user'; content: Array<{ type: 'text'; text: string }> }>
      maxTokens: number
      signal: AbortSignal
    }): AsyncIterable<LlmStreamChunk>
  }
}

export const name = 'dsh-custom-rsi-loop'
export const inject = ['webServer']

/**
 * Cordis 插件入口：注册 `/rsi` 原生「评测与进化」工作台与 `/rsi-api/*` 接口，
 * 并可选接入宿主默认对话模型（`modelController` + `llm`）运行真实 Text2SQL RSI 闭环。
 */
export function apply(ctx: Context, config: RsiPluginConfig = {}): void {
  const dataDir = config.dataDir || join(process.cwd(), 'custom', '.dsh-dev', 'rsi')
  const evalStore = new EvalStore(join(dataDir, 'eval.sqlite'))
  const memoryStore = new TemporalMemoryStore(join(dataDir, 'temporal-memory.sqlite'))
  const registry = new RsiRegistryStore(join(dataDir, 'rsi.sqlite'))
  const ledger = new CallLedger(join(dirname(dataDir), 'workbench', 'ledger.sqlite'))

  let chat: ChatRuntime | undefined
  let cachedModelLabel = ''

  ctx.inject(['modelController', 'llm'], (modelHost) => {
    const typed = modelHost as Context & {
      modelController: ChatRuntime['controller']
      llm: ChatRuntime['llm']
    }
    chat = { controller: typed.modelController, llm: typed.llm }
    void typed.modelController
      .catalog()
      .then((catalog) => {
        if (catalog.default?.model) cachedModelLabel = catalog.default.model
      })
      .catch(() => {
        // 忽略启动期目录读取失败，运行时再实时获取
      })
    modelHost.effect(() => () => {
      chat = undefined
      cachedModelLabel = ''
    })
  })

  const callLlm: RsiLlmCaller = async ({ system, user, maxTokens = 512, signal }) => {
    if (!chat) throw new Error('宿主尚未挂载默认对话模型服务')
    const catalog = await chat.controller.catalog()
    const provider = catalog.default?.provider
    const model = catalog.default?.model
    if (!provider || !model) throw new Error('尚未设置默认对话模型，请先在设置中配置模型与 API 密钥')
    cachedModelLabel = model

    const resolved = await chat.llm.resolveCallConfig({ provider, model })
    const startMs = Date.now()
    let text = ''
    let inputTokens = 0
    let outputTokens = 0
    const abortController = new AbortController()
    const onAbort = () => abortController.abort()
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const collected = await collectLlmStream(
        chat.llm.stream({
          provider: resolved.provider,
          model: resolved.model,
          system,
          messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
          maxTokens,
          signal: abortController.signal,
        }),
      )
      text = collected.text
      inputTokens = collected.inputTokens
      outputTokens = collected.outputTokens
    } catch (error) {
      ledger.record({
        module: 'rsi-loop',
        kind: 'llm',
        provider: resolved.provider,
        model: resolved.model,
        status: 'failed',
        latencyMs: Date.now() - startMs,
        errorCode: 'rsi-llm-error',
      })
      throw error
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }

    // 若供应商流式响应未返回 usage 字段，使用字符数做保守估算
    if (inputTokens === 0) inputTokens = Math.ceil((system.length + user.length) / 3)
    if (outputTokens === 0) outputTokens = Math.ceil(text.length / 3)
    const latencyMs = Date.now() - startMs
    ledger.record({
      module: 'rsi-loop',
      kind: 'llm',
      provider: resolved.provider,
      model: resolved.model,
      status: 'succeeded',
      latencyMs,
      inputTokens,
      outputTokens,
    })

    return {
      text,
      inputTokens,
      outputTokens,
      latencyMs,
    }
  }

  const deps = {
    evalStore,
    memoryStore,
    registry,
    getLlm: () => ({
      ready: Boolean(chat),
      modelLabel: cachedModelLabel,
      callLlm: chat ? callLlm : undefined,
    }),
  }

  const host = ctx as Context & { webServer: WebServerLike }
  ctx.effect(() => {
    const disposePage = host.webServer.register({
      kind: 'exact',
      path: '/rsi',
      auth: 'required',
      handler(_req, res) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(renderRsiHtml())
      },
    })

    const disposeApi = host.webServer.register({
      kind: 'prefix',
      path: '/rsi-api',
      auth: 'required',
      handler: (req, res) => handleRsiApiRequest(req, res, deps),
    })

    return () => {
      disposeApi()
      disposePage()
      evalStore.close()
      memoryStore.close()
      registry.close()
      ledger.close()
    }
  })
}
