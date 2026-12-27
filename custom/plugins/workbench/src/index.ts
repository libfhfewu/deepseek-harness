import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { buildDailyBriefing, saveDailyBriefingToKb } from './briefing.ts'
import { buildWorkbenchOverview, searchWorkbench } from './overview.ts'
import { WORKBENCH_ICON_SVG, WORKBENCH_MANIFEST_JSON, WORKBENCH_SW_JS } from './pwa.ts'
import { renderWorkbenchHtml } from './web-ui.ts'

export * from './briefing.ts'
export * from './overview.ts'
export * from './pwa.ts'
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

    const disposeBriefing = host.webServer.register({
      kind: 'exact',
      path: '/workbench-api/briefing',
      auth: 'required',
      handler(_req, res) {
        sendJson(res, 200, buildDailyBriefing(dataRoot, { backupDir }))
      },
    })

    const disposeBriefingSave = host.webServer.register({
      kind: 'exact',
      path: '/workbench-api/briefing/save-kb',
      auth: 'required',
      handler(_req, res) {
        sendJson(res, 200, saveDailyBriefingToKb(dataRoot, { backupDir }))
      },
    })

    const disposeManifest = host.webServer.register({
      kind: 'exact',
      path: '/workbench-manifest.webmanifest',
      auth: 'required',
      handler(_req, res) {
        res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' })
        res.end(WORKBENCH_MANIFEST_JSON)
      },
    })

    const disposeSw = host.webServer.register({
      kind: 'exact',
      path: '/workbench-sw.js',
      auth: 'required',
      handler(_req, res) {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' })
        res.end(WORKBENCH_SW_JS)
      },
    })

    const disposeIcon = host.webServer.register({
      kind: 'exact',
      path: '/workbench-icon.svg',
      auth: 'required',
      handler(_req, res) {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' })
        res.end(WORKBENCH_ICON_SVG)
      },
    })

    return () => {
      disposeIcon()
      disposeSw()
      disposeManifest()
      disposeBriefingSave()
      disposeBriefing()
      disposeSearch()
      disposeOverview()
      disposePage()
    }
  })
}
