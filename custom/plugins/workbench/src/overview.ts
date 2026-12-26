import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** 工作台「今日概览」与行动项聚合数据。 */
export interface WorkbenchOverview {
  readonly generatedAt: number
  readonly counts: {
    readonly kbCollections: number
    readonly kbDocuments: number
    readonly assets: number
    readonly studioRunning: number
    readonly studioFailed: number
    readonly canvasProjects: number
    readonly activeFacts: number
    readonly reflections: number
    readonly rsiVersions: number
  }
  readonly activeRsiVersion: string
  readonly recentTasks: ReadonlyArray<{
    readonly id: string
    readonly kind: string
    readonly status: string
    readonly title: string
    readonly createdAt: number
  }>
  readonly attentionItems: ReadonlyArray<{
    readonly id: string
    readonly tone: 'danger' | 'warn' | 'info'
    readonly title: string
    readonly detail: string
    readonly panelId: string
  }>
}

/** 安全执行只读 SQLite 聚合统计；库不存在或表缺失时返回 0。 */
function queryCount(dbPath: string, sql: string): number {
  if (!existsSync(dbPath)) return 0
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const row = db.prepare(sql).get() as Record<string, unknown> | undefined
    const val = row ? Object.values(row)[0] : 0
    return Number.isFinite(Number(val)) ? Number(val) : 0
  } catch {
    return 0
  } finally {
    db?.close()
  }
}

/** 安全读取字符串标量。 */
function queryText(dbPath: string, sql: string): string {
  if (!existsSync(dbPath)) return ''
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const row = db.prepare(sql).get() as Record<string, unknown> | undefined
    const val = row ? Object.values(row)[0] : ''
    return typeof val === 'string' ? val : ''
  } catch {
    return ''
  } finally {
    db?.close()
  }
}

/** 安全读取最近创作任务（studio.sqlite）。 */
function queryRecentStudioJobs(
  dbPath: string,
): Array<{ id: string; kind: string; status: string; title: string; createdAt: number }> {
  if (!existsSync(dbPath)) return []
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db
      .prepare('SELECT id, kind, status, prompt, created_at FROM jobs ORDER BY created_at DESC LIMIT 8')
      .all() as Array<Record<string, unknown>>
    return rows.map((row) => ({
      id: String(row.id ?? ''),
      kind: String(row.kind ?? 'image'),
      status: String(row.status ?? 'queued'),
      title: String(row.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || '未命名创作任务',
      createdAt: Number(row.created_at ?? 0),
    }))
  } catch {
    return []
  } finally {
    db?.close()
  }
}

/**
 * 聚合整个 WuLi 个人工作台的「今日概览」与「行动中心」待办事项。
 * 只读访问各模块 SQLite，不干扰任何模块事务，也不会因某个模块未初始化而报错。
 */
