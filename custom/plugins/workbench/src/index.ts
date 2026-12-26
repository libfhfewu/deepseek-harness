import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { buildWorkbenchOverview } from './overview.ts'
import { renderWorkbenchHtml } from './web-ui.ts'

export * from './overview.ts'
export * from './web-ui.ts'

export interface WorkbenchConfig {
  dataRoot?: string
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

/** Cordis 插件入口：注册 `/workbench` 行动中心与 `/workbench-api/overview` 聚合接口。 */
export function apply(ctx: Context, config: WorkbenchConfig = {}): void {
  const dataRoot = config.dataRoot || join(process.cwd(), 'custom', '.dsh-dev')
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

    const disposeApi = host.webServer.register({
      kind: 'exact',
      path: '/workbench-api/overview',
      auth: 'required',
      handler(_req, res) {
        const payload = buildWorkbenchOverview(dataRoot)
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(payload))
      },
    })

    return () => {
      disposeApi()
      disposePage()
    }
  })
}
