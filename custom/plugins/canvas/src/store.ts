import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  defaultShotParams,
  isShotType,
  type Project,
  type Shot,
  type ShotInput,
  type ShotParams,
  type ShotPatch,
  type ShotStatus,
  type ShotType,
} from './types.ts'

/** 解析素材 id 数组；损坏的 JSON 不应让整条镜头不可读。 */
function parseIds(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? '[]')) as unknown
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/**
 * 各类型节点的默认生成时长（秒）：视频 6 秒（视频模型的固定档位），其他类型 3 秒。
 * @param type - 节点类型。
 * @returns 默认时长。
 */
function defaultDuration(type: ShotType): number {
  return type === 'video' ? 6 : 3
}

/** 解析节点类型；历史行只有图片镜头。 */
function parseType(value: unknown): ShotType {
  return isShotType(value) ? value : 'image'
}

/**
 * 解析内联参数：缺项按类型默认值补齐，非法值回退默认值。
 * @param value - 数据库里的 JSON 文本。
 * @param type - 节点类型，用于取默认值。
 * @returns 完整参数。
 */
function parseParams(value: unknown, type: ShotType): ShotParams {
  const base = defaultShotParams(type)
  let raw: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(String(value ?? '{}')) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>
  } catch {
    // 损坏的 JSON 按默认参数处理，避免整条镜头不可读
  }
  return {
    ratio: typeof raw.ratio === 'string' ? raw.ratio : base.ratio,
    resolution: typeof raw.resolution === 'string' ? raw.resolution : base.resolution,
    count: Number.isFinite(raw.count) ? Number(raw.count) : base.count,
    modelId: typeof raw.modelId === 'string' ? raw.modelId : base.modelId,
    videoModelId: typeof raw.videoModelId === 'string' ? raw.videoModelId : base.videoModelId,
    speechModelId: typeof raw.speechModelId === 'string' ? raw.speechModelId : base.speechModelId,
    voice: typeof raw.voice === 'string' ? raw.voice : base.voice,
    speed: Number.isFinite(raw.speed) ? Number(raw.speed) : base.speed,
    mentions: Array.isArray(raw.mentions)
      ? raw.mentions.filter((id): id is string => typeof id === 'string')
      : base.mentions,
  }
}

/**
 * 把补丁参数合并到当前参数上。
 * @param base - 当前参数。
 * @param patch - 只包含要改字段的补丁。
 * @returns 合并后的完整参数。
 */
export function mergeParams(base: ShotParams, patch: Partial<ShotParams> | undefined): ShotParams {
  if (!patch) return base
  return {
    ratio: typeof patch.ratio === 'string' ? patch.ratio : base.ratio,
    resolution: typeof patch.resolution === 'string' ? patch.resolution : base.resolution,
    count: Number.isFinite(patch.count) ? Number(patch.count) : base.count,
    modelId: typeof patch.modelId === 'string' ? patch.modelId : base.modelId,
    videoModelId: typeof patch.videoModelId === 'string' ? patch.videoModelId : base.videoModelId,
    speechModelId: typeof patch.speechModelId === 'string' ? patch.speechModelId : base.speechModelId,
    voice: typeof patch.voice === 'string' ? patch.voice : base.voice,
    speed: Number.isFinite(patch.speed) ? Number(patch.speed) : base.speed,
    mentions: Array.isArray(patch.mentions)
      ? patch.mentions.filter((id): id is string => typeof id === 'string')
      : base.mentions,
  }
}

