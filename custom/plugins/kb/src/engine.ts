import { createHash, randomUUID } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chunkDocument } from './chunker.ts'
import { HttpReranker, OpenAICompatibleEmbedder } from './embedder.ts'
import { DocumentParserRegistry } from './parser.ts'
import { executeHybridSearch } from './search.ts'
import { SqliteKnowledgeStore, type StoredModelSettings } from './store-sqlite.ts'
import type {
  IngestSummary,
  KbCollectionSummary,
  KbDocumentRecord,
  KbParentChunk,
  KbSearchOptions,
  KbSearchResult,
  KnowledgeBaseConfig,
} from './types.ts'

/** 递归扫描目录时默认跳过的目录名称。 */
const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.dsh-dev',
  '.dsh-dev-electron',
  'dist',
  'build',
  'lib',
  'coverage',
  '.next',
  '__pycache__',
])

/**
 * 知识库业务引擎（无框架依赖，可直接在单元测试和 Cordis 插件中复用）。
 */
export class KnowledgeBaseEngine {
  readonly store: SqliteKnowledgeStore
  readonly parsers: DocumentParserRegistry
  embedder: OpenAICompatibleEmbedder
  reranker: HttpReranker
  private modelSettings: StoredModelSettings
  private readonly embeddingBatchSize: number
  private readonly apiTimeoutMs: number
  private readonly parentMaxChars: number
  private readonly childMaxChars: number
  private readonly childOverlapChars: number

  constructor(config: KnowledgeBaseConfig) {
    this.store = new SqliteKnowledgeStore(config.dbPath)
    this.parsers = new DocumentParserRegistry()
    this.embeddingBatchSize = config.embeddingBatchSize ?? 32
    this.apiTimeoutMs = config.apiTimeoutMs ?? 30_000
    this.parentMaxChars = config.parentMaxChars ?? 1800
    this.childMaxChars = config.childMaxChars ?? 420
    this.childOverlapChars = config.childOverlapChars ?? 80

    // 优先加载界面保存的持久化模型设置，其次回退到启动配置（环境变量）
    const saved = this.store.getModelSettings()
    this.modelSettings = {
      embeddingBaseUrl: saved?.embeddingBaseUrl || config.embeddingBaseUrl || '',
      embeddingApiKey: saved?.embeddingApiKey || config.embeddingApiKey || '',
      embeddingModel: saved?.embeddingModel || config.embeddingModel || '',
      rerankBaseUrl: saved?.rerankBaseUrl || config.rerankBaseUrl || '',
      rerankApiKey: saved?.rerankApiKey || config.rerankApiKey || '',
      rerankModel: saved?.rerankModel || config.rerankModel || '',
    }

    this.embedder = this.createEmbedder()
    this.reranker = this.createReranker()
  }

  private createEmbedder(): OpenAICompatibleEmbedder {
    return new OpenAICompatibleEmbedder({
      baseUrl: this.modelSettings.embeddingBaseUrl,
      apiKey: this.modelSettings.embeddingApiKey,
      model: this.modelSettings.embeddingModel,
      batchSize: this.embeddingBatchSize,
      timeoutMs: this.apiTimeoutMs,
    })
  }

  private createReranker(): HttpReranker {
    return new HttpReranker({
      baseUrl: this.modelSettings.rerankBaseUrl,
      apiKey: this.modelSettings.rerankApiKey,
      model: this.modelSettings.rerankModel,
      timeoutMs: this.apiTimeoutMs,
    })
  }

