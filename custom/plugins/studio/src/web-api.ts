import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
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
  assetStats?(): unknown
  cleanupAssets?(opts: { clearThumbs?: boolean; clearRenderCache?: boolean }): unknown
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

/** 按容量与过期时间淘汰缩略图目录旧文件（默认 200 MiB / 30 天）。 */
export function pruneThumbsDir(
  thumbDir: string,
  options: { maxBytes?: number; maxAgeMs?: number; now?: number } = {},
): { removedFiles: number; freedBytes: number } {
  if (!thumbDir || !existsSync(thumbDir)) return { removedFiles: 0, freedBytes: 0 }
  const maxBytes = options.maxBytes ?? 200 * 1024 * 1024
  const maxAgeMs = options.maxAgeMs ?? 30 * 24 * 3600 * 1000
  const now = options.now ?? Date.now()
  const files: Array<{ path: string; size: number; mtimeMs: number }> = []
  let entries: string[] = []
  try {
    entries = readdirSync(thumbDir)
  } catch {
    return { removedFiles: 0, freedBytes: 0 }
  }
  for (const name of entries) {
    if (!name.endsWith('.jpg')) continue
    const full = join(thumbDir, name)
    try {
      const st = statSync(full)
      if (st.isFile()) files.push({ path: full, size: st.size, mtimeMs: st.mtimeMs })
    } catch {
      // 忽略并发移除的文件。
    }
  }
  let removedFiles = 0
  let freedBytes = 0
  const alive: Array<{ path: string; size: number; mtimeMs: number }> = []
  for (const f of files) {
    if (maxAgeMs > 0 && now - f.mtimeMs > maxAgeMs) {
      try {
        rmSync(f.path, { force: true })
        removedFiles += 1
        freedBytes += f.size
      } catch {
        // 忽略删除失败。
      }
    } else {
      alive.push(f)
    }
  }
  let total = alive.reduce((sum, f) => sum + f.size, 0)
  if (maxBytes >= 0 && total > maxBytes) {
    alive.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const f of alive) {
      if (total <= maxBytes) break
      try {
        rmSync(f.path, { force: true })
        removedFiles += 1
        freedBytes += f.size
        total -= f.size
      } catch {
        // 忽略删除失败。
      }
    }
  }
  return { removedFiles, freedBytes }
}

/** 按需用 ffmpeg 生成并磁盘缓存 480px JPEG 缩略图；失败或无 ffmpeg 时返回 undefined 以回退原图。 */
function ensureImageThumbnail(sourcePath: string, assetId: string): string | undefined {
  const thumbDir = join(dirname(sourcePath), '.thumbs')
  const safeId = assetId.replace(/[^a-zA-Z0-9_-]/g, '_')
  const target = join(thumbDir, `${safeId}.jpg`)
  if (existsSync(target)) return target
  try {
    mkdirSync(thumbDir, { recursive: true })
    const res = spawnSync(
      'ffmpeg',
      ['-y', '-i', sourcePath, '-vf', "scale='min(480,iw)':-2", '-q:v', '4', '-frames:v', '1', target],
      { stdio: 'ignore', timeout: 8_000 },
    )
    if (!res.error && res.status === 0 && existsSync(target)) {
      pruneThumbsDir(thumbDir)
      return target
    }
  } catch {
    // 缩略图生成失败时静默回退原图，保证页面不破图。
  }
  return undefined
}

/** 输出素材文件内容，支持 HTTP Range 分段读取（视频/音频拖拽进度条）、轻量缩略图与点击下载。 */
function sendAsset(
  api: StudioApi,
  req: IncomingMessage,
  res: ServerResponse,
  id: string,
  download: boolean,
  thumb = false,
): void {
  const location = api.locateAsset(id)
  if (!location) {
    sendJson(res, 404, { error: '素材不存在或文件已丢失' })
    return
  }
  let servePath = location.path
  let serveMime = location.mime
  if (
    thumb &&
    !download &&
    (location.mime === 'image/png' || location.mime === 'image/jpeg' || location.mime === 'image/webp')
  ) {
    const thumbPath = ensureImageThumbnail(location.path, id)
    if (thumbPath) {
      servePath = thumbPath
      serveMime = 'image/jpeg'
    }
  }
  let size: number
  try {
    size = statSync(servePath).size
  } catch {
    sendJson(res, 404, { error: '素材不存在或文件已丢失' })
    return
  }
  const baseHeaders: Record<string, string | number> = {
    'Content-Type': serveMime,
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
    const stream = createReadStream(servePath, { start, end })
    stream.on('error', () => res.destroy())
    stream.pipe(res)
    return
  }
  res.writeHead(200, { ...baseHeaders, 'Content-Length': size })
  const stream = createReadStream(servePath)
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

    if (pathname === '/studio-api/assets/stats' && method === 'GET') {
      return sendJson(res, 200, { stats: api.assetStats?.() ?? {} })
    }

    if (pathname === '/studio-api/assets/cleanup' && method === 'POST') {
      if (!api.cleanupAssets) throw new StudioRequestError(501, '当前服务不支持清理缓存')
      const body = await readJsonBody(req)
      return sendJson(
        res,
        200,
        api.cleanupAssets({
          clearThumbs: body.clearThumbs !== false,
          clearRenderCache: body.clearRenderCache !== false,
        }),
      )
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
      return sendAsset(api, req, res, id, url.searchParams.get('download') === '1', url.searchParams.get('thumb') === '1')
    }

    sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` })
  } catch (error) {
    if (error instanceof StudioRequestError) return sendJson(res, error.status, { error: error.message })
    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
}
