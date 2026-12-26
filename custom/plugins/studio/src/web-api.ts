import { createReadStream, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AssetMeta, AssetPage } from '../../assets/src/types.ts'
import type { JobRecord } from './jobs.ts'
import type { ImagePreset } from './types.ts'
import { renderStudioHtml } from './web-ui.ts'

/** 单个请求体上限（24 MiB，覆盖约 18 MiB 的参考图上传）。 */
const MAX_BODY_BYTES = 24 * 1024 * 1024

/** 可分类的请求失败，由 HTTP 层翻译为状态码。 */
export class StudioRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'StudioRequestError'
  }
}

/** 创作中心对界面提供的操作集合。 */
export interface StudioApi {
  overview(): Promise<Record<string, unknown>>
  generate(input: unknown): Promise<JobRecord>
  listJobs(limit?: number): JobRecord[]
  cancelJob(id: string): JobRecord | undefined
  optimize(input: { prompt: string; negativePrompt: string }): Promise<{ prompt: string; negativePrompt: string }>
  listAssets(query: { kind?: string; query?: string; limit?: number; offset?: number }): AssetPage
  uploadAsset(input: { filename: string; contentBase64: string }): Promise<AssetMeta>
  removeAsset(id: string): boolean
  locateAsset(id: string): { path: string; mime: string; filename: string } | undefined
  synthesizeSpeech?(input: { text: string; profileId?: string; voice?: string; speed?: number }): Promise<AssetMeta>
  presets(): ImagePreset[]
}

/** 发送 JSON 响应。 */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/** 读取并解析 JSON 请求体，带体积上限保护。 */
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) throw new StudioRequestError(413, '请求体过大')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new StudioRequestError(400, '请求体必须是 JSON 对象')
    return parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof StudioRequestError) throw error
    throw new StudioRequestError(400, '请求体不是合法 JSON')
  }
}