/** 把项目行还原为记录。 */
function toProject(row: Record<string, unknown>): Project {
  return {
    id: String(row.id),
    title: String(row.title),
    ratio: String(row.ratio),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

/** 把镜头行还原为记录。 */
function toShot(row: Record<string, unknown>): Shot {
  const type = parseType(row.type)
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    seq: Number(row.seq),
    type,
    x: Number(row.x),
    y: Number(row.y),
    prompt: String(row.prompt),
    negativePrompt: String(row.negative_prompt),
    text: String(row.text),
    duration: Number(row.duration),
    size: String(row.size),
    params: parseParams(row.params, type),
    status: String(row.status) as ShotStatus,
    jobId: String(row.job_id),
    assetIds: parseIds(row.asset_ids),
    refShotId: String(row.ref_shot_id),
    refAssetId: String(row.ref_asset_id),
    refAssetIds: parseIds(row.ref_asset_ids),
    error: String(row.error),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

/**
 * 视频创作画布的持久化：项目与镜头分表，镜头坐标、台词、时长与生成结果同表保存，
 * 因此重开页面能完整还原画布布局。
 */
export class StoryboardStore {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS canvas_projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        ratio TEXT NOT NULL DEFAULT '16:9',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS canvas_shots (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES canvas_projects(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL DEFAULT 'image',
        x REAL NOT NULL DEFAULT 0,
        y REAL NOT NULL DEFAULT 0,
        prompt TEXT NOT NULL DEFAULT '',
        negative_prompt TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL DEFAULT '',
        duration REAL NOT NULL DEFAULT 3,
        size TEXT NOT NULL DEFAULT '',
        params TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'draft',
        job_id TEXT NOT NULL DEFAULT '',
        asset_ids TEXT NOT NULL DEFAULT '[]',
        ref_shot_id TEXT NOT NULL DEFAULT '',
        ref_asset_id TEXT NOT NULL DEFAULT '',
        ref_asset_ids TEXT NOT NULL DEFAULT '[]',
        error TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_canvas_shots_project ON canvas_shots(project_id, seq);
      CREATE TABLE IF NOT EXISTS canvas_opt_stats (
        key TEXT PRIMARY KEY,
        value INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS canvas_semantic_cache (
        cache_key TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        value_json TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_canvas_semcache_ns ON canvas_semantic_cache(namespace, created_at);
      CREATE TABLE IF NOT EXISTS canvas_global_subjects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        appearance TEXT NOT NULL DEFAULT '',
        ref_asset_ids TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    this.migrate()
  }

  /** 补齐后续版本新增的列；旧库升级不做数据搬迁。 */
  private migrate(): void {
    const columns = new Set(
      (this.db.prepare('PRAGMA table_info(canvas_shots)').all() as Array<{ name: string }>).map((column) => column.name),
    )
    const additions: ReadonlyArray<[string, string]> = [
      ['ref_asset_id', "TEXT NOT NULL DEFAULT ''"],
      ['type', "TEXT NOT NULL DEFAULT 'image'"],
      ['params', "TEXT NOT NULL DEFAULT '{}'"],
      ['ref_asset_ids', "TEXT NOT NULL DEFAULT '[]'"],
    ]
    for (const [name, declaration] of additions) {
      if (!columns.has(name)) this.db.exec(`ALTER TABLE canvas_shots ADD COLUMN ${name} ${declaration}`)
    }
  }

  /** 按更新时间倒序列出项目。 */
  listProjects(): Project[] {
    const rows = this.db
      .prepare('SELECT * FROM canvas_projects ORDER BY updated_at DESC, rowid DESC')
      .all() as Array<Record<string, unknown>>
    return rows.map(toProject)
  }

  /** 读取单个项目。 */
  getProject(id: string): Project | undefined {
    const row = this.db.prepare('SELECT * FROM canvas_projects WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? toProject(row) : undefined
  }

  /** 新建项目；标题为空时给默认名。 */
  createProject(title: string, ratio = '16:9'): Project {
    const now = Date.now()
    const project: Project = {
      id: randomUUID(),
      title: title.trim() || '未命名项目',
      ratio,
      createdAt: now,
      updatedAt: now,
    }
    this.db
      .prepare('INSERT INTO canvas_projects (id, title, ratio, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(project.id, project.title, project.ratio, now, now)
    return project
  }

  /** 重命名项目。 */
  renameProject(id: string, title: string): Project | undefined {
    const next = title.trim()
    if (!next) return this.getProject(id)
    this.db.prepare('UPDATE canvas_projects SET title = ?, updated_at = ? WHERE id = ?').run(next, Date.now(), id)
    return this.getProject(id)
  }

  /** 触碰项目更新时间，让画布操作反映到项目列表排序。 */
  touchProject(id: string): void {
    this.db.prepare('UPDATE canvas_projects SET updated_at = ? WHERE id = ?').run(Date.now(), id)
  }

  /** 删除项目及其全部镜头。 */
  deleteProject(id: string): boolean {
    const exists = this.getProject(id)
    if (!exists) return false
    this.db.prepare('DELETE FROM canvas_shots WHERE project_id = ?').run(id)
    this.db.prepare('DELETE FROM canvas_projects WHERE id = ?').run(id)
    return true
  }

  /** 列出项目下的全部镜头，按序号升序。 */
  listShots(projectId: string): Shot[] {
    const rows = this.db
      .prepare('SELECT * FROM canvas_shots WHERE project_id = ? ORDER BY seq ASC')
      .all(projectId) as Array<Record<string, unknown>>
    return rows.map(toShot)
  }

  /** 读取单个镜头。 */
  getShot(id: string): Shot | undefined {
    const row = this.db.prepare('SELECT * FROM canvas_shots WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? toShot(row) : undefined
  }

  /** 追加一个镜头，序号取当前最大值加一。 */
  createShot(input: ShotInput): Shot {
    const now = Date.now()
    const max = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM canvas_shots WHERE project_id = ?').get(input.projectId) as {
      seq: number
    }
    const type = parseType(input.type)
    const shot: Shot = {
      id: randomUUID(),
      projectId: input.projectId,
      seq: Number(max.seq) + 1,
      type,
      x: input.x,
      y: input.y,
      prompt: input.prompt ?? '',
      negativePrompt: '',
      text: input.text ?? '',
      duration: input.duration ?? defaultDuration(type),
      size: input.size ?? '',
      params: mergeParams(defaultShotParams(type), input.params),
      status: 'draft',
      jobId: '',
      assetIds: [],
      refShotId: input.refShotId ?? '',
      refAssetId: '',
      refAssetIds: input.refAssetIds ?? [],
      error: '',
      createdAt: now,
      updatedAt: now,
    }
    this.db
      .prepare(`
        INSERT INTO canvas_shots (id, project_id, seq, type, x, y, prompt, negative_prompt, text, duration, size, params,
          status, job_id, asset_ids, ref_shot_id, ref_asset_id, ref_asset_ids, error, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, 'draft', '', '[]', ?, '', ?, '', ?, ?)
      `)
      .run(
        shot.id,
        shot.projectId,
        shot.seq,
        shot.type,
        shot.x,
        shot.y,
        shot.prompt,
        shot.text,
        shot.duration,
        shot.size,
        JSON.stringify(shot.params),
        shot.refShotId,
        JSON.stringify(shot.refAssetIds),
        now,
        now,
      )
    this.touchProject(input.projectId)
    return shot
  }

  /** 更新镜头字段；未提供的字段保持不变。 */
  updateShot(id: string, patch: ShotPatch): Shot | undefined {
    const current = this.getShot(id)
    if (!current) return undefined
    const type = parseType(patch.type ?? current.type)
    const params = mergeParams(type === current.type ? current.params : defaultShotParams(type), patch.params)
    this.db
      .prepare(`
        UPDATE canvas_shots SET seq = ?, type = ?, x = ?, y = ?, prompt = ?, negative_prompt = ?, text = ?, duration = ?, size = ?,
          params = ?, status = ?, job_id = ?, asset_ids = ?, ref_shot_id = ?, ref_asset_id = ?, ref_asset_ids = ?,
          error = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        patch.seq ?? current.seq,
        type,
        patch.x ?? current.x,
        patch.y ?? current.y,
        patch.prompt ?? current.prompt,
        patch.negativePrompt ?? current.negativePrompt,
        patch.text ?? current.text,
        patch.duration ?? current.duration,
        patch.size ?? current.size,
        JSON.stringify(params),
        patch.status ?? current.status,
        patch.jobId ?? current.jobId,
        JSON.stringify(patch.assetIds ?? current.assetIds),
        patch.refShotId ?? current.refShotId,
        patch.refAssetId ?? current.refAssetId,
        JSON.stringify(patch.refAssetIds ?? current.refAssetIds),
        patch.error ?? current.error,
        Date.now(),
        id,
      )
    this.touchProject(current.projectId)
    return this.getShot(id)
  }

  /** 复制一个镜头：保留类型、参数、提示词与参考关系，放在原节点右下方的空位。 */
  duplicateShot(id: string, x: number, y: number): Shot | undefined {
    const source = this.getShot(id)
    if (!source) return undefined
    const copy = this.createShot({
      projectId: source.projectId,
      x,
      y,
      type: source.type,
      prompt: source.prompt,
      text: source.text,
      size: source.size,
      duration: source.duration,
      params: source.params,
      refShotId: source.refShotId,
      refAssetIds: source.refAssetIds,
    })
    return this.updateShot(copy.id, {
      negativePrompt: source.negativePrompt,
      refAssetId: source.refAssetId,
    })
  }

  /** 批量写入镜头坐标，用于框选移动与自动整理布局。 */
  updatePositions(items: Array<{ id: string; x: number; y: number }>): Shot[] {
    const statement = this.db.prepare('UPDATE canvas_shots SET x = ?, y = ?, updated_at = ? WHERE id = ?')
    const now = Date.now()
    const touched = new Set<string>()
    for (const item of items) {
      const shot = this.getShot(item.id)
      if (!shot) continue
      statement.run(item.x, item.y, now, item.id)
      touched.add(shot.projectId)
    }
    for (const projectId of touched) this.touchProject(projectId)
    return items.map((item) => this.getShot(item.id)).filter((shot): shot is Shot => Boolean(shot))
  }

  /** 删除镜头，并把引用它的其他镜头的参考关系清空。 */
  deleteShot(id: string): boolean {
    const shot = this.getShot(id)
    if (!shot) return false
    this.db.prepare("UPDATE canvas_shots SET ref_shot_id = '' WHERE ref_shot_id = ?").run(id)
    this.db.prepare('DELETE FROM canvas_shots WHERE id = ?').run(id)
    this.touchProject(shot.projectId)
    return true
  }

  /** 项目镜头统计，用于项目列表与工具栏。 */
  stats(projectId: string): { total: number; ready: number; generating: number; failed: number } {
    const rows = this.db
      .prepare('SELECT status, COUNT(*) AS total FROM canvas_shots WHERE project_id = ? GROUP BY status')
      .all(projectId) as Array<{ status: string; total: number }>
    const result = { total: 0, ready: 0, generating: 0, failed: 0 }
    for (const row of rows) {
      const count = Number(row.total)
      result.total += count
      if (row.status === 'ready') result.ready = count
      if (row.status === 'generating') result.generating = count
      if (row.status === 'failed') result.failed = count
    }
    return result
  }

  /** 启动时把没有关联队列任务但停留在「生成中」的节点（如同步配音）标记为失败，避免永久转圈。 */
  markInterruptedSyncShots(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS total FROM canvas_shots WHERE status = 'generating' AND job_id = ''")
      .get() as { total: number }
    const total = Number(row.total)
    if (total > 0) {
      this.db
        .prepare("UPDATE canvas_shots SET status = 'failed', error = ?, updated_at = ? WHERE status = 'generating' AND job_id = ''")
        .run('服务重启导致生成中断，请重新生成', Date.now())
    }
    return total
  }

  /** 读取持久化的省 Token 与缓存命中统计。 */
  getOptStats(): { compressedChars: number; savedPromptTokens: number; llmCacheHits: number; genCacheHits: number } {
    const rows = this.db.prepare('SELECT key, value FROM canvas_opt_stats').all() as Array<{ key: string; value: number }>
    const map = new Map(rows.map((r) => [String(r.key), Number(r.value) || 0]))
    return {
      compressedChars: map.get('compressedChars') ?? 0,
      savedPromptTokens: map.get('savedPromptTokens') ?? 0,
      llmCacheHits: map.get('llmCacheHits') ?? 0,
      genCacheHits: map.get('genCacheHits') ?? 0,
    }
  }

  /** 原子累加一项省 Token 统计指标。 */
  incrementOptStat(key: 'compressedChars' | 'savedPromptTokens' | 'llmCacheHits' | 'genCacheHits', delta: number): void {
    const safe = Math.trunc(delta)
    if (safe <= 0) return
    this.db
      .prepare(`
        INSERT INTO canvas_opt_stats (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = value + excluded.value
      `)
      .run(key, safe)
  }

  /** 读取未过期的持久化语义缓存。 */
  getSemanticCache<T>(cacheKey: string, now = Date.now()): T | undefined {
    const row = this.db
      .prepare('SELECT value_json, expires_at FROM canvas_semantic_cache WHERE cache_key = ?')
      .get(cacheKey) as { value_json: string; expires_at: number } | undefined
    if (!row) return undefined
    if (Number(row.expires_at) <= now) {
      this.db.prepare('DELETE FROM canvas_semantic_cache WHERE cache_key = ?').run(cacheKey)
      return undefined
    }
    try {
      return JSON.parse(String(row.value_json)) as T
    } catch {
      this.db.prepare('DELETE FROM canvas_semantic_cache WHERE cache_key = ?').run(cacheKey)
      return undefined
    }
  }

  /** 写入持久化语义缓存，并按命名空间清理过期与超上限（64 条）旧项。 */
  setSemanticCache(
    cacheKey: string,
    namespace: string,
    value: unknown,
    ttlMs = 60 * 60 * 1000,
    now = Date.now(),
    maxPerNamespace = 64,
  ): void {
    this.db
      .prepare(`
        INSERT INTO canvas_semantic_cache (cache_key, namespace, value_json, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          namespace = excluded.namespace,
          value_json = excluded.value_json,
          expires_at = excluded.expires_at,
          created_at = excluded.created_at
      `)
      .run(cacheKey, namespace, JSON.stringify(value), now + ttlMs, now)
    this.db.prepare('DELETE FROM canvas_semantic_cache WHERE expires_at <= ?').run(now)
    this.db
      .prepare(`
        DELETE FROM canvas_semantic_cache
        WHERE namespace = ? AND cache_key NOT IN (
          SELECT cache_key FROM canvas_semantic_cache
          WHERE namespace = ?
          ORDER BY created_at DESC
          LIMIT ?
        )
      `)
      .run(namespace, namespace, Math.max(1, maxPerNamespace))
  }

  /** 列出跨项目全局角色预设（按更新时间倒序）。 */
  listGlobalSubjects(): Array<{
    id: string
    name: string
    appearance: string
    refAssetIds: string[]
    createdAt: number
    updatedAt: number
  }> {
    const rows = this.db
      .prepare('SELECT * FROM canvas_global_subjects ORDER BY updated_at DESC, rowid DESC')
      .all() as Array<Record<string, unknown>>
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      appearance: String(row.appearance),
      refAssetIds: parseIds(row.ref_asset_ids).slice(0, 3),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }))
  }

  /** 保存或更新一个跨项目全局角色预设。 */
  saveGlobalSubject(input: { id?: string; name: string; appearance?: string; refAssetIds?: string[] }): {
    id: string
    name: string
    appearance: string
    refAssetIds: string[]
    createdAt: number
    updatedAt: number
  } {
    const name = input.name.trim().slice(0, 60)
    if (!name) throw new Error('角色名称不能为空')
    const appearance = (input.appearance ?? '').trim().slice(0, 2000)
    const refAssetIds = (input.refAssetIds ?? []).filter((id) => typeof id === 'string' && id.trim()).slice(0, 3)
    const now = Date.now()
    const id = input.id?.trim() || randomUUID()
    const existing = this.db
      .prepare('SELECT created_at FROM canvas_global_subjects WHERE id = ?')
      .get(id) as { created_at: number } | undefined
    const createdAt = existing ? Number(existing.created_at) : now
    this.db
      .prepare(`
        INSERT INTO canvas_global_subjects (id, name, appearance, ref_asset_ids, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          appearance = excluded.appearance,
          ref_asset_ids = excluded.ref_asset_ids,
          updated_at = excluded.updated_at
      `)
      .run(id, name, appearance, JSON.stringify(refAssetIds), createdAt, now)
    return { id, name, appearance, refAssetIds, createdAt, updatedAt: now }
  }

  /** 删除一个跨项目全局角色预设。 */
  deleteGlobalSubject(id: string): boolean {
    const res = this.db.prepare('DELETE FROM canvas_global_subjects WHERE id = ?').run(id)
    return Number(res.changes) > 0
  }

  /** 关闭数据库连接。 */
  close(): void {
    this.db.close()
  }
}