  /** 返回界面展示用的模型配置（API Key 脱敏，不回传明文密钥）。 */
  getModelSettingsView(): {
    embeddingBaseUrl: string
    embeddingModel: string
    hasEmbeddingApiKey: boolean
    embeddingApiKeyMasked: string
    rerankBaseUrl: string
    rerankModel: string
    hasRerankApiKey: boolean
    rerankApiKeyMasked: string
  } {
    const mask = (key: string): string => {
      if (!key) return ''
      if (key.length <= 8) return '****'
      return `${key.slice(0, 4)}****${key.slice(-4)}`
    }
    return {
      embeddingBaseUrl: this.modelSettings.embeddingBaseUrl,
      embeddingModel: this.modelSettings.embeddingModel,
      hasEmbeddingApiKey: this.modelSettings.embeddingApiKey.length > 0,
      embeddingApiKeyMasked: mask(this.modelSettings.embeddingApiKey),
      rerankBaseUrl: this.modelSettings.rerankBaseUrl,
      rerankModel: this.modelSettings.rerankModel,
      hasRerankApiKey: this.modelSettings.rerankApiKey.length > 0,
      rerankApiKeyMasked: mask(this.modelSettings.rerankApiKey),
    }
  }

  /** 保存模型配置并热生效（API Key 留空则保留原值；clear*Key 为 true 时清空）。 */
  updateModelSettings(input: {
    embeddingBaseUrl?: string
    embeddingApiKey?: string
    clearEmbeddingApiKey?: boolean
    embeddingModel?: string
    rerankBaseUrl?: string
    rerankApiKey?: string
    clearRerankApiKey?: boolean
    rerankModel?: string
  }): void {
    const nextEmbeddingKey = input.clearEmbeddingApiKey
      ? ''
      : input.embeddingApiKey !== undefined && input.embeddingApiKey.trim() !== ''
        ? input.embeddingApiKey.trim()
        : this.modelSettings.embeddingApiKey

    const nextRerankKey = input.clearRerankApiKey
      ? ''
      : input.rerankApiKey !== undefined && input.rerankApiKey.trim() !== ''
        ? input.rerankApiKey.trim()
        : this.modelSettings.rerankApiKey

    this.modelSettings = {
      embeddingBaseUrl:
        input.embeddingBaseUrl !== undefined
          ? input.embeddingBaseUrl.trim()
          : this.modelSettings.embeddingBaseUrl,
      embeddingApiKey: nextEmbeddingKey,
      embeddingModel:
        input.embeddingModel !== undefined
          ? input.embeddingModel.trim()
          : this.modelSettings.embeddingModel,
      rerankBaseUrl:
        input.rerankBaseUrl !== undefined
          ? input.rerankBaseUrl.trim()
          : this.modelSettings.rerankBaseUrl,
      rerankApiKey: nextRerankKey,
      rerankModel:
        input.rerankModel !== undefined
          ? input.rerankModel.trim()
          : this.modelSettings.rerankModel,
    }

    this.store.saveModelSettings(this.modelSettings)
    this.embedder = this.createEmbedder()
    this.reranker = this.createReranker()
  }