export function buildWorkbenchOverview(dataRoot: string): WorkbenchOverview {
  const kbDb = join(dataRoot, 'kb', 'kb.sqlite')
  const assetsDb = join(dataRoot, 'assets', 'assets.sqlite')
  const studioDb = join(dataRoot, 'studio', 'studio.sqlite')
  const canvasDb = join(dataRoot, 'canvas', 'canvas.sqlite')
  const rsiDb = join(dataRoot, 'rsi', 'rsi.sqlite')
  const memDb = join(dataRoot, 'rsi', 'temporal-memory.sqlite')

  const kbCollections = queryCount(kbDb, 'SELECT COUNT(*) FROM collections')
  const kbDocuments = queryCount(kbDb, 'SELECT COUNT(*) FROM documents')
  const assets = queryCount(assetsDb, 'SELECT COUNT(*) FROM assets')
  const studioRunning = queryCount(studioDb, "SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')")
  const studioFailed = queryCount(studioDb, "SELECT COUNT(*) FROM jobs WHERE status = 'failed'")
  const canvasProjects = queryCount(canvasDb, 'SELECT COUNT(*) FROM canvas_projects')
  const activeFacts = queryCount(memDb, 'SELECT COUNT(*) FROM temporal_facts WHERE invalid_at IS NULL AND expired_at IS NULL')
  const reflections = queryCount(memDb, 'SELECT COUNT(*) FROM episodic_reflections')
  const rsiVersions = queryCount(rsiDb, 'SELECT COUNT(*) FROM rsi_versions')
  const activeRsiVersion = queryText(rsiDb, "SELECT version_id FROM rsi_active WHERE domain = 'text2sql' LIMIT 1")
  const recentTasks = queryRecentStudioJobs(studioDb)

  const attentionItems: Array<{
    id: string
    tone: 'danger' | 'warn' | 'info'
    title: string
    detail: string
    panelId: string
  }> = []

  if (studioFailed > 0) {
    attentionItems.push({
      id: 'att-studio-failed',
      tone: 'danger',
      title: `有 ${studioFailed} 个创作任务执行失败`,
      detail: '前往创作中心查看失败原因并一键重试',
      panelId: 'custom-studio',
    })
  }
  if (studioRunning > 0) {
    attentionItems.push({
      id: 'att-studio-running',
      tone: 'warn',
      title: `有 ${studioRunning} 个创作任务正在排队或生成`,
      detail: '生成完成后自动入库统一素材库',
      panelId: 'custom-studio',
    })
  }
  if (kbDocuments === 0) {
    attentionItems.push({
      id: 'att-kb-empty',
      tone: 'info',
      title: '知识库尚未导入文档',
      detail: '导入 Markdown / PDF / Word 后即可在对话中自动溯源检索',
      panelId: 'custom-kb',
    })
  }
  if (rsiVersions === 0) {
    attentionItems.push({
      id: 'att-rsi-empty',
      tone: 'info',
      title: '尚未建立 RSI 评测基线',
      detail: '打开「评测与进化」一键运行 Text2SQL / 代码修复评测闭环',
      panelId: 'custom-rsi-loop',
    })
  }

  return {
    generatedAt: Date.now(),
    counts: {
      kbCollections,
      kbDocuments,
      assets,
      studioRunning,
      studioFailed,
      canvasProjects,
      activeFacts,
      reflections,
      rsiVersions,
    },
    activeRsiVersion,
    recentTasks,
    attentionItems,
  }
}

/** 渲染命令面板默认动作条目列表（供 client.js 与测试共享）。 */
export interface PaletteEntry {
  readonly id: string
  readonly title: string
  readonly hint: string
  readonly group: '导航' | '快捷'
  readonly panelId: string | null
  readonly keywords: string
}

export const DEFAULT_PALETTE_ENTRIES: readonly PaletteEntry[] = [
  { id: 'nav-chat', title: '返回对话首页', hint: '打开主对话视图', group: '导航', panelId: null, keywords: 'chat home 对话 首页' },
  { id: 'nav-workbench', title: '行动中心 / 今日概览', hint: '查看待办、任务与各模块状态', group: '导航', panelId: 'custom-workbench', keywords: 'action center overview 行动 概览 待办' },
  { id: 'nav-skills', title: '技能中心', hint: '搜索、收藏与自建技能 SOP', group: '导航', panelId: 'wuli-skills', keywords: 'skill hub 技能 模板' },
  { id: 'nav-kb', title: '知识库', hint: '文档入库、目录树精读与混合检索', group: '导航', panelId: 'custom-kb', keywords: 'kb rag 知识库 文档 检索' },
  { id: 'nav-studio', title: '创作中心', hint: '生图、生视频、配音与素材库', group: '导航', panelId: 'custom-studio', keywords: 'studio image video speech 创作 配音' },
  { id: 'nav-canvas', title: '视频创作画布', hint: '多模态分镜编排与成片导出', group: '导航', panelId: 'custom-canvas', keywords: 'canvas storyboard 视频 分镜 画布' },
  { id: 'nav-rsi', title: '评测与进化', hint: '双时序记忆、五维评测与 RSI 门禁', group: '导航', panelId: 'custom-rsi-loop', keywords: 'rsi eval memory 评测 进化 记忆' },
]

/** 按关键词模糊过滤命令面板条目。 */
export function filterPaletteEntries(entries: readonly PaletteEntry[], query: string): PaletteEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...entries]
  return entries.filter((item) =>
    `${item.title} ${item.hint} ${item.keywords}`.toLowerCase().includes(q),
  )
}
