import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  KbChildChunk,
  KbCollectionSummary,
  KbDocumentRecord,
  KbParentChunk,
  TocNode,
} from './types.ts'

/** FTS5 命中的子块候选行。 */
export interface FtsCandidateRow {
  chunkId: string
  parentId: string
  docId: string
  collectionName: string
  title: string
  sourcePath: string
  headingPath: string
  parentSeq: number
  content: string
  bm25Score: number
}

/** 向量扫描所需的子块行。 */
export interface VectorCandidateRow {
  chunkId: string
  parentId: string
  docId: string
  collectionName: string
  title: string
  sourcePath: string
  headingPath: string
  parentSeq: number
  content: string
  embedding: Float32Array
}

/**
 * 将中英文混合文本切分为适配 SQLite FTS5 的词元串：
 * - 英文/数字/标识符保留完整词元（小写）；
 * - 连续中文生成 2 字 bigram（单字保留单字），避免 unicode61 将整句中文当作单个词导致漏召回。
 */
export function tokenizeForFts(text: string): string {
  const tokens: string[] = []
  const segments = text.toLowerCase().match(/[a-z0-9_]+|[\u4e00-\u9fff]+/g)
  if (!segments) return ''

  for (const seg of segments) {
    if (/^[a-z0-9_]+$/.test(seg)) {
      tokens.push(seg)
    } else if (seg.length === 1) {
      tokens.push(seg)
    } else {
      for (let i = 0; i < seg.length - 1; i += 1) {
        tokens.push(seg.slice(i, i + 2))
      }
    }
  }
  return tokens.join(' ')
}

/** 高频中文问句停用词（避免自然语言问句中的虚词拉偏 FTS5 排序）。 */
const ZH_QUERY_STOP_PHRASES = [
  '请帮我',
  '帮我查一下',
  '帮我看看',
  '帮我总结',
  '查一下',
  '看一下',
  '请问',
  '帮我',
  '一下',
  '什么',
  '哪些',
  '怎么',
  '如何',
  '为什么',
  '是不是',
  '有没有',
  '能否',
  '可以',
  '关于',
  '里面',
  '这里',
  '这篇',
  '这个',
  '那个',
  '这些',
  '那些',
  '主要',
  '内容',
  '总结',
  '概括',
  '介绍',
  '说明',
  '告诉我',
]

const ZH_STOP_CHARS = /[的了呢吗啊吧呀哦嘛么在是有和与及或把被让给向从到为对]/g

/** 将用户查询安全转换为 FTS5 MATCH 表达式（过滤高频问句虚词后按 OR 交由 BM25 排序）。 */
export function buildSafeFtsQuery(query: string): string {
  let cleaned = query.trim()
  for (const phrase of ZH_QUERY_STOP_PHRASES) {
    cleaned = cleaned.split(phrase).join(' ')
  }
  cleaned = cleaned.replace(ZH_STOP_CHARS, ' ')

  let tokenized = tokenizeForFts(cleaned)
  if (!tokenized) {
    // 若整句全是停用词，回退到原始查询分词避免空查询
    tokenized = tokenizeForFts(query)
  }
  if (!tokenized) return ''
  const unique = Array.from(new Set(tokenized.split(' ').filter(Boolean))).slice(0, 32)
  return unique.map((tok) => `"${tok.replace(/"/g, '""')}"`).join(' OR ')
}

/** 持久化在 kb_settings 中的模型配置结构。 */
export interface StoredModelSettings {
  embeddingProfiles?: import('../../wuli/profiles.ts').Profile[]
  rerankProfiles?: import('../../wuli/profiles.ts').Profile[]
  embeddingBaseUrl: string
  embeddingApiKey: string
  embeddingModel: string
  rerankBaseUrl: string
  rerankApiKey: string
  rerankModel: string
}

/** 聊天窗口绑定的知识库检索模式。 */
export interface ChatKbBinding {
  /** off=关闭自动检索, all=检索全部知识库, collection=限定某个知识库。 */
  mode: 'off' | 'all' | 'collection' | 'selected'
  collections?: string[]
  /** mode 为 collection 时生效的知识库名称。 */
  collection: string
}

/**
 * 基于 Node 26 内置 `node:sqlite` 的单文件知识库存储实现。
 */
