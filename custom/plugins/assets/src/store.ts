import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  AssetInput,
  AssetKind,
  AssetLocation,
  AssetMeta,
  AssetPage,
  AssetQuery,
  AssetsConfig,
} from './types.ts'

/** 按文件头识别的内容类型；识别失败时回退为二进制文件。 */
interface SniffedFile {
  mime: string
  ext: string
  kind: AssetKind
}

/** 常见素材格式的魔数，顺序即匹配优先级。 */
const SIGNATURES: ReadonlyArray<{ mime: string; ext: string; kind: AssetKind; match: (buf: Buffer) => boolean }> = [
  { mime: 'image/png', ext: 'png', kind: 'image', match: (buf) => buf.length > 8 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG' },
  { mime: 'image/jpeg', ext: 'jpg', kind: 'image', match: (buf) => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff },
  { mime: 'image/gif', ext: 'gif', kind: 'image', match: (buf) => buf.toString('latin1', 0, 4) === 'GIF8' },
  {
    mime: 'image/webp',
    ext: 'webp',
    kind: 'image',
    match: (buf) => buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP',
  },
  {
    mime: 'audio/wav',
    ext: 'wav',
    kind: 'audio',
    match: (buf) => buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WAVE',
  },
  { mime: 'audio/mpeg', ext: 'mp3', kind: 'audio', match: (buf) => buf.toString('latin1', 0, 3) === 'ID3' },
  { mime: 'video/mp4', ext: 'mp4', kind: 'video', match: (buf) => buf.length > 12 && buf.toString('latin1', 4, 8) === 'ftyp' },
]

/** 按文件头推断内容类型；未知格式保留二进制扩展名，避免自动执行风险。 */
export function sniffFile(bytes: Uint8Array): SniffedFile {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (const signature of SIGNATURES) {
    if (signature.match(buf)) return { mime: signature.mime, ext: signature.ext, kind: signature.kind }
  }
  return { mime: 'application/octet-stream', ext: 'bin', kind: 'document' }
}

/** 把 SQLite 行还原为素材元数据。 */
function toMeta(row: Record<string, unknown>): AssetMeta {
  return {
    id: String(row.id),
    kind: String(row.kind) as AssetKind,
    sha256: String(row.sha256),
    ext: String(row.ext),
    mime: String(row.mime),
    bytes: Number(row.bytes),
    title: String(row.title),
    prompt: String(row.prompt),
    negativePrompt: String(row.negative_prompt),
    provider: String(row.provider),
    model: String(row.model),
    params: parseParams(row.params),
    source: String(row.source) as AssetMeta['source'],
    createdAt: Number(row.created_at),
  }
}

/** 解析参数快照；损坏的 JSON 不应让整条素材不可读。 */
function parseParams(value: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(value ?? '{}')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** 转义 LIKE 通配符，避免用户输入的 % 与 _ 影响匹配范围。 */
function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (char) => `\\${char}`)
}

/**
 * 素材库存储：元数据写入 SQLite，文件内容按 sha256 内容寻址落盘。
 * 相同内容只保留一份文件；删除记录时仅在无其他记录引用同一哈希后移除文件。
 */
export class AssetsStore {
  private readonly db: DatabaseSync
  private readonly rootDir: string

