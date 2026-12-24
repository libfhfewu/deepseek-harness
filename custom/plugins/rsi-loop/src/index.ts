import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { EvalStore } from '../../eval-engine/src/store.ts'
import { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { RsiRegistryStore } from './registry.ts'
import { handleRsiApiRequest } from './web-api.ts'
import { renderRsiHtml } from './web-ui.ts'

export * from './types.ts'
export * from './gatekeeper.ts'
export * from './registry.ts'
export * from './loop.ts'
export * from './demo.ts'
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

export const name = 'dsh-custom-rsi'
export const inject = ['webServer']

/**
 * Cordis 插件入口：注册 `/rsi` 原生「评测与进化」工作台与 `/rsi-api/*` 接口。
 */
export function apply(ctx: Context, config: RsiPluginConfig = {}): void {
  const dataDir = config.dataDir || join(process.cwd(), 'custom', '.dsh-dev', 'rsi')
  const evalStore = new EvalStore(join(dataDir, 'eval.sqlite'))
  const memoryStore = new TemporalMemoryStore(join(dataDir, 'temporal-memory.sqlite'))
  const registry = new RsiRegistryStore(join(dataDir, 'rsi.sqlite'))
  const deps = { evalStore, memoryStore, registry }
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
    }
  })
}
