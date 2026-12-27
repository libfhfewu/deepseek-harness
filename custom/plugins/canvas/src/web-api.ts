import type { IncomingMessage, ServerResponse } from 'node:http'
import { isShotType, type ShotInput, type ShotParams, type ShotPatch, type ShotType } from './types.ts'
import { renderCanvasHtml } from './web-ui.ts'

/** 画布接口的请求体上限；画布只提交文本与坐标，因此不需要大体积上传。 */
const MAX_BODY_BYTES = 256 * 1024

/** 本地上传接口的请求体上限：24MB 文件经 base64 膨胀后的余量。 */
const MAX_UPLOAD_BODY_BYTES = 34 * 1024 * 1024

/** 可分类的请求失败，由 HTTP 层翻译为状态码。 */
export class CanvasRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'CanvasRequestError'
  }
}

/** 导出成片的可选规格参数。 */
export interface RenderApiOptions {
  ratio?: string
  resolution?: string
  transition?: 'none' | 'fade' | 'xfade'
  imageMotion?: 'none' | 'kenburns'
  normalizeAudio?: boolean
  duckBgm?: boolean
  burnSubtitles?: boolean
  subtitleStyle?: 'clean' | 'box' | 'highlight' | 'vertical'
  bgmAssetId?: string
  bgmVolume?: number
}

/** 画布页面需要的操作集合。 */
export interface CanvasApi {
  listProjects(): unknown
  createProject(title: string): unknown
  renameProject(id: string, title: string): unknown
  deleteProject(id: string): boolean
  projectBundle(id: string, lite?: boolean): Promise<unknown | undefined>
  createShot(input: ShotInput): unknown
  updateShot(id: string, patch: ShotPatch): unknown
  deleteShot(id: string): boolean
  generateShot(id: string, count?: number, options?: { force?: boolean }): Promise<unknown>
  generateProject(
    id: string,
    options?: { autoChain?: boolean },
  ): Promise<{ queued: number; skipped: number; deferred?: number; cacheHits?: number; pipelineActive?: boolean }>
  estimateProjectGeneration?(id: string): Promise<unknown>
  syncProjectToKb?(id: string): unknown
  listGlobalSubjects?(): unknown
  saveGlobalSubject?(input: { id?: string; name: string; appearance?: string; refAssetIds?: string[] }): unknown
  deleteGlobalSubject?(id: string): boolean
  chainVideoLastFrame?(id: string): Promise<unknown>
  renderFilm(id: string, ratioOrOptions?: string | RenderApiOptions): Promise<unknown>
  startRender?(id: string, ratioOrOptions?: string | RenderApiOptions): unknown
  getRender?(taskId: string): unknown | undefined
  cancelRender?(taskId: string): unknown | undefined
  planStoryboard(idea: string, count?: number): Promise<unknown>
  critiqueShot(id: string): Promise<unknown>
  duplicateShot(id: string, x?: number, y?: number): unknown
  cancelShot(id: string): unknown
  shotFromAsset(projectId: string, assetId: string, x: number, y: number): unknown
  uploadShot(projectId: string, filename: string, contentBase64: string, x: number, y: number): unknown
  updatePositions(items: Array<{ id: string; x: number; y: number }>): unknown
  tokenStats?(): unknown
  capability(): Promise<unknown>
}

/** 发送 JSON 响应。 */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/** 读取并解析 JSON 请求体。 */
async function readJsonBody(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > limit) throw new CanvasRequestError(413, '请求体过大')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CanvasRequestError(400, '请求体必须是 JSON 对象')
    return parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof CanvasRequestError) throw error
    throw new CanvasRequestError(400, '请求体不是合法 JSON')
  }
}

/** 读取必填字符串参数。 */
function required(value: unknown, field: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) throw new CanvasRequestError(400, `缺少 ${field}`)
  return text
}

/** 读取可选字符串字段。 */
function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.slice(0, 4000) : undefined
}

/** 读取可选数值字段。 */
function optionalNumber(value: unknown): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** 读取可选的节点类型；传入未知类型时立刻报错，避免静默降级为图片节点。 */
function optionalType(value: unknown): ShotType | undefined {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return undefined
  if (!isShotType(text)) throw new CanvasRequestError(400, `未知的节点类型：${text}`)
  return text
}

/** 读取素材 id 列表。 */
function idList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((id): id is string => typeof id === 'string').slice(0, 24)
}