export class SqliteKnowledgeStore {
  readonly dbPath: string
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    this.dbPath = dbPath
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.initSchema()
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS kb_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kb_documents (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL REFERENCES kb_collections(id) ON DELETE CASCADE,
        source_path TEXT NOT NULL,
        title TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        mtime_ms INTEGER NOT NULL,
        toc_json TEXT NOT NULL,
        total_chars INTEGER NOT NULL,
        parent_count INTEGER NOT NULL,
        chunk_count INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(collection_id, source_path)
      );

      CREATE TABLE IF NOT EXISTS kb_parents (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        heading_path TEXT NOT NULL,
        content TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_kb_parents_doc_seq ON kb_parents(doc_id, seq);

      CREATE TABLE IF NOT EXISTS kb_chunks (
        id TEXT PRIMARY KEY,
        parent_id TEXT NOT NULL REFERENCES kb_parents(id) ON DELETE CASCADE,
        doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
        collection_id TEXT NOT NULL REFERENCES kb_collections(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        heading_path TEXT NOT NULL,
        content TEXT NOT NULL,
        context_text TEXT NOT NULL,
        embedding_blob BLOB,
        embedding_dim INTEGER,
        embedding_model TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_kb_chunks_collection ON kb_chunks(collection_id);
      CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc ON kb_chunks(doc_id);

      CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks_fts USING fts5(
        chunk_id UNINDEXED,
        collection_id UNINDEXED,
        doc_id UNINDEXED,
        tokens
      );

      CREATE TABLE IF NOT EXISTS kb_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
  }

  /** 读取持久化的模型配置（未保存时返回 undefined）。 */
  getModelSettings(): StoredModelSettings | undefined {
    const row = this.db
      .prepare("SELECT value FROM kb_settings WHERE key = 'model_settings'")
      .get() as { value: string } | undefined
    if (!row) return undefined
    try {
      const parsed = JSON.parse(row.value) as Partial<StoredModelSettings>
      return {
        embeddingProfiles: parsed.embeddingProfiles,
        rerankProfiles: parsed.rerankProfiles,
        embeddingBaseUrl: parsed.embeddingBaseUrl ?? '',
        embeddingApiKey: parsed.embeddingApiKey ?? '',
        embeddingModel: parsed.embeddingModel ?? '',
        rerankBaseUrl: parsed.rerankBaseUrl ?? '',
        rerankApiKey: parsed.rerankApiKey ?? '',
        rerankModel: parsed.rerankModel ?? '',
      }
    } catch {
      return undefined
    }
  }

  /** 持久化保存模型配置。 */
  saveModelSettings(settings: StoredModelSettings): void {
    this.db
      .prepare(`
        INSERT INTO kb_settings (key, value, updated_at)
        VALUES ('model_settings', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `)
      .run(JSON.stringify(settings), Date.now())
  }

  /** Skill preferences contain only catalog identifiers, never provider credentials. */
  skillModels(name: string, update?: Record<string, string>): Record<string, string> {
    const key = `skill_models:${name}`
    if (update) {
      this.db.prepare('INSERT OR REPLACE INTO kb_settings (key, value, updated_at) VALUES (?, ?, ?)')
        .run(key, JSON.stringify(update), Date.now())
      return update
    }
    const row = this.db.prepare('SELECT value FROM kb_settings WHERE key = ?').get(key)
    return row ? JSON.parse(String(row.value)) : {}
  }

  /** 读取指定会话（或默认）的知识库绑定状态。 */
  getChatBinding(sessionId?: string): ChatKbBinding {
    const readKey = (key: string): ChatKbBinding | undefined => {
      const row = this.db
        .prepare('SELECT value FROM kb_settings WHERE key = ?')
        .get(key) as { value: string } | undefined
      if (!row) return undefined
      try {
        const parsed = JSON.parse(row.value) as Partial<ChatKbBinding>
        if (parsed.mode === 'selected' && Array.isArray(parsed.collections)) {
          return { mode: 'selected', collections: parsed.collections.filter(name => typeof name === 'string'), collection: '' }
        }
        const mode =
          parsed.mode === 'all' || parsed.mode === 'collection' ? parsed.mode : 'off'
        return { mode, collection: typeof parsed.collection === 'string' ? parsed.collection : '' }
      } catch {
        return undefined
      }
    }

    if (sessionId?.trim()) {
      const specific = readKey(`chat_binding:${sessionId.trim()}`)
      if (specific) return specific
    }
    return readKey('chat_binding:__default__') ?? { mode: 'off', collection: '' }
  }

  /** 保存指定会话（或默认）的知识库绑定状态。 */
  saveChatBinding(binding: ChatKbBinding, sessionId?: string): ChatKbBinding {
    const normalized: ChatKbBinding = {
      mode: binding.mode === 'all' || binding.mode === 'collection' ? binding.mode : 'off',
      collection: binding.mode === 'collection' ? binding.collection.trim() : '',
    }
    if (binding.mode === 'selected') {
      const names = [...new Set(binding.collections)]
      if (!names.length || names.some(name => !this.findCollectionIdByName(name))) throw new Error('请选择已有知识库')
      normalized.mode = 'selected'
      normalized.collections = names
    }
    const key = sessionId?.trim()
      ? `chat_binding:${sessionId.trim()}`
      : 'chat_binding:__default__'
    const now = Date.now()
    this.db
      .prepare(`
        INSERT INTO kb_settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `)
      .run(key, JSON.stringify(normalized), now)
    return normalized
  }

  /** 列出需要补算或重算向量的子块列表。 */
  listChunksNeedingEmbedding(
    targetModel: string,
    options?: { collectionId?: string; forceAll?: boolean },
  ): Array<{ chunkId: string; contextText: string }> {
    const conditions: string[] = []
    const params: string[] = []

    if (options?.collectionId) {
      conditions.push('collection_id = ?')
      params.push(options.collectionId)
    }
    if (!options?.forceAll) {
      conditions.push('(embedding_blob IS NULL OR embedding_model IS NULL OR embedding_model != ?)')
      params.push(targetModel)
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT id AS chunk_id, context_text FROM kb_chunks ${where} ORDER BY doc_id, seq`)
      .all(...params) as Array<{ chunk_id: string; context_text: string }>

    return rows.map((r) => ({ chunkId: r.chunk_id, contextText: r.context_text }))
  }

  /** 事务批量回写子块向量。 */
  updateChunkEmbeddings(
    items: Array<{ chunkId: string; embedding: Float32Array; model: string }>,
  ): void {
    if (items.length === 0) return
    this.db.exec('BEGIN')
    try {
      const stmt = this.db.prepare(`
        UPDATE kb_chunks
        SET embedding_blob = ?, embedding_dim = ?, embedding_model = ?
        WHERE id = ?
      `)
      for (const item of items) {
        const blob = new Uint8Array(
          item.embedding.buffer,
          item.embedding.byteOffset,
          item.embedding.byteLength,
        )
        stmt.run(blob, item.embedding.length, item.model, item.chunkId)
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** 关闭数据库连接。 */
  close(): void {
    this.db.close()
  }

  /** 获取或创建指定名称的知识库集合。 */
  ensureCollection(name: string, description = ''): { id: string; name: string } {
    const cleanName = name.trim()
    if (!cleanName) throw new Error('知识库名称不能为空')

    const existing = this.db
      .prepare('SELECT id, name FROM kb_collections WHERE name = ?')
      .get(cleanName) as { id: string; name: string } | undefined
    if (existing) return existing

    const now = Date.now()
    const id = randomUUID()
    this.db
      .prepare(
        'INSERT INTO kb_collections (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, cleanName, description, now, now)
    return { id, name: cleanName }
  }

  /** 列出所有知识库及其统计信息。 */
  listCollections(): KbCollectionSummary[] {
    const rows = this.db
      .prepare(`
        SELECT
          c.id,
          c.name,
          c.description,
          c.created_at,
          c.updated_at,
          (SELECT COUNT(*) FROM kb_documents d WHERE d.collection_id = c.id) AS doc_count,
          (SELECT COUNT(*) FROM kb_chunks ch WHERE ch.collection_id = c.id) AS chunk_count,
          (SELECT COUNT(*) FROM kb_chunks ch WHERE ch.collection_id = c.id AND ch.embedding_blob IS NOT NULL) AS embedded_count
        FROM kb_collections c
        ORDER BY c.updated_at DESC, c.name ASC
      `)
      .all() as Array<{
      id: string
      name: string
      description: string
      created_at: number
      updated_at: number
      doc_count: number
      chunk_count: number
      embedded_count: number
    }>

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      documentCount: Number(row.doc_count),
      chunkCount: Number(row.chunk_count),
      embeddedChunkCount: Number(row.embedded_count),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }))
  }

  /** 按名称查找知识库 ID。 */
  findCollectionIdByName(name: string): string | undefined {
    const row = this.db
      .prepare('SELECT id FROM kb_collections WHERE name = ?')
      .get(name.trim()) as { id: string } | undefined
    return row?.id
  }

  /** 查询某集合中指定路径的已有文档摘要（用于 sha256 增量判断）。 */
  findDocumentByPath(
    collectionId: string,
    sourcePath: string,
  ): { id: string; sha256: string } | undefined {
    const row = this.db
      .prepare('SELECT id, sha256 FROM kb_documents WHERE collection_id = ? AND source_path = ?')
      .get(collectionId, sourcePath) as { id: string; sha256: string } | undefined
    return row
  }

  /** 在事务内原子写入或替换整篇文档及其父子切片与 FTS 索引。 */
  upsertDocument(
    doc: KbDocumentRecord,
    parents: KbParentChunk[],
    children: KbChildChunk[],
  ): void {
    this.db.exec('BEGIN')
    try {
      // 若同路径旧文档存在，先删除其 FTS 记录和主表记录（外键级联清理 parents/chunks）
      const old = this.findDocumentByPath(doc.collectionId, doc.sourcePath)
      if (old) {
        this.db.prepare('DELETE FROM kb_chunks_fts WHERE doc_id = ?').run(old.id)
        this.db.prepare('DELETE FROM kb_documents WHERE id = ?').run(old.id)
      }

      this.db
        .prepare(`
          INSERT INTO kb_documents (
            id, collection_id, source_path, title, sha256, mtime_ms,
            toc_json, total_chars, parent_count, chunk_count, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          doc.id,
          doc.collectionId,
          doc.sourcePath,
          doc.title,
          doc.sha256,
          doc.mtimeMs,
          JSON.stringify(doc.toc),
          doc.totalChars,
          doc.parentCount,
          doc.chunkCount,
          doc.updatedAt,
        )

      const insertParent = this.db.prepare(`
        INSERT INTO kb_parents (id, doc_id, seq, heading_path, content)
        VALUES (?, ?, ?, ?, ?)
      `)
      for (const parent of parents) {
        insertParent.run(parent.id, parent.docId, parent.seq, parent.headingPath, parent.content)
      }

      const insertChunk = this.db.prepare(`
        INSERT INTO kb_chunks (
          id, parent_id, doc_id, collection_id, seq,
          heading_path, content, context_text,
          embedding_blob, embedding_dim, embedding_model
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const insertFts = this.db.prepare(`
        INSERT INTO kb_chunks_fts (chunk_id, collection_id, doc_id, tokens)
        VALUES (?, ?, ?, ?)
      `)

      for (const chunk of children) {
        const blob = chunk.embedding
          ? new Uint8Array(
              chunk.embedding.buffer,
              chunk.embedding.byteOffset,
              chunk.embedding.byteLength,
            )
          : null
        insertChunk.run(
          chunk.id,
          chunk.parentId,
          chunk.docId,
          chunk.collectionId,
          chunk.seq,
          chunk.headingPath,
          chunk.content,
          chunk.contextText,
          blob,
          chunk.embedding ? chunk.embedding.length : null,
          chunk.embeddingModel ?? null,
        )
        insertFts.run(chunk.id, chunk.collectionId, chunk.docId, tokenizeForFts(chunk.contextText))
      }

      this.db
        .prepare('UPDATE kb_collections SET updated_at = ? WHERE id = ?')
        .run(Date.now(), doc.collectionId)

      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** 列出某个知识库下的全部文档。 */
  listDocuments(collectionName?: string): Array<KbDocumentRecord & { collectionName: string }> {
    const sql = collectionName
      ? `
        SELECT d.*, c.name AS collection_name
        FROM kb_documents d
        JOIN kb_collections c ON c.id = d.collection_id
        WHERE c.name = ?
        ORDER BY d.updated_at DESC
      `
      : `
        SELECT d.*, c.name AS collection_name
        FROM kb_documents d
        JOIN kb_collections c ON c.id = d.collection_id
        ORDER BY d.updated_at DESC
      `
    const rows = (
      collectionName ? this.db.prepare(sql).all(collectionName.trim()) : this.db.prepare(sql).all()
    ) as Array<{
      id: string
      collection_id: string
      collection_name: string
      source_path: string
      title: string
      sha256: string
      mtime_ms: number
      toc_json: string
      total_chars: number
      parent_count: number
      chunk_count: number
      updated_at: number
    }>

    return rows.map((row) => ({
      id: row.id,
      collectionId: row.collection_id,
      collectionName: row.collection_name,
      sourcePath: row.source_path,
      title: row.title,
      sha256: row.sha256,
      mtimeMs: Number(row.mtime_ms),
      toc: JSON.parse(row.toc_json) as TocNode[],
      totalChars: Number(row.total_chars),
      parentCount: Number(row.parent_count),
      chunkCount: Number(row.chunk_count),
      updatedAt: Number(row.updated_at),
    }))
  }

  /** 根据文档 ID 获取文档元数据与目录树。 */
  getDocumentById(docId: string): (KbDocumentRecord & { collectionName: string }) | undefined {
    const row = this.db
      .prepare(`
        SELECT d.*, c.name AS collection_name
        FROM kb_documents d
        JOIN kb_collections c ON c.id = d.collection_id
        WHERE d.id = ?
      `)
      .get(docId) as
      | {
          id: string
          collection_id: string
          collection_name: string
          source_path: string
          title: string
          sha256: string
          mtime_ms: number
          toc_json: string
          total_chars: number
          parent_count: number
          chunk_count: number
          updated_at: number
        }
      | undefined

    if (!row) return undefined
    return {
      id: row.id,
      collectionId: row.collection_id,
      collectionName: row.collection_name,
      sourcePath: row.source_path,
      title: row.title,
      sha256: row.sha256,
      mtimeMs: Number(row.mtime_ms),
      toc: JSON.parse(row.toc_json) as TocNode[],
      totalChars: Number(row.total_chars),
      parentCount: Number(row.parent_count),
      chunkCount: Number(row.chunk_count),
      updatedAt: Number(row.updated_at),
    }
  }

  /** 按父块 ID 批量读取父块正文（用于 Small-to-Big 回溯）。 */
  getParentsByIds(parentIds: string[]): Map<string, KbParentChunk> {
    const map = new Map<string, KbParentChunk>()
    if (parentIds.length === 0) return map
    const placeholders = parentIds.map(() => '?').join(', ')
    const rows = this.db
      .prepare(
        `SELECT id, doc_id, seq, heading_path, content FROM kb_parents WHERE id IN (${placeholders})`,
      )
      .all(...parentIds) as Array<{
      id: string
      doc_id: string
      seq: number
      heading_path: string
      content: string
    }>

    for (const row of rows) {
      map.set(row.id, {
        id: row.id,
        docId: row.doc_id,
        seq: Number(row.seq),
        headingPath: row.heading_path,
        content: row.content,
      })
    }
    return map
  }

  /** 读取文档中指定序号范围的父块（支持精读某章节及前后上下文）。 */
  readParentSections(docId: string, startSeq: number, count: number): KbParentChunk[] {
    const endSeq = startSeq + Math.max(1, count) - 1
    const rows = this.db
      .prepare(`
        SELECT id, doc_id, seq, heading_path, content
        FROM kb_parents
        WHERE doc_id = ? AND seq BETWEEN ? AND ?
        ORDER BY seq ASC
      `)
      .all(docId, startSeq, endSeq) as Array<{
      id: string
      doc_id: string
      seq: number
      heading_path: string
      content: string
    }>

    return rows.map((row) => ({
      id: row.id,
      docId: row.doc_id,
      seq: Number(row.seq),
      headingPath: row.heading_path,
      content: row.content,
    }))
  }

  /** 执行 FTS5 BM25 关键词检索。 */
  searchFts(query: string, ids?: readonly string[], limit = 30): FtsCandidateRow[] {
    const ftsQuery = buildSafeFtsQuery(query)
    if (!ftsQuery) return []

    const sql = `
        SELECT
          ch.id AS chunk_id,
          ch.parent_id,
          ch.doc_id,
          c.name AS collection_name,
          d.title,
          d.source_path,
          ch.heading_path,
          p.seq AS parent_seq,
          ch.content,
          bm25(kb_chunks_fts) AS bm25_score
        FROM kb_chunks_fts
        JOIN kb_chunks ch ON ch.id = kb_chunks_fts.chunk_id
        JOIN kb_parents p ON p.id = ch.parent_id
        JOIN kb_documents d ON d.id = ch.doc_id
        JOIN kb_collections c ON c.id = ch.collection_id
        WHERE kb_chunks_fts MATCH ?
        ${ids ? 'AND ch.collection_id IN (SELECT value FROM json_each(?))' : ''}
        ORDER BY bm25_score ASC
        LIMIT ?
      `

    const rows = (
      ids
        ? this.db.prepare(sql).all(ftsQuery, JSON.stringify(ids), limit)
        : this.db.prepare(sql).all(ftsQuery, limit)
    ) as Array<{
      chunk_id: string
      parent_id: string
      doc_id: string
      collection_name: string
      title: string
      source_path: string
      heading_path: string
      parent_seq: number
      content: string
      bm25_score: number
    }>

    return rows.map((row) => ({
      chunkId: row.chunk_id,
      parentId: row.parent_id,
      docId: row.doc_id,
      collectionName: row.collection_name,
      title: row.title,
      sourcePath: row.source_path,
      headingPath: row.heading_path,
      parentSeq: Number(row.parent_seq),
      content: row.content,
      bm25Score: Number(row.bm25_score),
    }))
  }

  /** 读取带向量的子块列表，供余弦相似度扫描使用。 */
  listVectorCandidates(ids: readonly string[] | undefined, expectedDim: number, model: string): VectorCandidateRow[] {
    const conditions = ['ch.embedding_blob IS NOT NULL', 'ch.embedding_model = ?']
    const params: Array<string | number> = [model]
    if (ids) {
      conditions.push('ch.collection_id IN (SELECT value FROM json_each(?))')
      params.push(JSON.stringify(ids))
    }
    if (expectedDim !== undefined) {
      conditions.push('ch.embedding_dim = ?')
      params.push(expectedDim)
    }

    const sql = `
      SELECT
        ch.id AS chunk_id,
        ch.parent_id,
        ch.doc_id,
        c.name AS collection_name,
        d.title,
        d.source_path,
        ch.heading_path,
        p.seq AS parent_seq,
        ch.content,
        ch.embedding_blob
      FROM kb_chunks ch
      JOIN kb_parents p ON p.id = ch.parent_id
      JOIN kb_documents d ON d.id = ch.doc_id
      JOIN kb_collections c ON c.id = ch.collection_id
      WHERE ${conditions.join(' AND ')}
    `
    const rows = this.db.prepare(sql).all(...params) as Array<{
      chunk_id: string
      parent_id: string
      doc_id: string
      collection_name: string
      title: string
      source_path: string
      heading_path: string
      parent_seq: number
      content: string
      embedding_blob: Uint8Array
    }>

    return rows.map((row) => {
      const bytes = row.embedding_blob
      const aligned = bytes.byteOffset % 4 === 0 ? bytes : new Uint8Array(bytes)
      const embedding = new Float32Array(aligned.buffer, aligned.byteOffset, aligned.byteLength / 4)
      return {
        chunkId: row.chunk_id,
        parentId: row.parent_id,
        docId: row.doc_id,
        collectionName: row.collection_name,
        title: row.title,
        sourcePath: row.source_path,
        headingPath: row.heading_path,
        parentSeq: Number(row.parent_seq),
        content: row.content,
        embedding,
      }
    })
  }

  /** 删除单篇文档。 */
  deleteDocument(docId: string): boolean {
    this.db.exec('BEGIN')
    try {
      this.db.prepare('DELETE FROM kb_chunks_fts WHERE doc_id = ?').run(docId)
      const result = this.db.prepare('DELETE FROM kb_documents WHERE id = ?').run(docId)
      this.db.exec('COMMIT')
      return Number(result.changes) > 0
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** 删除整个知识库及其下所有文档和索引。 */
  deleteCollection(collectionName: string): boolean {
    const collectionId = this.findCollectionIdByName(collectionName)
    if (!collectionId) return false
    this.db.exec('BEGIN')
    try {
      this.db.prepare('DELETE FROM kb_chunks_fts WHERE collection_id = ?').run(collectionId)
      const result = this.db.prepare('DELETE FROM kb_collections WHERE id = ?').run(collectionId)
      this.db.exec('COMMIT')
      return Number(result.changes) > 0
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
