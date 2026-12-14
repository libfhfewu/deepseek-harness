import { createHash, randomUUID } from 'node:crypto'
import { changeProfiles, profileView, ProfileError, type Profile } from '../../wuli/profiles.ts'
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
    this.modelSettings = saved ?? {
      embeddingBaseUrl: config.embeddingBaseUrl ?? '',
      embeddingApiKey: config.embeddingApiKey ?? '',
      embeddingModel: config.embeddingModel ?? '',
      rerankBaseUrl: config.rerankBaseUrl ?? '',
      rerankApiKey: config.rerankApiKey ?? '',
      rerankModel: config.rerankModel ?? '',
    }

    this.embedder = this.createEmbedder()
    this.reranker = this.createReranker()
  }

  private profiles(kind: 'embedding' | 'rerank'): Profile[] {
    const settings = this.modelSettings
    const rows = settings[`${kind}Profiles`]
    if (rows) return rows
    const baseUrl = settings[`${kind}BaseUrl`]
    const model = settings[`${kind}Model`]
    const key = settings[`${kind}ApiKey`]
    return baseUrl || model || key ? [{ id: 'legacy', baseUrl, model, key }] : []
  }

  /** Persist the active selection and backups together, keeping the original settings API in sync. */
  modelProfiles(kind: 'embedding' | 'rerank', input?: unknown) {
    const rows = this.profiles(kind)
    if (input === undefined) return profileView(rows)
    const changed = changeProfiles(rows, input)
    const active = changed[0]
    const next = { ...this.modelSettings }
    next[`${kind}Profiles`] = changed
    next[`${kind}Model`] = active.model
    next[`${kind}BaseUrl`] = active.baseUrl
    next[`${kind}ApiKey`] = active.key
    this.commitSettings(next)
    return profileView(changed)
  }

  private createEmbedder(profile = this.profiles('embedding')[0]): OpenAICompatibleEmbedder {
    const indexModel = profile && profile.id !== 'legacy'
      ? createHash('sha256').update(JSON.stringify([profile.baseUrl, profile.model])).digest('hex')
      : profile?.model
    return new OpenAICompatibleEmbedder({
      baseUrl: profile?.baseUrl,
      apiKey: profile?.key,
      model: profile?.model,
      indexModel,
      batchSize: this.embeddingBatchSize,
      timeoutMs: this.apiTimeoutMs,
    })
  }

  private createReranker(profile = this.profiles('rerank')[0]): HttpReranker {
    let apiKey = profile?.key
    if (!apiKey && profile?.baseUrl) {
      const embProfile = this.profiles('embedding')[0]
      if (embProfile?.key && embProfile?.baseUrl) {
        try {
          if (new URL(embProfile.baseUrl).host.toLowerCase() === new URL(profile.baseUrl).host.toLowerCase()) {
            apiKey = embProfile.key
          }
        } catch {
          // URL 无效时不自动复用
        }
      }
    }
    return new HttpReranker({
      baseUrl: profile?.baseUrl,
      apiKey,
      model: profile?.model,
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
    const previous = this.modelSettings
    const next = { ...previous }
    for (const kind of ['embedding', 'rerank'] as const) {
      const address = `${kind}BaseUrl` as const
      const key = `${kind}ApiKey` as const
      const model = `${kind}Model` as const
      const clear = kind === 'embedding' ? input.clearEmbeddingApiKey : input.clearRerankApiKey
      next[address] = input[address]?.trim() ?? previous[address]
      next[model] = input[model]?.trim() ?? previous[model]
      const retained = next[address] === previous[address] ? previous[key] : ''
      next[key] = clear ? '' : input[key]?.trim() || retained
      const rows = this.profiles(kind)
      if (rows.length || next[address] || next[model] || next[key]) {
        const sameModel = next[address] === previous[address] && next[model] === previous[model]
        const id = rows[0]?.id === 'legacy' && !sameModel ? randomUUID() : rows[0]?.id ?? randomUUID()
        next[`${kind}Profiles`] = [{ id, baseUrl: next[address], model: next[model], key: next[key] }, ...rows.slice(1)]
      }
    }
    this.commitSettings(next)
  }

  private commitSettings(next: StoredModelSettings) {
    this.store.saveModelSettings(next)
    this.modelSettings = next
    this.embedder = this.createEmbedder()
    this.reranker = this.createReranker()
  }

  /** 测试当前 Embedding 与 Rerank 连接是否正常。 */
  async testModelConnection(signal?: AbortSignal, target?: 'embedding' | 'rerank', id?: string): Promise<{
    embedding: { configured: boolean; ok: boolean; dimension?: number; latencyMs?: number; error?: string }
    rerank: { configured: boolean; ok: boolean; latencyMs?: number; error?: string }
  }> {
    const profile = target && id ? this.profiles(target).find(item => item.id === id) : undefined
    if (id && !profile) throw new ProfileError()
    const embedder = target === 'embedding' && profile ? this.createEmbedder(profile) : this.embedder
    const reranker = target === 'rerank' && profile ? this.createReranker(profile) : this.reranker
    const result: {
      embedding: { configured: boolean; ok: boolean; dimension?: number; latencyMs?: number; error?: string }
      rerank: { configured: boolean; ok: boolean; latencyMs?: number; error?: string }
    } = {
      embedding: { configured: embedder.enabled, ok: false },
      rerank: { configured: reranker.enabled, ok: false },
    }

    if (target !== 'rerank' && embedder.enabled) {
      const start = Date.now()
      try {
        const [vec] = await embedder.embed(['知识库连接测试'], signal)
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

    if (target !== 'embedding' && reranker.enabled) {
      const start = Date.now()
      try {
        const items = await reranker.rerank(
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
    const embedder = this.embedder
    if (!embedder.enabled) {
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

    const targets = this.store.listChunksNeedingEmbedding(embedder.indexModel, {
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

    const vectors = await embedder.embed(
      targets.map((t) => t.contextText),
      options?.signal,
    )
    if (this.embedder.indexModel !== embedder.indexModel) throw new Error('向量模型已切换，请重新构建索引')
    const updates = targets.map((t, idx) => ({
      chunkId: t.chunkId,
      embedding: vectors[idx],
      model: embedder.indexModel,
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
    const embedder = this.embedder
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
      embedded: embedder.enabled,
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
        if (embedder.enabled) {
          if (this.embedder.indexModel !== embedder.indexModel) throw new Error('向量模型已切换，请重新导入')
          const vectors = await embedder.embed(
            chunked.children.map((c) => c.contextText),
            options?.signal,
          )
          if (this.embedder.indexModel !== embedder.indexModel) throw new Error('向量模型已切换，请重新导入')
          chunked.children.forEach((child, idx) => {
            child.embedding = vectors[idx]
            child.embeddingModel = embedder.indexModel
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
  async search(options: KbSearchOptions, models: Record<string, string> = {}): Promise<KbSearchResult> {
    const selected = (kind: 'embedding' | 'rerank') => {
      const profile = this.profiles(kind).find(row => row.id === models[kind])
      if (!profile) throw new Error('技能绑定的检索模型已移除，请在技能中心重新选择')
      return profile
    }
    const embedder = models.embedding ? this.createEmbedder(selected('embedding')) : this.embedder
    const reranker = models.rerank ? this.createReranker(selected('rerank')) : this.reranker
    return executeHybridSearch(this.store, embedder, reranker, options)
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