  constructor(config: AssetsConfig) {
    this.rootDir = config.rootDir
    mkdirSync(config.rootDir, { recursive: true })
    mkdirSync(dirname(config.dbPath), { recursive: true })
    this.db = new DatabaseSync(config.dbPath)
    this.initSchema()
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        ext TEXT NOT NULL,
        mime TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        prompt TEXT NOT NULL DEFAULT '',
        negative_prompt TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        params TEXT NOT NULL DEFAULT '{}',
        source TEXT NOT NULL DEFAULT 'upload',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assets_created ON assets(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_assets_kind ON assets(kind, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_assets_sha ON assets(sha256);
    `)
  }

  /** 按哈希计算内容的存储路径，并按前两位分桶。 */
  private filePath(sha256: string, ext: string): string {
    return join(this.rootDir, sha256.slice(0, 2), `${sha256}.${ext}`)
  }

  /** 写入一条素材记录；文件内容已存在时复用，不重复落盘。 */
  put(input: AssetInput): AssetMeta {
    const bytes = Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength)
    if (bytes.length === 0) throw new Error('素材内容为空')
    const sniffed = sniffFile(bytes)
    const mime = input.mime ?? sniffed.mime
    const ext = (input.ext ?? sniffed.ext).replace(/[^a-z0-9]/gi, '').toLowerCase() || sniffed.ext
    const kind = input.kind ?? sniffed.kind
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const path = this.filePath(sha256, ext)
    if (!existsSync(path)) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, bytes)
    }
    const meta: AssetMeta = {
      id: randomUUID(),
      kind,
      sha256,
      ext,
      mime,
      bytes: bytes.length,
      title: input.title?.trim() ?? '',
      prompt: input.prompt ?? '',
      negativePrompt: input.negativePrompt ?? '',
      provider: input.provider ?? '',
      model: input.model ?? '',
      params: input.params ?? {},
      source: input.source ?? 'upload',
      createdAt: Date.now(),
    }
    this.db
      .prepare(`
        INSERT INTO assets (id, kind, sha256, ext, mime, bytes, title, prompt, negative_prompt, provider, model, params, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        meta.id,
        meta.kind,
        meta.sha256,
        meta.ext,
        meta.mime,
        meta.bytes,
        meta.title,
        meta.prompt,
        meta.negativePrompt,
        meta.provider,
        meta.model,
        JSON.stringify(meta.params),
        meta.source,
        meta.createdAt,
      )
    return meta
  }

  /** 读取单条素材元数据。 */
  get(id: string): AssetMeta | undefined {
    const row = this.db.prepare('SELECT * FROM assets WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? toMeta(row) : undefined
  }

  /** 分页列出素材，按创建时间倒序。 */
  list(query: AssetQuery = {}): AssetPage {
    const where: string[] = []
    const params: Array<string | number> = []
    if (query.kind) {
      where.push('kind = ?')
      params.push(query.kind)
    }
    const keyword = query.query?.trim()
    if (keyword) {
      where.push("(title LIKE ? ESCAPE '\\' OR prompt LIKE ? ESCAPE '\\')")
      const pattern = `%${escapeLike(keyword)}%`
      params.push(pattern, pattern)
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 60), 1), 200)
    const offset = Math.max(Math.trunc(query.offset ?? 0), 0)
    const total = Number(
      (this.db.prepare(`SELECT COUNT(*) AS total FROM assets ${clause}`).get(...params) as { total: number }).total,
    )
    const rows = this.db
      .prepare(`SELECT * FROM assets ${clause} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Array<Record<string, unknown>>
    return { items: rows.map(toMeta), total }
  }

  /** 定位素材文件；记录存在但文件缺失时返回 undefined，由调用方报错。 */
  locate(id: string): AssetLocation | undefined {
    const meta = this.get(id)
    if (!meta) return undefined
    const path = this.filePath(meta.sha256, meta.ext)
    if (!existsSync(path)) return undefined
    return { path, mime: meta.mime, filename: this.filename(meta), meta }
  }

  /** 读取素材内容，供生成请求复用参考图等场景。 */
  read(id: string): Uint8Array | undefined {
    const location = this.locate(id)
    return location ? readFileSync(location.path) : undefined
  }

  /** 下载文件名：标题优先，缺失时用 id 前缀加扩展名。 */
  filename(meta: AssetMeta): string {
    const base = meta.title.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    return `${base || `asset-${meta.id.slice(0, 8)}`}.${meta.ext}`
  }

  /** 暴露底层素材存储根目录，用于缩略图统计与清理。 */
  get storageRoot(): string {
    return this.rootDir
  }

  /** 删除一条素材；仅当没有其他记录引用同一内容时才移除文件，并同步删除缩略图缓存。 */
  remove(id: string): boolean {
    const meta = this.get(id)
    if (!meta) return false
    const path = this.filePath(meta.sha256, meta.ext)
    this.db.prepare('DELETE FROM assets WHERE id = ?').run(id)
    const remaining = this.db.prepare('SELECT COUNT(*) AS total FROM assets WHERE sha256 = ?').get(meta.sha256) as {
      total: number
    }
    if (Number(remaining.total) === 0 && existsSync(path)) {
      rmSync(path)
    }
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_')
    const thumbPath = join(dirname(path), '.thumbs', `${safeId}.jpg`)
    if (existsSync(thumbPath)) {
      try {
        rmSync(thumbPath, { force: true })
      } catch {
        // 缩略图清理失败不阻断原素材删除。
      }
    }
    return true
  }

  /** 素材库总量统计，用于界面页脚与排障。 */
  stats(): { total: number; bytes: number; byKind: Record<string, number> } {
    const rows = this.db
      .prepare('SELECT kind, COUNT(*) AS total, COALESCE(SUM(bytes), 0) AS bytes FROM assets GROUP BY kind')
      .all() as Array<{ kind: string; total: number; bytes: number }>
    const byKind: Record<string, number> = {}
    let total = 0
    let bytes = 0
    for (const row of rows) {
      byKind[row.kind] = Number(row.total)
      total += Number(row.total)
      bytes += Number(row.bytes)
    }
    return { total, bytes, byKind }
  }

  /** 关闭数据库连接。 */
  close(): void {
    this.db.close()
  }
}
