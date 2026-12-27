import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readLedgerSummary, type LedgerSummary } from '../../wuli/call-ledger.ts'

/** 单条可重试的创作中心失败任务非敏感参数快照。 */
export interface RetryableStudioPayload {
  readonly kind: 'image' | 'video'
  readonly prompt: string
  readonly negativePrompt?: string
  readonly sizeId?: string
  readonly count?: number
  readonly duration?: number
  readonly resolution?: string
  readonly ratio?: string
  readonly profileId?: string
  readonly referenceId?: string
}

/** 工作台「最近创作任务」记录。 */
export interface WorkbenchTaskItem {
  readonly id: string
  readonly kind: string
  readonly status: string
  readonly title: string
  readonly error: string
  readonly createdAt: number
  readonly retryPayload?: RetryableStudioPayload
}

/** 工作台数据库文件健康条目。 */
export interface DatabaseHealthItem {
  readonly name: string
  readonly label: string
  readonly exists: boolean
  readonly bytes: number
}

/** 最近一次备份摘要。 */
export interface BackupSummary {
  readonly name: string
  readonly at: number
  readonly bytes: number
}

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
    readonly canvasFailed: number
    readonly globalSubjects: number
    readonly activeFacts: number
    readonly reflections: number
    readonly rsiVersions: number
  }
  readonly activeRsiVersion: string
  readonly tokenStats: {
    readonly compressedChars: number
    readonly savedPromptTokens: number
    readonly llmCacheHits: number
    readonly genCacheHits: number
  }
  readonly ledger: LedgerSummary
  readonly health: {
    readonly ffmpegAvailable: boolean
    readonly ffmpegVersion: string
    readonly bridgeStatePresent: boolean
    readonly storage: {
      readonly assetsBytes: number
      readonly cacheBytes: number
      readonly dbBytes: number
      readonly totalBytes: number
    }
    readonly lastBackup: BackupSummary | null
    readonly databases: ReadonlyArray<DatabaseHealthItem>
  }
  readonly recentTasks: ReadonlyArray<WorkbenchTaskItem>
  readonly failedTasks: ReadonlyArray<WorkbenchTaskItem>
  readonly attentionItems: ReadonlyArray<{
    readonly id: string
    readonly tone: 'danger' | 'warn' | 'info'
    readonly title: string
    readonly detail: string
    readonly panelId: string
  }>
}

/** 全局统一搜索结果条目。 */
export interface WorkbenchSearchResult {
  readonly id: string
  readonly group: '导航' | '知识库' | '视频画布' | '角色库' | '创作作品' | '长期记忆'
  readonly title: string
  readonly hint: string
  readonly panelId: string | null
  readonly badge?: string
}

/** 命令面板默认动作条目列表（供 client.js 与测试共享）。 */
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
  { id: 'nav-workbench', title: '行动中心 / 今日概览', hint: '查看待办、任务、健康探针与总账', group: '导航', panelId: 'custom-workbench', keywords: 'action center overview 行动 概览 待办 健康' },
  { id: 'nav-skills', title: '技能中心', hint: '搜索、收藏与自建技能 SOP', group: '导航', panelId: 'wuli-skills', keywords: 'skill hub 技能 模板' },
  { id: 'nav-kb', title: '知识库', hint: '文档入库、目录树精读与混合检索', group: '导航', panelId: 'custom-kb', keywords: 'kb rag 知识库 文档 检索' },
  { id: 'nav-studio', title: '创作中心', hint: '生图、生视频、配音与素材库', group: '导航', panelId: 'custom-studio', keywords: 'studio image video speech 创作 配音' },
  { id: 'nav-canvas', title: '视频创作画布', hint: '多模态分镜编排与成片导出', group: '导航', panelId: 'custom-canvas', keywords: 'canvas storyboard 视频 分镜 画布' },
  { id: 'nav-rsi', title: '评测与进化', hint: '双时序记忆、五维评测与 RSI 门禁', group: '导航', panelId: 'custom-rsi-loop', keywords: 'rsi eval memory 评测 进化 记忆' },
]

/** 缓存 ffmpeg 探测结果，避免每次刷新面板重复启动子进程。 */
let ffmpegCache: { at: number; available: boolean; version: string } | undefined