/** 把界面提交的参数收敛为内联参数补丁，忽略未知键并夹紧取值范围。 */
function paramsPatch(value: unknown): Partial<ShotParams> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const body = value as Record<string, unknown>
  const patch: Partial<ShotParams> = {}
  if (typeof body.ratio === 'string') patch.ratio = body.ratio.slice(0, 24)
  if (typeof body.resolution === 'string') patch.resolution = body.resolution.slice(0, 24)
  const count = optionalNumber(body.count)
  if (count !== undefined) patch.count = Math.min(Math.max(Math.trunc(count), 1), 4)
  if (typeof body.modelId === 'string') patch.modelId = body.modelId.slice(0, 120)
  if (typeof body.videoModelId === 'string') patch.videoModelId = body.videoModelId.slice(0, 120)
  if (typeof body.speechModelId === 'string') patch.speechModelId = body.speechModelId.slice(0, 120)
  if (typeof body.voice === 'string') patch.voice = body.voice.trim().slice(0, 80)
  const speed = optionalNumber(body.speed)
  if (speed !== undefined) patch.speed = Math.min(Math.max(speed, 0.5), 2)
  const mentions = idList(body.mentions)
  if (mentions !== undefined) patch.mentions = mentions
  return patch
}

/** 把界面提交的字段收敛成镜头更新补丁，忽略未知键。 */
function shotPatch(body: Record<string, unknown>): ShotPatch {
  const patch: ShotPatch = {}
  const seq = optionalNumber(body.seq)
  if (seq !== undefined) patch.seq = Math.min(Math.max(Math.trunc(seq), 1), 100_000)
  const type = optionalType(body.type)
  if (type !== undefined) patch.type = type
  if (typeof body.x === 'number') patch.x = body.x
  if (typeof body.y === 'number') patch.y = body.y
  const prompt = optionalText(body.prompt)
  if (prompt !== undefined) patch.prompt = prompt
  const negativePrompt = optionalText(body.negativePrompt)
  if (negativePrompt !== undefined) patch.negativePrompt = negativePrompt
  const text = optionalText(body.text)
  if (text !== undefined) patch.text = text
  const duration = optionalNumber(body.duration)
  if (duration !== undefined) patch.duration = Math.min(Math.max(duration, 1), 60)
  const size = optionalText(body.size)
  if (size !== undefined) patch.size = size
  const params = paramsPatch(body.params)
  if (params !== undefined) patch.params = params
  const refShotId = optionalText(body.refShotId)
  if (refShotId !== undefined) patch.refShotId = refShotId
  const refAssetId = optionalText(body.refAssetId)
  if (refAssetId !== undefined) patch.refAssetId = refAssetId
  const refAssetIds = idList(body.refAssetIds)
  if (refAssetIds !== undefined) patch.refAssetIds = refAssetIds
  return patch
}

/** 处理 `/canvas` 页面请求。 */
export function handleCanvasPageRequest(_req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(renderCanvasHtml())
}

/**
 * 处理 `/canvas-api/*` 请求。
 * @param api - 画布能力集合。
 * @param req - 入站请求。
 * @param res - 响应对象。
 */