  /** 测试当前 Embedding 与 Rerank 连接是否正常。 */
  async testModelConnection(signal?: AbortSignal): Promise<{
    embedding: { configured: boolean; ok: boolean; dimension?: number; latencyMs?: number; error?: string }
    rerank: { configured: boolean; ok: boolean; latencyMs?: number; error?: string }
  }> {
    const result: {
      embedding: { configured: boolean; ok: boolean; dimension?: number; latencyMs?: number; error?: string }
      rerank: { configured: boolean; ok: boolean; latencyMs?: number; error?: string }
    } = {
      embedding: { configured: this.embedder.enabled, ok: false },
      rerank: { configured: this.reranker.enabled, ok: false },
    }

    if (this.embedder.enabled) {
      const start = Date.now()
      try {
        const [vec] = await this.embedder.embed(['知识库连接测试'], signal)
        result.embedding = {
          configured: true,
          ok: Boolean(vec && vec.length > 0),
          dimension: vec?.length ?? 0,
          latencyMs: Date.now() - start,
        }
      } catch (error) {
        result.embedding = {
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }

    if (this.reranker.enabled) {
      const start = Date.now()
      try {
        const items = await this.reranker.rerank(
          '知识库测试',
          ['这是一段与知识库检索相关的测试文本', '今天天气晴朗'],
          2,
          signal,
        )
        result.rerank = {
          configured: true,
          ok: items.length > 0,
          latencyMs: Date.now() - start,
        }
      } catch (error) {
        result.rerank = {
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }

    return result
  }

  /** 一键对缺失向量或模型变更的切片进行全库/指定库向量化。 */
  async reembedAll(options?: {
    collection?: string
    forceAll?: boolean
    signal?: AbortSignal
  }): Promise<{
    totalTargeted: number
    embeddedCount: number
    model: string
    dimension: number
    durationMs: number
  }> {
    if (!this.embedder.enabled) {
      throw new Error('请先配置并保存有效的 Embedding 服务地址与模型名称')
    }

    const startedAt = Date.now()
    let collectionId: string | undefined
    if (options?.collection?.trim()) {
      collectionId = this.store.findCollectionIdByName(options.collection.trim())
      if (!collectionId) {
        throw new Error(`未找到知识库: ${options.collection}`)
      }
    }

    const targets = this.store.listChunksNeedingEmbedding(this.embedder.model, {
      collectionId,
      forceAll: options?.forceAll,
    })

    if (targets.length === 0) {
      return {
        totalTargeted: 0,
        embeddedCount: 0,
        model: this.embedder.model,
        dimension: 0,
        durationMs: Date.now() - startedAt,
      }
    }

    const vectors = await this.embedder.embed(
      targets.map((t) => t.contextText),
      options?.signal,
    )
    const updates = targets.map((t, idx) => ({
      chunkId: t.chunkId,
      embedding: vectors[idx],
      model: this.embedder.model,
    }))
    this.store.updateChunkEmbeddings(updates)

    return {
      totalTargeted: targets.length,
      embeddedCount: updates.length,
      model: this.embedder.model,
      dimension: vectors[0]?.length ?? 0,
      durationMs: Date.now() - startedAt,
    }
  }

  /** 返回当前配置的检索能力状态。 */
  getCapabilities(): {
    dbPath: string
    embeddingEnabled: boolean
    embeddingModel: string
    rerankEnabled: boolean
    rerankModel: string
  } {
    return {
      dbPath: this.store.dbPath,
      embeddingEnabled: this.embedder.enabled,
      embeddingModel: this.embedder.model,
      rerankEnabled: this.reranker.enabled,
      rerankModel: this.reranker.model,
    }
  }

  /** 列出所有知识库。 */
  listCollections(): KbCollectionSummary[] {
    return this.store.listCollections()
  }

  /** 导入单个文件或整个目录到指定知识库（按 sha256 增量去重）。 */
  async ingest(
    collectionName: string,
    targetPath: string,
    options?: { description?: string; force?: boolean; signal?: AbortSignal },
  ): Promise<IngestSummary> {
    const collection = this.store.ensureCollection(collectionName, options?.description ?? '')
    const absTarget = resolve(targetPath)
    const files = await this.collectFiles(absTarget)

    const summary: IngestSummary = {
      collection: collection.name,
      scanned: files.length,
      ingested: 0,
      skipped: 0,
      failed: [],
      totalChunksWritten: 0,
      embedded: this.embedder.enabled,
    }

    for (const filePath of files) {
      if (options?.signal?.aborted) {
        throw options.signal.reason ?? new DOMException('Aborted', 'AbortError')
      }

      try {
        const fileStat = await stat(filePath)
        const rawBytes = await readFile(filePath)
        const sha256 = createHash('sha256').update(rawBytes).digest('hex')

        if (!options?.force) {
          const existing = this.store.findDocumentByPath(collection.id, filePath)
          if (existing && existing.sha256 === sha256) {
            summary.skipped += 1
            continue
          }
        }

        const parsed = await this.parsers.parseFile(filePath)
        const docId = randomUUID()
        const chunked = chunkDocument(docId, collection.id, parsed.title, parsed.content, {
          parentMaxChars: this.parentMaxChars,
          childMaxChars: this.childMaxChars,
          childOverlapChars: this.childOverlapChars,
        })

        if (chunked.children.length === 0) {
          summary.skipped += 1
          continue
        }

        // 若启用了 Embedding，批量计算子块向量
        if (this.embedder.enabled) {
          const vectors = await this.embedder.embed(
            chunked.children.map((c) => c.contextText),
            options?.signal,
          )
          chunked.children.forEach((child, idx) => {
            child.embedding = vectors[idx]
            child.embeddingModel = this.embedder.model
          })
        }

        const docRecord: KbDocumentRecord = {
          id: docId,
          collectionId: collection.id,
          sourcePath: filePath,
          title: parsed.title,
          sha256,
          mtimeMs: Math.floor(fileStat.mtimeMs),
          toc: chunked.toc,
          totalChars: parsed.content.length,
          parentCount: chunked.parents.length,
          chunkCount: chunked.children.length,
          updatedAt: Date.now(),
        }

        this.store.upsertDocument(docRecord, chunked.parents, chunked.children)
        summary.ingested += 1
        summary.totalChunksWritten += chunked.children.length
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error
        summary.failed.push({
          path: filePath,
          reason: error instanceof Error ? error.message : String(error),
        })
      }
    }

    return summary
  }

  /** 查看文档清单或单篇文档的章节目录树。 */
  getTree(options?: {
    collection?: string
    docId?: string
  }): {
    documents: Array<{
      docId: string
      collection: string
      title: string
      sourcePath: string
      parentCount: number
      chunkCount: number
      toc: KbDocumentRecord['toc']
    }>
  } {
    if (options?.docId) {
      const doc = this.store.getDocumentById(options.docId)
      if (!doc) return { documents: [] }
      return {
        documents: [
          {
            docId: doc.id,
            collection: doc.collectionName,
            title: doc.title,
            sourcePath: doc.sourcePath,
            parentCount: doc.parentCount,
            chunkCount: doc.chunkCount,
            toc: doc.toc,
          },
        ],
      }
    }

    const docs = this.store.listDocuments(options?.collection)
    return {
      documents: docs.map((doc) => ({
        docId: doc.id,
        collection: doc.collectionName,
        title: doc.title,
        sourcePath: doc.sourcePath,
        parentCount: doc.parentCount,
        chunkCount: doc.chunkCount,
        toc: doc.toc,
      })),
    }
  }

  /** 执行混合检索。 */
  async search(options: KbSearchOptions): Promise<KbSearchResult> {
    return executeHybridSearch(this.store, this.embedder, this.reranker, options)
  }

  /** 按文档 ID 与父块序号读取完整章节上下文。 */
  readSections(
    docId: string,
    startSeq: number,
    count = 2,
  ): {
    docId: string
    title: string
    sourcePath: string
    totalParents: number
    sections: KbParentChunk[]
  } | null {
    const doc = this.store.getDocumentById(docId)
    if (!doc) return null
    const safeStart = Math.max(0, startSeq)
    const safeCount = Math.max(1, Math.min(10, count))
    const sections = this.store.readParentSections(docId, safeStart, safeCount)
    return {
      docId: doc.id,
      title: doc.title,
      sourcePath: doc.sourcePath,
      totalParents: doc.parentCount,
      sections,
    }
  }

  /** 删除单篇文档或整个知识库。 */
  delete(options: { docId?: string; collection?: string }): { deleted: boolean; target: string } {
    if (options.docId) {
      return {
        deleted: this.store.deleteDocument(options.docId),
        target: `document:${options.docId}`,
      }
    }
    if (options.collection) {
      return {
        deleted: this.store.deleteCollection(options.collection),
        target: `collection:${options.collection}`,
      }
    }
    return { deleted: false, target: 'none' }
  }

  /** 释放底层 SQLite 连接。 */
  close(): void {
    this.store.close()
  }

  /** 递归收集所有支持解析的文件路径。 */
  private async collectFiles(targetPath: string): Promise<string[]> {
    const info = await stat(targetPath)
    if (info.isFile()) {
      return this.parsers.supports(targetPath) ? [targetPath] : []
    }
    if (!info.isDirectory()) return []

    const collected: string[] = []
    const walk = async (dir: string) => {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (IGNORED_DIRS.has(entry.name)) continue
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(fullPath)
        } else if (entry.isFile() && this.parsers.supports(fullPath)) {
          collected.push(fullPath)
        }
      }
    }
    await walk(targetPath)
    return collected.sort()
  }
}
