import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { buildWorkbenchOverview, searchWorkbench } from './overview.ts'
import { renderWorkbenchHtml } from './web-ui.ts'

export * from './overview.ts'
export * from './web-ui.ts'

export interface WorkbenchConfig {
  dataRoot?: string
  backupDir?: string
}

interface WebServerLike {
  register(entry: {
    kind: 'exact' | 'prefix'
    path: string
    auth: 'required'
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

export const name = 'dsh-custom-workbench'
export const inject = ['webServer']

/** 发送禁缓存 JSON 响应。 */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/** Cordis 插件入口：注册 `/workbench` 行动中心、`/workbench-api/overview` 与 `/workbench-api/search`。 */
export function apply(ctx: Context, config: WorkbenchConfig = {}): void {
  const dataRoot = config.dataRoot || join(process.cwd(), 'custom', '.dsh-dev')
  const backupDir = config.backupDir || join(process.cwd(), 'custom', 'deploy', 'backups')
  const host = ctx as Context & { webServer: WebServerLike }

  ctx.effect(() => {
    const disposePage = host.webServer.register({
      kind: 'exact',
      path: '/workbench',
      auth: 'required',
      handler(_req, res) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(renderWorkbenchHtml())
      },
    })

    const disposeOverview = host.webServer.register({
      kind: 'exact',
      path: '/workbench-api/overview',
      auth: 'required',
      handler(_req, res) {
        const payload = buildWorkbenchOverview(dataRoot, { backupDir })
        sendJson(res, 200, payload)
      },
    })

    const disposeSearch = host.webServer.register({
      kind: 'exact',
      path: '/workbench-api/search',
      auth: 'required',
      handler(req, res) {
        const url = new URL(req.url ?? '/workbench-api/search', 'http://127.0.0.1')
        const q = url.searchParams.get('q') ?? ''
        const rawLimit = Number(url.searchParams.get('limit') ?? '24')
        const limit = Number.isFinite(rawLimit) ? rawLimit : 24
        sendJson(res, 200, { query: q.trim(), items: searchWorkbench(dataRoot, q, limit) })
      },
    })

    return () => {
      disposeSearch()
      disposeOverview()
      disposePage()
    }
  })
}