export async function handleCanvasApiRequest(api: CanvasApi, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/canvas-api', 'http://127.0.0.1')
  const pathname = url.pathname.replace(/\/+$/, '')
  const method = (req.method ?? 'GET').toUpperCase()

  try {
    if (pathname === '/canvas-api/events' && method === 'GET') {
      const projectId = required(url.searchParams.get('projectId'), 'projectId')
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      let lastDigest = ''
      let closed = false
      const pushSnapshot = async () => {
        if (closed) return
        try {
          const bundle = await api.projectBundle(projectId, true)
          if (!bundle || closed) return
          const digest = JSON.stringify(bundle)
          if (digest !== lastDigest) {
            lastDigest = digest
            res.write(`event: update\ndata: ${digest}\n\n`)
          }
        } catch {
          // 单次读取异常不中断长连接，等待下次推送。
        }
      }
      res.write(': connected\n\n')
      void pushSnapshot()
      const checkTimer = setInterval(() => {
        void pushSnapshot()
      }, 2500)
      const pingTimer = setInterval(() => {
        if (!closed) res.write(': ping\n\n')
      }, 15_000)
      req.on('close', () => {
        closed = true
        clearInterval(checkTimer)
        clearInterval(pingTimer)
      })
      return
    }

    if (pathname === '/canvas-api/projects' && method === 'GET') {
      return sendJson(res, 200, { items: api.listProjects() })
    }

    if (pathname === '/canvas-api/projects' && method === 'POST') {
      const body = await readJsonBody(req)
      return sendJson(res, 200, { project: api.createProject(optionalText(body.title) ?? '') })
    }

    if (pathname === '/canvas-api/projects/rename' && method === 'POST') {
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      const project = api.renameProject(id, optionalText(body.title) ?? '')
      if (!project) throw new CanvasRequestError(404, '项目不存在')
      return sendJson(res, 200, { project })
    }

    if (pathname === '/canvas-api/projects' && method === 'DELETE') {
      const id = required(url.searchParams.get('id'), 'id')
      if (!api.deleteProject(id)) throw new CanvasRequestError(404, '项目不存在')
      return sendJson(res, 200, { ok: true })
    }

    if (pathname === '/canvas-api/project' && method === 'GET') {
      const id = required(url.searchParams.get('id'), 'id')
      const lite = url.searchParams.get('lite') === '1'
      const bundle = await api.projectBundle(id, lite)
      if (!bundle) throw new CanvasRequestError(404, '项目不存在')
      return sendJson(res, 200, bundle)
    }

    if (pathname === '/canvas-api/projects/estimate' && method === 'GET') {
      if (!api.estimateProjectGeneration) throw new CanvasRequestError(501, '当前服务不支持预估消耗')
      const id = required(url.searchParams.get('id'), 'id')
      return sendJson(res, 200, { estimate: await api.estimateProjectGeneration(id) })
    }

    if (pathname === '/canvas-api/projects/sync-kb' && method === 'POST') {
      if (!api.syncProjectToKb) throw new CanvasRequestError(501, '当前服务不支持分镜沉淀入库')
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      return sendJson(res, 200, api.syncProjectToKb(id))
    }

    if (pathname === '/canvas-api/projects/generate' && method === 'POST') {
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      return sendJson(res, 200, { result: await api.generateProject(id, { autoChain: body.autoChain !== false }) })
    }

    if (pathname === '/canvas-api/subjects' && method === 'GET') {
      return sendJson(res, 200, { items: api.listGlobalSubjects?.() ?? [] })
    }

    if (pathname === '/canvas-api/subjects' && method === 'POST') {
      if (!api.saveGlobalSubject) throw new CanvasRequestError(501, '当前服务不支持全局角色库')
      const body = await readJsonBody(req)
      const name = required(body.name, 'name')
      const subject = api.saveGlobalSubject({
        id: typeof body.id === 'string' ? body.id.trim() : undefined,
        name,
        appearance: optionalText(body.appearance) ?? '',
        refAssetIds: idList(body.refAssetIds) ?? [],
      })
      return sendJson(res, 200, { subject })
    }

    if (pathname === '/canvas-api/subjects' && method === 'DELETE') {
      if (!api.deleteGlobalSubject) throw new CanvasRequestError(501, '当前服务不支持全局角色库')
      const id = required(url.searchParams.get('id'), 'id')
      if (!api.deleteGlobalSubject(id)) throw new CanvasRequestError(404, '角色预设不存在')
      return sendJson(res, 200, { ok: true })
    }

    if (pathname === '/canvas-api/shots' && method === 'POST') {
      const body = await readJsonBody(req)
      const params = paramsPatch(body.params)
      const input: ShotInput = {
        projectId: required(body.projectId, 'projectId'),
        x: optionalNumber(body.x) ?? 0,
        y: optionalNumber(body.y) ?? 0,
        type: optionalType(body.type),
        prompt: optionalText(body.prompt) ?? '',
        text: optionalText(body.text) ?? '',
        size: optionalText(body.size) ?? '',
        params,
        refShotId: optionalText(body.refShotId) ?? '',
        refAssetIds: idList(body.refAssetIds) ?? [],
      }
      return sendJson(res, 200, { shot: api.createShot(input) })
    }

    if (pathname === '/canvas-api/shots/update' && method === 'POST') {
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      const shot = api.updateShot(id, shotPatch(body))
      if (!shot) throw new CanvasRequestError(404, '镜头不存在')
      return sendJson(res, 200, { shot })
    }

    if (pathname === '/canvas-api/shots' && method === 'DELETE') {
      const id = required(url.searchParams.get('id'), 'id')
      if (!api.deleteShot(id)) throw new CanvasRequestError(404, '镜头不存在')
      return sendJson(res, 200, { ok: true })
    }

    if (pathname === '/canvas-api/shots/generate' && method === 'POST') {
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      const result = await api.generateShot(id, optionalNumber(body.count), { force: body.force === true })
      const cacheHit = Boolean(result && typeof result === 'object' && (result as { cacheHit?: boolean }).cacheHit === true)
      return sendJson(res, 200, { shot: result, cacheHit })
    }

    if (pathname === '/canvas-api/shots/chain-last-frame' && method === 'POST') {
      if (!api.chainVideoLastFrame) throw new CanvasRequestError(501, '当前服务不支持尾帧接力')
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      return sendJson(res, 200, await api.chainVideoLastFrame(id))
    }

    if (pathname === '/canvas-api/shots/duplicate' && method === 'POST') {
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      const shot = api.duplicateShot(id, optionalNumber(body.x), optionalNumber(body.y))
      if (!shot) throw new CanvasRequestError(404, '镜头不存在')
      return sendJson(res, 200, { shot })
    }

    if (pathname === '/canvas-api/shots/cancel' && method === 'POST') {
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      const shot = api.cancelShot(id)
      if (!shot) throw new CanvasRequestError(404, '镜头不存在')
      return sendJson(res, 200, { shot })
    }

    if (pathname === '/canvas-api/shots/from-asset' && method === 'POST') {
      const body = await readJsonBody(req)
      const input = {
        projectId: required(body.projectId, 'projectId'),
        assetId: required(body.assetId, 'assetId'),
        x: optionalNumber(body.x) ?? 0,
        y: optionalNumber(body.y) ?? 0,
      }
      return sendJson(res, 200, { shot: api.shotFromAsset(input.projectId, input.assetId, input.x, input.y) })
    }

    if (pathname === '/canvas-api/shots/upload' && method === 'POST') {
      const body = await readJsonBody(req, MAX_UPLOAD_BODY_BYTES)
      const projectId = required(body.projectId, 'projectId')
      const filename = required(body.filename, 'filename')
      const contentBase64 = required(body.contentBase64, 'contentBase64')
      const shot = api.uploadShot(projectId, filename, contentBase64, optionalNumber(body.x) ?? 0, optionalNumber(body.y) ?? 0)
      return sendJson(res, 200, { shot })
    }

    if (pathname === '/canvas-api/shots/positions' && method === 'POST') {
      const body = await readJsonBody(req)
      const rows = Array.isArray(body.items) ? body.items : []
      const items: Array<{ id: string; x: number; y: number }> = []
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const entry = row as Record<string, unknown>
        const id = required(entry.id, 'id')
        items.push({ id, x: optionalNumber(entry.x) ?? 0, y: optionalNumber(entry.y) ?? 0 })
      }
      if (items.length === 0) throw new CanvasRequestError(400, 'items 不能为空')
      return sendJson(res, 200, { shots: api.updatePositions(items) })
    }

    if (pathname === '/canvas-api/critique' && method === 'POST') {
      const body = await readJsonBody(req)
      return sendJson(res, 200, { critique: await api.critiqueShot(required(body.id, 'id')) })
    }

    if (pathname === '/canvas-api/plan' && method === 'POST') {
      const body = await readJsonBody(req)
      const idea = required(body.idea, 'idea')
      return sendJson(res, 200, { plan: await api.planStoryboard(idea, optionalNumber(body.count)) })
    }

    if (pathname === '/canvas-api/render' && method === 'GET') {
      const taskId = required(url.searchParams.get('taskId'), 'taskId')
      const task = api.getRender?.(taskId)
      if (!task) throw new CanvasRequestError(404, '导出任务不存在')
      return sendJson(res, 200, { task })
    }

    if (pathname === '/canvas-api/render/cancel' && method === 'POST') {
      const body = await readJsonBody(req)
      const taskId = required(body.taskId, 'taskId')
      const task = api.cancelRender?.(taskId)
      if (!task) throw new CanvasRequestError(404, '导出任务不存在')
      return sendJson(res, 200, { task })
    }

    if (pathname === '/canvas-api/render' && method === 'POST') {
      const body = await readJsonBody(req)
      const id = required(body.id, 'id')
      const rawResolution = optionalText(body.resolution)
      const bgmVolumeRaw = optionalNumber(body.bgmVolume)
      const renderOpts: RenderApiOptions = {
        ratio: optionalText(body.ratio),
        resolution: rawResolution && rawResolution.toUpperCase() === '1080P' ? '1080P' : rawResolution ? '720P' : undefined,
        transition: body.transition === 'xfade' ? 'xfade' : body.transition === 'fade' ? 'fade' : 'none',
        imageMotion: body.imageMotion === 'kenburns' ? 'kenburns' : 'none',
        normalizeAudio: body.normalizeAudio !== false,
        duckBgm: body.duckBgm !== false,
        burnSubtitles: body.burnSubtitles === true,
        subtitleStyle:
          body.subtitleStyle === 'box' || body.subtitleStyle === 'highlight' || body.subtitleStyle === 'vertical'
            ? body.subtitleStyle
            : 'clean',
        bgmAssetId: optionalText(body.bgmAssetId),
        bgmVolume: bgmVolumeRaw !== undefined ? Math.min(Math.max(bgmVolumeRaw, 0.01), 1) : undefined,
      }
      if (body.async === true && api.startRender) {
        return sendJson(res, 202, { task: api.startRender(id, renderOpts) })
      }
      return sendJson(res, 200, await api.renderFilm(id, renderOpts))
    }

    if (pathname === '/canvas-api/token-stats' && method === 'GET') {
      return sendJson(res, 200, { stats: api.tokenStats?.() ?? {} })
    }

    if (pathname === '/canvas-api/capability' && method === 'GET') {
      return sendJson(res, 200, await api.capability())
    }

    sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` })
  } catch (error) {
    if (error instanceof CanvasRequestError) return sendJson(res, error.status, { error: error.message })
    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
}