/** 探测本机 ffmpeg 可用性与主版本号（结果缓存 60 秒）。 */
export function probeFfmpegHealth(force = false): { available: boolean; version: string } {
  const now = Date.now()
  if (!force && ffmpegCache && now - ffmpegCache.at < 60_000) {
    return { available: ffmpegCache.available, version: ffmpegCache.version }
  }
  try {
    const res = spawnSync('ffmpeg', ['-version'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      timeout: 3_000,
    })
    if (!res.error && res.status === 0) {
      const firstLine = String(res.stdout ?? '').split(/\r?\n/)[0]?.trim() ?? ''
      const version = firstLine.replace(/^ffmpeg version\s+/i, '').split(/\s+/)[0] ?? '可用'
      ffmpegCache = { at: now, available: true, version }
      return { available: true, version }
    }
  } catch {
    // 未安装或不可执行时降级为不可用状态。
  }
  ffmpegCache = { at: now, available: false, version: '' }
  return { available: false, version: '' }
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

/** 安全读取只读 SQLite 多行查询结果（支持参数绑定）。 */
function queryRows(
  dbPath: string,
  sql: string,
  params: Array<string | number> = [],
): Array<Record<string, unknown>> {
  if (!existsSync(dbPath)) return []
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    return db.prepare(sql).all(...params) as Array<Record<string, unknown>>
  } catch {
    return []
  } finally {
    db?.close()
  }
}

/** 转义 LIKE 通配符，防止用户输入的 % 与 _ 放大匹配范围。 */
function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

/** 安全获取单个文件大小（不存在时返回 0）。 */
function safeFileSize(filePath: string): number {
  try {
    return existsSync(filePath) ? statSync(filePath).size : 0
  } catch {
    return 0
  }
}

/** 递归统计目录内文件总字节数（可选过滤仅统计指定目录名如 `.thumbs`）。 */
function dirBytes(root: string, opts: { onlySubdirName?: string; skipSubdirName?: string; maxDepth?: number } = {}): number {
  if (!existsSync(root)) return 0
  const maxDepth = opts.maxDepth ?? 4
  let total = 0
  const walk = (dir: string, depth: number, insideMatch: boolean): void => {
    if (depth > maxDepth) return
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      if (opts.skipSubdirName && name === opts.skipSubdirName) continue
      const full = join(dir, name)
      let st
      try {
        st = statSync(full)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        walk(full, depth + 1, insideMatch || name === opts.onlySubdirName)
      } else if (st.isFile()) {
        if (!opts.onlySubdirName || insideMatch) total += st.size
      }
    }
  }
  walk(root, 0, false)
  return total
}

/** 探测最近一次备份归档文件（匹配 `backup.sh` 的 `backups/<stamp>/wuli-data-*.tar.gz` 或目录内文件）。 */
function findLatestBackup(backupDir?: string): BackupSummary | null {
  if (!backupDir || !existsSync(backupDir)) return null
  let latest: BackupSummary | null = null
  const scan = (dir: string, depth: number): void => {
    if (depth > 2) return
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const name of names) {
      const full = join(dir, name)
      let st
      try {
        st = statSync(full)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        scan(full, depth + 1)
      } else if (st.isFile() && /\.(tar\.gz|tgz|zip|sqlite)$/i.test(name)) {
        if (!latest || st.mtimeMs > latest.at) {
          latest = { name, at: Math.round(st.mtimeMs), bytes: st.size }
        }
      }
    }
  }
  scan(backupDir, 0)
  return latest
}

/** 读取 canvas_opt_stats 表中的累计省 Token 指标。 */
function readCanvasOptStats(canvasDb: string): WorkbenchOverview['tokenStats'] {
  const rows = queryRows(canvasDb, 'SELECT key, value FROM canvas_opt_stats')
  const map = new Map(rows.map((r) => [String(r.key ?? ''), Number(r.value) || 0]))
  return {
    compressedChars: map.get('compressedChars') ?? 0,
    savedPromptTokens: map.get('savedPromptTokens') ?? 0,
    llmCacheHits: map.get('llmCacheHits') ?? 0,
    genCacheHits: map.get('genCacheHits') ?? 0,
  }
}

