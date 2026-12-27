import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { StoryboardStore } from '../plugins/canvas/src/store.ts'
import { TemporalMemoryStore } from '../plugins/temporal-memory/src/store.ts'
import { buildWorkbenchOverview, searchWorkbench } from '../plugins/workbench/src/overview.ts'
import { DEFAULT_CONTEXT_BUDGETS, trimContextText } from '../plugins/wuli/context-budget.ts'

/** 标准 JSON-RPC 2.0 请求结构。 */
export interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

/** 标准 JSON-RPC 2.0 响应结构。 */
export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string }
}

/** MCP 对外暴露的工具清单。 */
export const WULI_MCP_TOOLS = [
  {
    name: 'wuli_workbench_overview',
    description: '获取 WuLi 个人工作台今日概览：知识库/素材/画布/记忆计数、省 Token 总账、7 天调用账本与系统健康探针。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'wuli_search',
    description: '跨知识库文档、视频画布项目、角色库、创作作品与双时序记忆执行统一检索。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词。' },
        limit: { type: 'number', description: '返回上限（1–30），默认 15。' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'wuli_kb_search',
    description: '在个人知识库 SQLite 中按关键词检索匹配文档段落（含父块去重与 Token 预算裁剪）。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索关键词。' },
        topK: { type: 'number', description: '返回段落数（1–10），默认 5。' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'wuli_mem_search',
    description: '检索个人双时序长期记忆中当前生效的规则与事实。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索词或主题描述。' },
        domain: { type: 'string', description: '可选任务域过滤（如 personal / text2sql / code-repair）。' },
        topK: { type: 'number', description: '返回条数（1–10），默认 5。' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'wuli_mem_add',
    description: '向双时序长期记忆写入一条规则/事实（同 domain + topicKey 自动覆盖旧规则并保留演化链）。',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: '任务域，默认 personal。' },
        topicKey: { type: 'string', description: '稳定主题键，如 reply_lang。' },
        content: { type: 'string', description: '记忆正文。' },
        confidence: { type: 'number', description: '置信度（0.1–1.0），默认 0.8。' },
      },
      required: ['topicKey', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'wuli_canvas_list',
    description: '列出视频创作画布中的所有项目及镜头统计（总数/就绪/生成中/失败）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'wuli_canvas_create_storyboard',
    description: '在视频创作画布中新建项目并写入分镜草稿节点（可选附带旁白音频节点并自动连线）。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '项目标题。' },
        ratio: { type: 'string', description: '画幅比例（16:9 / 9:16 / 1:1），默认 16:9。' },
        shots: {
          type: 'array',
          description: '分镜列表。',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['image', 'video'] },
              prompt: { type: 'string' },
              duration: { type: 'number' },
              narration: { type: 'string' },
            },
            required: ['prompt'],
          },
        },
      },
      required: ['title', 'shots'],
      additionalProperties: false,
    },
  },
] as const

/** 转义 SQLite LIKE 通配符。 */
function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

/** 只读检索知识库文档与段落（不依赖外部 Embedding 服务，毫秒级响应）。 */
function queryKbText(dataRoot: string, query: string, topK: number): string {
  const kbDb = join(dataRoot, 'kb', 'kb.sqlite')
  if (!existsSync(kbDb)) return '知识库数据库尚未初始化。'
  const clean = query.trim()
  if (!clean) return '请输入检索关键词。'
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(kbDb, { readOnly: true })
    const pattern = `%${escapeLike(clean)}%`
    const rows = db
      .prepare(`
        SELECT d.title, c.name AS collection_name, p.heading_path, p.content, p.seq
        FROM kb_parents p
        JOIN kb_documents d ON d.id = p.doc_id
        LEFT JOIN kb_collections c ON c.id = d.collection_id
        WHERE p.content LIKE ? ESCAPE '\\' OR d.title LIKE ? ESCAPE '\\' OR p.heading_path LIKE ? ESCAPE '\\'
        LIMIT ?
      `)
      .all(pattern, pattern, pattern, Math.max(1, Math.min(10, Math.trunc(topK)))) as Array<Record<string, unknown>>
    if (!rows.length) return `知识库中未检索到与「${clean}」匹配的段落。`
    const body = rows
      .map(
        (r, i) =>
          `[${i + 1}] ${String(r.collection_name || '默认')} / ${String(r.title)} > ${String(r.heading_path)} (seq=${String(r.seq)})\n${String(r.content ?? '')}`,
      )
      .join('\n\n')
    return trimContextText(body, DEFAULT_CONTEXT_BUDGETS.kbMaxTokens).text
  } catch (error) {
    return `知识库检索失败：${error instanceof Error ? error.message : String(error)}`
  } finally {
    db?.close()
  }
}

