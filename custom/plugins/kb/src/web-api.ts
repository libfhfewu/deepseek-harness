import { mkdir, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, dirname, join } from 'node:path'
import type { KnowledgeBaseEngine } from './engine.ts'
import { renderKbStudioHtml } from './web-ui.ts'
import { ProfileError } from '../../wuli/profiles.ts'

/** 单个上传请求体上限（40 MiB，足够覆盖 base64 编码后约 30 MiB 原始文档）。 */
const MAX_BODY_BYTES = 40 * 1024 * 1024

/** 发送 JSON 响应。 */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

/** 读取并解析 JSON 请求体，带体积上限保护。 */
async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) {
      throw new Error('请求体过大（单次上传请控制在 30MB 以内）')
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {} as T
  return JSON.parse(raw) as T
}

/** 清理文件名，防止路径穿越。 */
function sanitizeFilename(input: string): string {
  const base = basename(input.replace(/\\/g, '/')).trim()
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  return cleaned || `upload-${Date.now()}.txt`
}

/** 清理知识库目录名，防止路径穿越。 */
function sanitizeDirSegment(input: string): string {
  const cleaned = input.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'default'
}

/** 处理 `/kb` 界面 HTML 响应。 */
export function handleKbPageRequest(_req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(renderKbStudioHtml())
}