/** 将 studio_jobs 行还原为前端任务项与可重试参数。 */
function mapStudioJobRow(row: Record<string, unknown>): WorkbenchTaskItem {
  const kind = String(row.kind ?? 'image') === 'video' ? 'video' : 'image'
  const status = String(row.status ?? 'queued')
  const prompt = String(row.prompt ?? '').replace(/\s+/g, ' ').trim()
  const base: WorkbenchTaskItem = {
    id: String(row.id ?? ''),
    kind,
    status,
    title: prompt.slice(0, 60) || '未命名创作任务',
    error: String(row.error ?? '').slice(0, 200),
    createdAt: Number(row.created_at ?? 0),
  }
  if (status === 'failed' && prompt) {
    const retryPayload: RetryableStudioPayload =
      kind === 'video'
        ? {
            kind: 'video',
            prompt,
            duration: Number(row.duration) || 6,
            resolution: String(row.resolution ?? '768P') || '768P',
            ratio: String(row.ratio ?? '') || undefined,
            profileId: String(row.profile_id ?? '') || undefined,
            referenceId: String(row.reference_id ?? '') || undefined,
          }
        : {
            kind: 'image',
            prompt,
            negativePrompt: String(row.negative_prompt ?? '') || undefined,
            sizeId: String(row.size ?? '') || undefined,
            count: Math.max(1, Math.min(4, Number(row.count) || 1)),
            profileId: String(row.profile_id ?? '') || undefined,
            referenceId: String(row.reference_id ?? '') || undefined,
          }
    return { ...base, retryPayload }
  }
  return base
}

/** 安全读取最近创作任务（studio.sqlite -> studio_jobs）。 */
function queryStudioJobs(dbPath: string, onlyFailed: boolean, limit: number): WorkbenchTaskItem[] {
  const where = onlyFailed ? "WHERE status = 'failed'" : ''
  const rows = queryRows(
    dbPath,
    `SELECT id, kind, status, prompt, negative_prompt, size, count, duration, resolution, ratio, profile_id, reference_id, error, created_at
     FROM studio_jobs ${where} ORDER BY created_at DESC LIMIT ?`,
    [limit],
  )
  return rows.map(mapStudioJobRow)
}

/**
 * 聚合整个 WuLi 个人工作台的「今日概览」、健康探针、省 Token 总账与「行动中心」待办事项。
 * 只读访问各模块 SQLite，不干扰任何模块事务，也不会因某个模块未初始化而报错。
 */