/** 执行单个 MCP 工具调用并返回纯文本结果。 */
function callWuliTool(
  name: string,
  args: Record<string, unknown>,
  dataRoot: string,
): { text: string; isError?: boolean } {
  if (name === 'wuli_workbench_overview') {
    const ov = buildWorkbenchOverview(dataRoot)
    return { text: JSON.stringify(ov, null, 2) }
  }

  if (name === 'wuli_search') {
    const query = String(args.query ?? '').trim()
    const limit = typeof args.limit === 'number' ? args.limit : 15
    const items = searchWorkbench(dataRoot, query, limit)
    return { text: JSON.stringify({ query, total: items.length, items }, null, 2) }
  }

  if (name === 'wuli_kb_search') {
    const query = String(args.query ?? '')
    const topK = typeof args.topK === 'number' ? args.topK : 5
    return { text: queryKbText(dataRoot, query, topK) }
  }

  if (name === 'wuli_mem_search') {
    const memDb = join(dataRoot, 'rsi', 'temporal-memory.sqlite')
    if (!existsSync(memDb)) return { text: '双时序记忆库尚未初始化。' }
    const store = new TemporalMemoryStore(memDb)
    try {
      const text = store.buildPreStepContext(String(args.query ?? ''), {
        domain: typeof args.domain === 'string' && args.domain.trim() ? args.domain.trim() : undefined,
        topK: typeof args.topK === 'number' ? Math.max(1, Math.min(10, Math.trunc(args.topK))) : 5,
        minScore: 0.05,
      })
      return { text: text ? trimContextText(text, DEFAULT_CONTEXT_BUDGETS.memoryMaxTokens).text : '未命中相关有效记忆。' }
    } finally {
      store.close()
    }
  }

  if (name === 'wuli_mem_add') {
    const topicKey = String(args.topicKey ?? '').trim()
    const content = String(args.content ?? '').trim()
    if (!topicKey || !content) return { text: '缺少必填参数 topicKey 或 content', isError: true }
    const domain = typeof args.domain === 'string' && args.domain.trim() ? args.domain.trim() : 'personal'
    const confidence = typeof args.confidence === 'number' ? Math.min(1, Math.max(0.1, args.confidence)) : 0.8
    const store = new TemporalMemoryStore(join(dataRoot, 'rsi', 'temporal-memory.sqlite'))
    try {
      const res = store.addFact({ domain, topicKey, content, confidence })
      return {
        text: `已写入记忆 [${domain}/${topicKey}]（id=${res.record.id}，覆盖旧规则 ${res.supersededIds.length} 条）。`,
      }
    } finally {
      store.close()
    }
  }

  if (name === 'wuli_canvas_list') {
    const canvasDb = join(dataRoot, 'canvas', 'canvas.sqlite')
    if (!existsSync(canvasDb)) return { text: '视频画布数据库尚未初始化。' }
    const store = new StoryboardStore(canvasDb)
    try {
      const items = store.listProjects().map((p) => ({ ...p, stats: store.stats(p.id) }))
      return { text: JSON.stringify({ items }, null, 2) }
    } finally {
      store.close()
    }
  }

  if (name === 'wuli_canvas_create_storyboard') {
    const title = String(args.title ?? '').trim() || 'MCP 分镜项目'
    const ratio = typeof args.ratio === 'string' && /^\d{1,2}:\d{1,2}$/.test(args.ratio.trim()) ? args.ratio.trim() : '16:9'
    const rawShots = Array.isArray(args.shots) ? args.shots : []
    if (!rawShots.length) return { text: 'shots 不能为空', isError: true }
    const store = new StoryboardStore(join(dataRoot, 'canvas', 'canvas.sqlite'))
    try {
      const project = store.createProject(title, ratio)
      let shotCount = 0
      let audioCount = 0
      for (let i = 0; i < Math.min(rawShots.length, 16); i += 1) {
        const row = rawShots[i] as Record<string, unknown>
        const prompt = String(row?.prompt ?? '').trim()
        if (!prompt) continue
        const type = row?.type === 'video' ? 'video' : 'image'
        const duration = typeof row?.duration === 'number' && Number.isFinite(row.duration) ? row.duration : type === 'video' ? 6 : 3
        const shot = store.createShot({ projectId: project.id, x: 60 + i * 360, y: 80, type, prompt, duration })
        shotCount += 1
        const narration = typeof row?.narration === 'string' ? row.narration.trim() : ''
        if (narration) {
          store.createShot({ projectId: project.id, x: 60 + i * 360, y: 420, type: 'audio', text: narration, refShotId: shot.id })
          audioCount += 1
        }
      }
      return {
        text: JSON.stringify({ projectId: project.id, title: project.title, shotCount, audioCount }, null, 2),
      }
    } finally {
      store.close()
    }
  }

  return { text: `未知工具：${name}`, isError: true }
}

/**
 * 处理单条 MCP JSON-RPC 2.0 消息；通知类消息返回 undefined。
 */
export function handleMcpMessage(msg: JsonRpcRequest, dataRoot: string): JsonRpcResponse | undefined {
  const id = msg.id ?? null
  if (msg.method === 'notifications/initialized' || msg.method.startsWith('notifications/')) {
    return undefined
  }
  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'wuli-workbench-mcp', version: '0.1.0' },
      },
    }
  }
  if (msg.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} }
  }
  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: WULI_MCP_TOOLS } }
  }
  if (msg.method === 'tools/call') {
    const params = msg.params ?? {}
    const toolName = String(params.name ?? '')
    const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
      ? (params.arguments as Record<string, unknown>)
      : {}
    try {
      const result = callWuliTool(toolName, args, dataRoot)
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: result.text }],
          ...(result.isError ? { isError: true } : {}),
        },
      }
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `执行失败：${error instanceof Error ? error.message : String(error)}` }],
          isError: true,
        },
      }
    }
  }
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unsupported method: ${msg.method}` },
  }
}

/** CLI stdio 入口（仅直接执行本文件时启动）。 */
function startStdio(): void {
  const argIdx = process.argv.indexOf('--data-root')
  const fromArg = argIdx >= 0 ? process.argv[argIdx + 1] : undefined
  const dataRoot = fromArg || process.env.WULI_DATA_ROOT || join(process.cwd(), 'custom', '.dsh-dev')

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg: JsonRpcRequest
    try {
      msg = JSON.parse(trimmed) as JsonRpcRequest
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`)
      return
    }
    const resp = handleMcpMessage(msg, dataRoot)
    if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`)
  })
}

if (process.argv[1] && process.argv[1].endsWith('wuli-mcp.ts')) {
  startStdio()
}