/** 处理 `/kb-api/*` REST API 请求。 */
export async function handleKbApiRequest(
  engine: KnowledgeBaseEngine,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? '/kb-api', 'http://127.0.0.1')
  const pathname = url.pathname.replace(/\/+$/, '')
  const method = (req.method ?? 'GET').toUpperCase()

  try {
    // 1. 总览：能力状态 + 模型配置（脱敏） + 知识库列表
    if (pathname === '/kb-api/overview' && method === 'GET') {
      sendJson(res, 200, {
        capabilities: engine.getCapabilities(),
        settings: engine.getModelSettingsView(),
        collections: engine.listCollections(),
      })
      return
    }

    if (pathname === '/kb-api/skill-models') {
      const name = url.searchParams.get('name')
      if (!name || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return sendJson(res, 400, {})
      if (method === 'GET') return sendJson(res, 200, engine.store.skillModels(name))
      if (method !== 'POST' || req.headers['content-type'] !== 'application/json') return sendJson(res, 400, {})
      const input = await readJsonBody<Record<string, string>>(req)
      const keys = ['chat', 'embedding', 'rerank', 'image', 'video', 'speech']
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) =>
        !keys.includes(key) || typeof value !== 'string' || value.length > 1024)) return sendJson(res, 400, {})
      for (const kind of ['embedding', 'rerank'] as const) {
        if (input[kind] && !engine.modelProfiles(kind).models.some(row => row.id === input[kind])) return sendJson(res, 409, {})
      }
      return sendJson(res, 200, engine.store.skillModels(name, input))
    }

    if (pathname === '/kb-api/profiles') {
      const kind = url.searchParams.get('kind')
      if (kind !== 'embedding' && kind !== 'rerank') return sendJson(res, 400, {})
      if (method === 'GET') return sendJson(res, 200, engine.modelProfiles(kind))
      if (method !== 'POST' || req.headers['content-type'] !== 'application/json') return sendJson(res, 400, {})
      const input = await readJsonBody<{ action?: string; id?: string }>(req)
      if (input?.action === 'test' && input.id) {
        const report = await engine.testModelConnection(undefined, kind, input.id)
        return sendJson(res, 200, { status: report[kind].ok ? 'connected' : 'failed' })
      }
      return sendJson(res, 200, engine.modelProfiles(kind, input))
    }

    // 1.1 读取模型配置
    if (pathname === '/kb-api/settings' && method === 'GET') {
      sendJson(res, 200, {
        capabilities: engine.getCapabilities(),
        settings: engine.getModelSettingsView(),
      })
      return
    }

    // 1.2 保存模型配置并立即热生效
    if (pathname === '/kb-api/settings' && method === 'POST') {
      const body = await readJsonBody<{
        embeddingBaseUrl?: string
        embeddingApiKey?: string
        clearEmbeddingApiKey?: boolean
        embeddingModel?: string
        rerankBaseUrl?: string
        rerankApiKey?: string
        clearRerankApiKey?: boolean
        rerankModel?: string
      }>(req)
      engine.updateModelSettings(body)
      sendJson(res, 200, {
        ok: true,
        capabilities: engine.getCapabilities(),
        settings: engine.getModelSettingsView(),
      })
      return
    }

    // 1.3 测试 Embedding / Rerank 连通性
    if (pathname === '/kb-api/settings/test' && method === 'POST') {
      const target = url.searchParams.get('target')
      if (target !== null && target !== 'embedding' && target !== 'rerank') return sendJson(res, 400, {})
      const report = await engine.testModelConnection(undefined, target ?? undefined)
      sendJson(res, 200, { ok: true, report })
      return
    }

    // 1.4 一键全库/指定库向量化
    if (pathname === '/kb-api/reembed' && method === 'POST') {
      const body = await readJsonBody<{ collection?: string; forceAll?: boolean }>(req)
      const result = await engine.reembedAll({
        collection: body.collection,
        forceAll: body.forceAll ?? false,
      })
      sendJson(res, 200, { ok: true, result })
      return
    }

    // 1.5 读取聊天框知识库绑定状态 + 可选知识库列表
    if (pathname === '/kb-api/chat-binding' && method === 'GET') {
      const sessionId = url.searchParams.get('sessionId')?.trim() || undefined
      sendJson(res, 200, {
        binding: engine.store.getChatBinding(sessionId),
        collections: engine.listCollections(),
        capabilities: engine.getCapabilities(),
      })
      return
    }

    // 1.6 保存聊天框知识库绑定状态
    if (pathname === '/kb-api/chat-binding' && method === 'POST') {
      const body = await readJsonBody<{
        sessionId?: string
        mode?: 'off' | 'all' | 'collection' | 'selected'
        collections?: string[]
        collection?: string
      }>(req)
      if (body.mode === 'selected' && (!Array.isArray(body.collections) || !body.collections.length ||
        body.collections.some(name => typeof name !== 'string' || !engine.store.findCollectionIdByName(name)))) {
        sendJson(res, 400, { error: '请选择已有知识库' })
        return
      }
      if (body.mode === 'collection' && (!body.collection?.trim() || !engine.store.findCollectionIdByName(body.collection))) {
        sendJson(res, 400, { error: '知识库不存在，请刷新列表' })
        return
      }
      const saved = engine.store.saveChatBinding(
        {
          mode: body.mode ?? 'off',
          collections: body.collections,
          collection: body.collection ?? '',
        },
        body.sessionId,
      )
      sendJson(res, 200, { ok: true, binding: saved })
      return
    }

    // 2. 新建知识库
    if (pathname === '/kb-api/collections' && method === 'POST') {
      const body = await readJsonBody<{ name?: string; description?: string }>(req)
      const name = body.name?.trim() ?? ''
      if (!name) {
        sendJson(res, 400, { error: '请输入知识库名称' })
        return
      }
      if (engine.store.findCollectionIdByName(name)) {
        sendJson(res, 409, { error: '知识库名称已存在' })
        return
      }
      const created = engine.store.ensureCollection(name, body.description?.trim() ?? '')
      sendJson(res, 200, { ok: true, collection: created })
      return
    }

    // 3. 删除知识库
    if (pathname === '/kb-api/collections' && method === 'DELETE') {
      const name = url.searchParams.get('name')?.trim() ?? ''
      if (!name) {
        sendJson(res, 400, { error: '缺少 name 参数' })
        return
      }
      const result = engine.delete({ collection: name })
      sendJson(res, 200, result)
      return
    }

    // 4. 列出文档与目录树
    if (pathname === '/kb-api/documents' && method === 'GET') {
      const collection = url.searchParams.get('collection')?.trim() || undefined
      const docId = url.searchParams.get('docId')?.trim() || undefined
      const tree = engine.getTree({ collection, docId })
      sendJson(res, 200, tree)
      return
    }

    // 5. 删除单篇文档
    if (pathname === '/kb-api/documents' && method === 'DELETE') {
      const docId = url.searchParams.get('docId')?.trim() ?? ''
      if (!docId) {
        sendJson(res, 400, { error: '缺少 docId 参数' })
        return
      }
      const result = engine.delete({ docId })
      sendJson(res, 200, result)
      return
    }

    // 6. 读取文档章节原文
    if (pathname === '/kb-api/sections' && method === 'GET') {
      const docId = url.searchParams.get('docId')?.trim() ?? ''
      const startSeq = Number(url.searchParams.get('startSeq') ?? '0')
      const count = Number(url.searchParams.get('count') ?? '5')
      if (!docId) {
        sendJson(res, 400, { error: '缺少 docId 参数' })
        return
      }
      const result = engine.readSections(
        docId,
        Number.isFinite(startSeq) ? startSeq : 0,
        Number.isFinite(count) ? count : 5,
      )
      if (!result) {
        sendJson(res, 404, { error: '文档不存在' })
        return
      }
      sendJson(res, 200, result)
      return
    }

    // 7. 浏览器上传文件并立即解析入库
    if (pathname === '/kb-api/upload' && method === 'POST') {
      const body = await readJsonBody<{
        collection?: string
        filename?: string
        contentBase64?: string
        force?: boolean
      }>(req)

      const collection = body.collection?.trim() ?? ''
      const filename = body.filename?.trim() ?? ''
      const contentBase64 = body.contentBase64 ?? ''
      if (!collection || !filename || !contentBase64) {
        sendJson(res, 400, { error: '缺少必要参数（collection / filename / contentBase64）' })
        return
      }

      const safeName = sanitizeFilename(filename)
      if (!engine.parsers.supports(safeName)) {
        sendJson(res, 400, { error: '不支持此文件格式' })
        return
      }
      const safeCol = sanitizeDirSegment(collection)
      const uploadDir = join(dirname(engine.store.dbPath), 'uploads', safeCol)
      await mkdir(uploadDir, { recursive: true })
      const savedPath = join(uploadDir, safeName)

      const rawBuffer = Buffer.from(contentBase64, 'base64')
      await writeFile(savedPath, rawBuffer)

      const summary = await engine.ingest(collection, savedPath, { force: body.force ?? true })
      sendJson(res, 200, { ok: true, savedPath, summary })
      return
    }

    // 8. 指定本机文件或文件夹路径批量导入
    if (pathname === '/kb-api/ingest-path' && method === 'POST') {
      const body = await readJsonBody<{
        collection?: string
        path?: string
        description?: string
        force?: boolean
      }>(req)
      const collection = body.collection?.trim() ?? ''
      const targetPath = body.path?.trim() ?? ''
      if (!collection || !targetPath) {
        sendJson(res, 400, { error: '请输入知识库名称和本地路径' })
        return
      }
      const summary = await engine.ingest(collection, targetPath, {
        description: body.description,
        force: body.force ?? false,
      })
      sendJson(res, 200, { ok: true, summary })
      return
    }

    // 9. 在线检索调试
    if (pathname === '/kb-api/search' && method === 'POST') {
      const body = await readJsonBody<{
        query?: string
        collection?: string
        topK?: number
        expandParent?: boolean
      }>(req)
      const query = body.query?.trim() ?? ''
      if (!query) {
        sendJson(res, 400, { error: '请输入检索问题' })
        return
      }
      const result = await engine.search({
        query,
        collection: body.collection?.trim() || undefined,
        topK: body.topK ?? 5,
        expandParent: body.expandParent ?? true,
      })
      sendJson(res, 200, result)
      return
    }

    sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` })
  } catch (error) {
    if (error instanceof ProfileError) return sendJson(res, 400, {})
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