/** 输出素材文件内容，支持 HTTP Range 分段读取（视频/音频拖拽进度条）与点击下载。 */
function sendAsset(
  api: StudioApi,
  req: IncomingMessage,
  res: ServerResponse,
  id: string,
  download: boolean,
): void {
  const location = api.locateAsset(id)
  if (!location) {
    sendJson(res, 404, { error: '素材不存在或文件已丢失' })
    return
  }
  let size: number
  try {
    size = statSync(location.path).size
  } catch {
    sendJson(res, 404, { error: '素材不存在或文件已丢失' })
    return
  }
  const baseHeaders: Record<string, string | number> = {
    'Content-Type': location.mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(location.filename)}`,
  }
  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : ''
  if (rangeHeader && size > 0) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader)
    if (!match || (!match[1] && !match[2])) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` })
      res.end()
      return
    }
    let start: number
    let end: number
    if (!match[1]) {
      const suffix = Number(match[2])
      start = Math.max(0, size - suffix)
      end = size - 1
    } else {
      start = Number(match[1])
      end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` })
      res.end()
      return
    }
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': end - start + 1,
    })
    const stream = createReadStream(location.path, { start, end })
    stream.on('error', () => res.destroy())
    stream.pipe(res)
    return
  }
  res.writeHead(200, { ...baseHeaders, 'Content-Length': size })
  const stream = createReadStream(location.path)
  stream.on('error', () => res.destroy())
  stream.pipe(res)
}

/** 处理 `/studio` 页面请求。 */
export function handleStudioPageRequest(_req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(renderStudioHtml())
}

/**
 * 处理 `/studio-api/*` 请求。
 * @param api - 创作中心能力集合。
 * @param req - 入站请求。
 * @param res - 响应对象。
 */
export async function handleStudioApiRequest(
  api: StudioApi,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? '/studio-api', 'http://127.0.0.1')
  const pathname = url.pathname.replace(/\/+$/, '')
  const method = (req.method ?? 'GET').toUpperCase()

  try {
    if (pathname === '/studio-api/overview' && method === 'GET') {
      return sendJson(res, 200, await api.overview())
    }

    if (pathname === '/studio-api/generate' && method === 'POST') {
      const job = await api.generate(await readJsonBody(req))
      return sendJson(res, 200, { job })
    }

    if (pathname === '/studio-api/jobs' && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? '20')
      return sendJson(res, 200, { items: api.listJobs(Number.isFinite(limit) ? limit : 20) })
    }

    if (pathname === '/studio-api/jobs/cancel' && method === 'POST') {
      const body = await readJsonBody(req)
      const id = typeof body.id === 'string' ? body.id : ''
      if (!id) throw new StudioRequestError(400, '缺少任务 id')
      const job = api.cancelJob(id)
      if (!job) throw new StudioRequestError(404, '任务不存在')
      return sendJson(res, 200, { job })
    }

    if (pathname === '/studio-api/speech' && method === 'POST') {
      if (!api.synthesizeSpeech) throw new StudioRequestError(503, '语音合成服务不可用')
      const body = await readJsonBody(req)
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text) throw new StudioRequestError(400, '请填写要合成的台词')
      const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : undefined
      const voice = typeof body.voice === 'string' ? body.voice.trim() : undefined
      const rawSpeed = Number(body.speed)
      const speed = Number.isFinite(rawSpeed) ? rawSpeed : undefined
      const asset = await api.synthesizeSpeech({ text, profileId, voice, speed })
      return sendJson(res, 200, {
        asset: { ...asset, url: `/studio-api/asset?id=${encodeURIComponent(asset.id)}` },
      })
    }

    if (pathname === '/studio-api/optimize' && method === 'POST') {
      const body = await readJsonBody(req)
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
      if (!prompt) throw new StudioRequestError(400, '请先填写提示词')
      const negativePrompt = typeof body.negativePrompt === 'string' ? body.negativePrompt.trim() : ''
      return sendJson(res, 200, await api.optimize({ prompt, negativePrompt }))
    }

    if (pathname === '/studio-api/assets' && method === 'GET') {
      const kind = url.searchParams.get('kind')?.trim() || undefined
      const query = url.searchParams.get('query')?.trim() || undefined
      const limit = Number(url.searchParams.get('limit') ?? '60')
      const offset = Number(url.searchParams.get('offset') ?? '0')
      const page = api.listAssets({
        kind,
        query,
        limit: Number.isFinite(limit) ? limit : 60,
        offset: Number.isFinite(offset) ? offset : 0,
      })
      return sendJson(res, 200, {
        total: page.total,
        items: page.items.map((item) => ({ ...item, url: `/studio-api/asset?id=${encodeURIComponent(item.id)}` })),
      })
    }

    if (pathname === '/studio-api/assets' && method === 'DELETE') {
      const id = url.searchParams.get('id')?.trim() ?? ''
      if (!id) throw new StudioRequestError(400, '缺少素材 id')
      if (!api.removeAsset(id)) throw new StudioRequestError(404, '素材不存在')
      return sendJson(res, 200, { ok: true })
    }

    if (pathname === '/studio-api/assets/batch-delete' && method === 'POST') {
      const body = await readJsonBody(req)
      const rawIds = Array.isArray(body.ids) ? body.ids : []
      const ids = Array.from(
        new Set(rawIds.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)),
      ).slice(0, 100)
      if (!ids.length) throw new StudioRequestError(400, '请先选择要删除的素材')
      let deleted = 0
      const failed: string[] = []
      for (const id of ids) {
        if (api.removeAsset(id)) deleted += 1
        else failed.push(id)
      }
      return sendJson(res, 200, { deleted, total: ids.length, failed })
    }

    if (pathname === '/studio-api/assets/upload' && method === 'POST') {
      const body = await readJsonBody(req)
      const filename = typeof body.filename === 'string' ? body.filename : ''
      const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : ''
      if (!filename || !contentBase64) throw new StudioRequestError(400, '缺少 filename 或 contentBase64')
      return sendJson(res, 200, { asset: await api.uploadAsset({ filename, contentBase64 }) })
    }

    if (pathname === '/studio-api/asset' && method === 'GET') {
      const id = url.searchParams.get('id')?.trim() ?? ''
      if (!id) throw new StudioRequestError(400, '缺少素材 id')
      return sendAsset(api, req, res, id, url.searchParams.get('download') === '1')
    }

    sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` })
  } catch (error) {
    if (error instanceof StudioRequestError) return sendJson(res, error.status, { error: error.message })
    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
}