export function buildWorkbenchOverview(
  dataRoot: string,
  options: { backupDir?: string; skipFfmpegProbe?: boolean } = {},
): WorkbenchOverview {
  const kbDb = join(dataRoot, 'kb', 'kb.sqlite')
  const assetsDb = join(dataRoot, 'assets', 'assets.sqlite')
  const studioDb = join(dataRoot, 'studio', 'studio.sqlite')
  const canvasDb = join(dataRoot, 'canvas', 'canvas.sqlite')
  const rsiDb = join(dataRoot, 'rsi', 'rsi.sqlite')
  const memDb = join(dataRoot, 'rsi', 'temporal-memory.sqlite')
  const bridgeState = join(dataRoot, 'bridge', 'device.json')
  const ledgerDb = join(dataRoot, 'workbench', 'ledger.sqlite')
  const assetsFilesDir = join(dataRoot, 'assets', 'files')
  const renderCacheDir = join(dataRoot, 'canvas', 'render-cache')

  const kbCollections = queryCount(kbDb, 'SELECT COUNT(*) FROM kb_collections')
  const kbDocuments = queryCount(kbDb, 'SELECT COUNT(*) FROM kb_documents')
  const assets = queryCount(assetsDb, 'SELECT COUNT(*) FROM assets')
  const studioRunning = queryCount(studioDb, "SELECT COUNT(*) FROM studio_jobs WHERE status IN ('queued','running')")
  const studioFailed = queryCount(studioDb, "SELECT COUNT(*) FROM studio_jobs WHERE status = 'failed'")
  const canvasProjects = queryCount(canvasDb, 'SELECT COUNT(*) FROM canvas_projects')
  const canvasFailed = queryCount(canvasDb, "SELECT COUNT(*) FROM canvas_shots WHERE status = 'failed'")
  const globalSubjects = queryCount(canvasDb, 'SELECT COUNT(*) FROM canvas_global_subjects')
  const activeFacts = queryCount(memDb, 'SELECT COUNT(*) FROM temporal_facts WHERE invalid_at IS NULL AND expired_at IS NULL')
  const reflections = queryCount(memDb, 'SELECT COUNT(*) FROM episodic_reflections')
  const rsiVersions = queryCount(rsiDb, 'SELECT COUNT(*) FROM rsi_versions')
  const activeRsiVersion = queryText(rsiDb, "SELECT version_id FROM rsi_active WHERE domain = 'text2sql' LIMIT 1")
  const tokenStats = readCanvasOptStats(canvasDb)

  const recentTasks = queryStudioJobs(studioDb, false, 10)
  const failedTasks = queryStudioJobs(studioDb, true, 8)

  const databases: DatabaseHealthItem[] = [
    { name: 'kb', label: '知识库', exists: existsSync(kbDb), bytes: safeFileSize(kbDb) },
    { name: 'assets', label: '素材库', exists: existsSync(assetsDb), bytes: safeFileSize(assetsDb) },
    { name: 'studio', label: '创作中心', exists: existsSync(studioDb), bytes: safeFileSize(studioDb) },
    { name: 'canvas', label: '视频画布', exists: existsSync(canvasDb), bytes: safeFileSize(canvasDb) },
    { name: 'memory', label: '双时序记忆', exists: existsSync(memDb), bytes: safeFileSize(memDb) },
    { name: 'rsi', label: 'RSI 评测', exists: existsSync(rsiDb), bytes: safeFileSize(rsiDb) },
    { name: 'ledger', label: '调用账本', exists: existsSync(ledgerDb), bytes: safeFileSize(ledgerDb) },
  ]
  const ledger = readLedgerSummary(ledgerDb, 7)
  const dbBytes = databases.reduce((sum, item) => sum + item.bytes, 0)
  const assetsBytes = dirBytes(assetsFilesDir, { skipSubdirName: '.thumbs' })
  const thumbBytes = dirBytes(assetsFilesDir, { onlySubdirName: '.thumbs' })
  const renderCacheBytes = dirBytes(renderCacheDir)
  const cacheBytes = thumbBytes + renderCacheBytes
  const ffmpeg = options.skipFfmpegProbe ? { available: false, version: '' } : probeFfmpegHealth()
  const lastBackup = findLatestBackup(options.backupDir)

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
      detail: '可在下方失败任务列表直接点击「重试」，或前往创作中心排查详情',
      panelId: 'custom-studio',
    })
  }
  if (canvasFailed > 0) {
    attentionItems.push({
      id: 'att-canvas-failed',
      tone: 'danger',
      title: `视频画布有 ${canvasFailed} 个失败节点`,
      detail: '前往画布打开「任务」抽屉即可一键全部重试',
      panelId: 'custom-canvas',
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
  if (!options.skipFfmpegProbe && !ffmpeg.available) {
    attentionItems.push({
      id: 'att-ffmpeg-missing',
      tone: 'warn',
      title: '未检测到 FFmpeg',
      detail: '缩略图缓存、成片导出与尾帧接力依赖 FFmpeg，请确认已安装并加入 PATH',
      panelId: 'custom-canvas',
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
      canvasFailed,
      globalSubjects,
      activeFacts,
      reflections,
      rsiVersions,
    },
    activeRsiVersion,
    tokenStats,
    ledger,
    health: {
      ffmpegAvailable: ffmpeg.available,
      ffmpegVersion: ffmpeg.version,
      bridgeStatePresent: existsSync(bridgeState),
      storage: {
        assetsBytes,
        cacheBytes,
        dbBytes,
        totalBytes: assetsBytes + cacheBytes + dbBytes,
      },
      lastBackup,
      databases,
    },
    recentTasks,
    failedTasks,
    attentionItems,
  }
}

/**
 * 跨模块只读全局搜索（Omnibox）：一次并行匹配导航页面、KB 文档、画布项目、全局角色、素材与有效记忆。
 * 所有 SQL 查询均使用参数化 LIKE 并转义通配符。
 */
export function searchWorkbench(dataRoot: string, rawQuery: string, limit = 24): WorkbenchSearchResult[] {
  const q = rawQuery.trim()
  const maxTotal = Math.max(1, Math.min(50, Math.trunc(limit)))
  if (!q) {
    return DEFAULT_PALETTE_ENTRIES.slice(0, maxTotal).map((item) => ({
      id: item.id,
      group: '导航',
      title: item.title,
      hint: item.hint,
      panelId: item.panelId,
    }))
  }

  const results: WorkbenchSearchResult[] = []
  const pattern = `%${escapeLike(q)}%`

  for (const item of filterPaletteEntries(DEFAULT_PALETTE_ENTRIES, q)) {
    results.push({
      id: item.id,
      group: '导航',
      title: item.title,
      hint: item.hint,
      panelId: item.panelId,
    })
  }

  const kbDb = join(dataRoot, 'kb', 'kb.sqlite')
  for (const row of queryRows(
    kbDb,
    `SELECT d.id, d.title, d.source_path, c.name AS collection_name
     FROM kb_documents d
     LEFT JOIN kb_collections c ON c.id = d.collection_id
     WHERE d.title LIKE ? ESCAPE '\\' OR d.source_path LIKE ? ESCAPE '\\'
     ORDER BY d.updated_at DESC LIMIT 6`,
    [pattern, pattern],
  )) {
    results.push({
      id: `kb-${String(row.id ?? '')}`,
      group: '知识库',
      title: String(row.title ?? '未命名文档'),
      hint: String(row.collection_name || row.source_path || '知识库文档'),
      panelId: 'custom-kb',
    })
  }

  const canvasDb = join(dataRoot, 'canvas', 'canvas.sqlite')
  for (const row of queryRows(
    canvasDb,
    `SELECT id, title, ratio FROM canvas_projects
     WHERE title LIKE ? ESCAPE '\\'
     ORDER BY updated_at DESC LIMIT 6`,
    [pattern],
  )) {
    results.push({
      id: `canvas-${String(row.id ?? '')}`,
      group: '视频画布',
      title: String(row.title ?? '未命名项目'),
      hint: `画幅 ${String(row.ratio || '16:9')}`,
      panelId: 'custom-canvas',
    })
  }

  for (const row of queryRows(
    canvasDb,
    `SELECT id, name, appearance FROM canvas_global_subjects
     WHERE name LIKE ? ESCAPE '\\' OR appearance LIKE ? ESCAPE '\\'
     ORDER BY updated_at DESC LIMIT 5`,
    [pattern, pattern],
  )) {
    results.push({
      id: `subject-${String(row.id ?? '')}`,
      group: '角色库',
      title: String(row.name ?? '未命名角色'),
      hint: String(row.appearance ?? '').slice(0, 48) || '跨项目角色预设',
      panelId: 'custom-canvas',
    })
  }

  const assetsDb = join(dataRoot, 'assets', 'assets.sqlite')
  for (const row of queryRows(
    assetsDb,
    `SELECT id, kind, title, prompt FROM assets
     WHERE title LIKE ? ESCAPE '\\' OR prompt LIKE ? ESCAPE '\\'
     ORDER BY created_at DESC LIMIT 6`,
    [pattern, pattern],
  )) {
    results.push({
      id: `asset-${String(row.id ?? '')}`,
      group: '创作作品',
      title: String(row.title || row.prompt || '未命名素材').replace(/\s+/g, ' ').slice(0, 42),
      hint: String(row.kind ?? 'asset'),
      panelId: 'custom-studio',
      badge: String(row.kind ?? ''),
    })
  }

  const memDb = join(dataRoot, 'rsi', 'temporal-memory.sqlite')
  for (const row of queryRows(
    memDb,
    `SELECT id, domain, topic_key, content FROM temporal_facts
     WHERE invalid_at IS NULL AND expired_at IS NULL
       AND (topic_key LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR domain LIKE ? ESCAPE '\\')
     ORDER BY created_at DESC LIMIT 6`,
    [pattern, pattern, pattern],
  )) {
    results.push({
      id: `mem-${String(row.id ?? '')}`,
      group: '长期记忆',
      title: `${String(row.domain ?? 'personal')} / ${String(row.topic_key ?? '')}`,
      hint: String(row.content ?? '').replace(/\s+/g, ' ').slice(0, 56),
      panelId: 'custom-rsi-loop',
    })
  }

  return results.slice(0, maxTotal)
}

/** 按关键词模糊过滤命令面板条目。 */
export function filterPaletteEntries(entries: readonly PaletteEntry[], query: string): PaletteEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...entries]
  return entries.filter((item) =>
    `${item.title} ${item.hint} ${item.keywords}`.toLowerCase().includes(q),
  )
}
