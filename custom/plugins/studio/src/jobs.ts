import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** 生成任务状态。 */
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled'

/** 生成任务类型。 */
export type JobKind = 'image' | 'video'

/** 一条生成任务。密钥不落库，执行时按 profileId 重新解析。 */
export interface JobRecord {
  id: string
  kind: JobKind
  status: JobStatus
  prompt: string
  negativePrompt: string
  size: string
  count: number
  duration: number
  resolution: string
  ratio: string
  presetId: string
  profileId: string
  model: string
  baseUrl: string
  referenceId: string
  /** 远端异步服务返回的 task_id（如 MiniMax 视频），用于重启后断点续查。 */
  externalTaskId: string
  assetIds: string[]
  errorCode: string
  error: string
  createdAt: number
  updatedAt: number
}

/** 新建任务所需的字段。 */
export interface JobInput {
  kind?: JobKind
  prompt: string
  negativePrompt: string
  size: string
  count: number
  duration?: number
  resolution?: string
  ratio?: string
  presetId: string
  profileId: string
  model: string
  baseUrl: string
  referenceId: string
}

/** 任务更新字段。 */
export interface JobPatch {
  status?: JobStatus
  externalTaskId?: string
  assetIds?: string[]
  errorCode?: string
  error?: string
}

/** 把 SQLite 行还原为任务记录。 */
function toJob(row: Record<string, unknown>): JobRecord {
  let assetIds: string[] = []
  try {
    const parsed = JSON.parse(String(row.asset_ids ?? '[]')) as unknown
    if (Array.isArray(parsed)) assetIds = parsed.filter((id): id is string => typeof id === 'string')
  } catch {
    assetIds = []
  }
  return {
    id: String(row.id),
    kind: row.kind === 'video' ? 'video' : 'image',
    status: String(row.status) as JobStatus,
    prompt: String(row.prompt),
    negativePrompt: String(row.negative_prompt),
    size: String(row.size),
    count: Number(row.count),
    duration: Number(row.duration ?? 6),
    resolution: String(row.resolution ?? '768P'),
    ratio: String(row.ratio ?? ''),
    presetId: String(row.preset_id),
    profileId: String(row.profile_id),
    model: String(row.model),
    baseUrl: String(row.base_url),
    referenceId: String(row.reference_id),
    externalTaskId: String(row.external_task_id ?? ''),
    assetIds,
    errorCode: String(row.error_code),
    error: String(row.error),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

/** 任务持久化：重启后仍能看到历史任务，中断的运行中任务会被标记为失败。 */
export class JobStore {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS studio_jobs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'image',
        status TEXT NOT NULL,
        prompt TEXT NOT NULL,
        negative_prompt TEXT NOT NULL DEFAULT '',
        size TEXT NOT NULL,
        count INTEGER NOT NULL,
        duration INTEGER NOT NULL DEFAULT 6,
        resolution TEXT NOT NULL DEFAULT '768P',
        ratio TEXT NOT NULL DEFAULT '',
        preset_id TEXT NOT NULL,
        profile_id TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL,
        base_url TEXT NOT NULL,
        reference_id TEXT NOT NULL DEFAULT '',
        external_task_id TEXT NOT NULL DEFAULT '',
        asset_ids TEXT NOT NULL DEFAULT '[]',
        error_code TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_studio_jobs_created ON studio_jobs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_studio_jobs_status ON studio_jobs(status, created_at);
    `)
    this.ensureVideoColumns()
  }

  /** 为旧版 studio_jobs 表平滑补充视频任务字段。 */
  private ensureVideoColumns(): void {
    const columns = this.db.prepare('PRAGMA table_info(studio_jobs)').all() as Array<{ name: string }>
    const names = new Set(columns.map((c) => c.name))
    if (!names.has('kind')) this.db.exec("ALTER TABLE studio_jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'image'")
    if (!names.has('duration')) this.db.exec('ALTER TABLE studio_jobs ADD COLUMN duration INTEGER NOT NULL DEFAULT 6')
    if (!names.has('resolution')) this.db.exec("ALTER TABLE studio_jobs ADD COLUMN resolution TEXT NOT NULL DEFAULT '768P'")
    if (!names.has('ratio')) this.db.exec("ALTER TABLE studio_jobs ADD COLUMN ratio TEXT NOT NULL DEFAULT ''")
    if (!names.has('external_task_id')) this.db.exec("ALTER TABLE studio_jobs ADD COLUMN external_task_id TEXT NOT NULL DEFAULT ''")
  }

  /** 写入一条排队中的任务。 */
  insert(input: JobInput): JobRecord {
    const now = Date.now()
    const kind: JobKind = input.kind === 'video' ? 'video' : 'image'
    const duration = input.duration ?? 6
    const resolution = input.resolution ?? '768P'
    const ratio = input.ratio?.trim() ?? ''
    const job: JobRecord = {
      id: randomUUID(),
      kind,
      status: 'queued',
      duration,
      resolution,
      ratio,
      referenceId: input.referenceId,
      externalTaskId: '',
      assetIds: [],
      errorCode: '',
      error: '',
      createdAt: now,
      updatedAt: now,
      ...input,
      kind,
      duration,
      resolution,
      ratio,
    }
    this.db
      .prepare(`
        INSERT INTO studio_jobs (id, kind, status, prompt, negative_prompt, size, count, duration, resolution, ratio, preset_id, profile_id, model, base_url, reference_id, asset_ids, error_code, error, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '', '', ?, ?)
      `)
      .run(
        job.id,
        job.kind,
        job.status,
        job.prompt,
        job.negativePrompt,
        job.size,
        job.count,
        job.duration,
        job.resolution,
        job.ratio,
        job.presetId,
        job.profileId,
        job.model,
        job.baseUrl,
        job.referenceId,
        now,
        now,
      )
    return job
  }

  /** 更新任务状态或结果。 */
  update(id: string, patch: JobPatch): void {
    const current = this.get(id)
    if (!current) return
    this.db
      .prepare('UPDATE studio_jobs SET status = ?, external_task_id = ?, asset_ids = ?, error_code = ?, error = ?, updated_at = ? WHERE id = ?')
      .run(
        patch.status ?? current.status,
        patch.externalTaskId ?? current.externalTaskId,
        JSON.stringify(patch.assetIds ?? current.assetIds),
        patch.errorCode ?? current.errorCode,
        patch.error ?? current.error,
        Date.now(),
        id,
      )
  }

  /** 读取单条任务。 */
  get(id: string): JobRecord | undefined {
    const row = this.db.prepare('SELECT * FROM studio_jobs WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? toJob(row) : undefined
  }

  /** 按创建时间倒序列出任务。 */
  list(limit = 20): JobRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM studio_jobs ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(Math.min(Math.max(Math.trunc(limit), 1), 100)) as Array<Record<string, unknown>>
    return rows.map(toJob)
  }

  /** 按创建时间正序取出排队中的任务，供队列恢复。 */
  queued(): JobRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM studio_jobs WHERE status = 'queued' ORDER BY created_at ASC")
      .all() as Array<Record<string, unknown>>
    return rows.map(toJob)
  }

  /** 启动时把已拿到远端 task_id 但因重启中断的视频任务重新放回队列，避免重复提交或丢单。 */
  requeueExternalVideoJobs(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS total FROM studio_jobs WHERE status = 'running' AND kind = 'video' AND external_task_id != ''")
      .get() as { total: number }
    const total = Number(row.total)
    if (total > 0) {
      this.db
        .prepare("UPDATE studio_jobs SET status = 'queued', error_code = '', error = '', updated_at = ? WHERE status = 'running' AND kind = 'video' AND external_task_id != ''")
        .run(Date.now())
    }
    return total
  }

  /** 启动时把上次中断的运行中任务标记为失败，避免界面永远转圈。 */
  markInterrupted(): number {
    const rows = this.db.prepare("SELECT COUNT(*) AS total FROM studio_jobs WHERE status = 'running'").get() as {
      total: number
    }
    const total = Number(rows.total)
    if (total > 0) {
      this.db
        .prepare("UPDATE studio_jobs SET status = 'failed', error_code = 'interrupted', error = ?, updated_at = ? WHERE status = 'running'")
        .run('服务重启导致任务中断，可重新生成', Date.now())
    }
    return total
  }

  /** 当前各状态任务数，用于界面概览。 */
  counts(): Record<JobStatus, number> {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS total FROM studio_jobs GROUP BY status').all() as Array<{
      status: string
      total: number
    }>
    const counts: Record<JobStatus, number> = { queued: 0, running: 0, succeeded: 0, failed: 0, canceled: 0 }
    for (const row of rows) {
      const status = row.status as JobStatus
      if (status in counts) counts[status] = Number(row.total)
    }
    return counts
  }

  /** 关闭数据库连接。 */
  close(): void {
    this.db.close()
  }
}

/** 队列执行器：限制并发，支持取消，并把状态变化写回任务存储。 */
export class StudioQueue {
  private readonly active = new Map<string, AbortController>()
  private pumping = false
  private closed = false

  constructor(
    private readonly store: JobStore,
    private readonly concurrency: number,
    private readonly run: (job: JobRecord, signal: AbortSignal) => Promise<string[]>,
  ) {}

  /** 排队一条任务并立即尝试开始执行。 */
  enqueue(job: JobRecord): void {
    if (this.closed) return
    void this.pump()
  }

  /** 恢复上次退出时仍在排队的任务。 */
  resume(): void {
    if (this.closed) return
    void this.pump()
  }

  /** 取消任务：排队中的直接标记取消，运行中的中断请求。 */
  cancel(id: string): JobRecord | undefined {
    const job = this.store.get(id)
    if (!job) return undefined
    if (job.status === 'queued') {
      this.store.update(id, { status: 'canceled', errorCode: 'canceled', error: '已取消' })
    } else if (job.status === 'running') {
      this.active.get(id)?.abort()
    }
    return this.store.get(id)
  }

  /** 正在执行的任务数。 */
  get running(): number {
    return this.active.size
  }

  /** 取出排队任务并执行，直到达到并发上限。 */
  private async pump(): Promise<void> {
    if (this.pumping || this.closed) return
    this.pumping = true
    try {
      while (!this.closed && this.active.size < this.concurrency) {
        const next = this.store.queued()[0]
        if (!next) break
        this.start(next)
      }
    } finally {
      this.pumping = false
    }
  }

  /** 启动一条任务，并在结束时回到排队循环。 */
  private start(job: JobRecord): void {
    const fresh = this.store.get(job.id)
    if (!fresh || fresh.status !== 'queued') return
    const controller = new AbortController()
    this.active.set(job.id, controller)
    this.store.update(job.id, { status: 'running', error: '' })
    void (async () => {
      try {
        const assetIds = await this.run(job, controller.signal)
        const canceled = controller.signal.aborted
        this.store.update(job.id, {
          status: canceled ? 'canceled' : 'succeeded',
          assetIds,
          errorCode: canceled ? 'canceled' : '',
          error: canceled ? '已取消' : '',
        })
      } catch (error) {
        const aborted = controller.signal.aborted
        this.store.update(job.id, {
          status: aborted ? 'canceled' : 'failed',
          errorCode: aborted ? 'canceled' : String((error as { code?: string })?.code ?? 'failed'),
          error: aborted ? '已取消' : error instanceof Error ? error.message : String(error),
        })
      } finally {
        this.active.delete(job.id)
        void this.pump()
      }
    })()
  }

  /** 停止队列：中断运行中的任务，不再接受新任务。 */
  shutdown(): void {
    this.closed = true
    for (const controller of this.active.values()) controller.abort()
    this.active.clear()
  }
}
