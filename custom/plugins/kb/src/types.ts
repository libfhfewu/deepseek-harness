/**
 * Agentic RAG 知识库插件核心数据结构与配置定义。
 */

/** 知识库插件配置。 */
export interface KnowledgeBaseConfig {
  /** SQLite 数据库文件绝对路径。 */
  dbPath: string
  /** 父块最大字符数，默认 1800。 */
  parentMaxChars?: number
  /** 子块最大字符数，默认 420。 */
  childMaxChars?: number
  /** 子块滑窗重叠字符数，默认 80。 */
  childOverlapChars?: number
  /** OpenAI 兼容 Embedding 服务地址（如 https://api.siliconflow.cn/v1）。 */
  embeddingBaseUrl?: string
  /** Embedding API 密钥。 */
  embeddingApiKey?: string
  /** Embedding 模型名称（如 BAAI/bge-m3）。 */
  embeddingModel?: string
  /** Embedding 批量大小，默认 32。 */
  embeddingBatchSize?: number
  /** Reranker 服务地址（如 https://api.siliconflow.cn/v1/rerank）。 */
  rerankBaseUrl?: string
  /** Reranker API 密钥。 */
  rerankApiKey?: string
  /** Reranker 模型名称（如 BAAI/bge-reranker-v2-m3）。 */
  rerankModel?: string
  /** 外部 API 超时毫秒数，默认 30000。 */
  apiTimeoutMs?: number
  /** 对话自动预检索注入的上下文 Token 预算上限，默认 2500。 */
  maxContextTokens?: number
}

/** 知识库集合概览。 */
export interface KbCollectionSummary {
  id: string
  name: string
  description: string
  documentCount: number
  chunkCount: number
  embeddedChunkCount: number
  createdAt: number
  updatedAt: number
}

/** 文档目录树节点（用于 PageIndex 式“先翻目录再精读”）。 */
export interface TocNode {
  /** 标题层级（1-6）。 */
  level: number
  /** 标题文本。 */
  title: string
  /** 完整章节路径，例如 "二、存储设计 > 2.1 表结构"。 */
  headingPath: string
  /** 该章节对应的起始父块序号（从 0 开始）。 */
  startParentSeq: number
  /** 该章节包含的父块数量。 */
  parentCount: number
}

/** 文档元数据记录。 */
export interface KbDocumentRecord {
  id: string
  collectionId: string
  sourcePath: string
  title: string
  sha256: string
  mtimeMs: number
  toc: TocNode[]
  totalChars: number
  parentCount: number
  chunkCount: number
  updatedAt: number
}

/** 父块（完整语义段落/章节，用于 Small-to-Big 回溯）。 */
export interface KbParentChunk {
  id: string
  docId: string
  seq: number
  headingPath: string
  content: string
}

/** 子块（精准检索单元，带上下文头与可选向量）。 */
export interface KbChildChunk {
  id: string
  parentId: string
  docId: string
  collectionId: string
  seq: number
  headingPath: string
  content: string
  contextText: string
  embedding?: Float32Array
  embeddingModel?: string
}

/** 文档解析结果。 */
export interface ParsedDocument {
  title: string
  content: string
  format: string
}

/** 可插拔文档解析器接口。 */
export type DocumentParser = (filePath: string, buffer: Buffer) => Promise<ParsedDocument>

/** 单次导入结果统计。 */
export interface IngestSummary {
  collection: string
  scanned: number
  ingested: number
  skipped: number
  failed: Array<{ path: string; reason: string }>
  totalChunksWritten: number
  embedded: boolean
}

/** 检索命中项。 */
export interface KbSearchHit {
  rank: number
  score: number
  collection: string
  docId: string
  title: string
  sourcePath: string
  headingPath: string
  parentSeq: number
  snippet: string
  /** 展开父块后的完整章节内容（expandParent 为 true 时填充）。 */
  parentContent?: string
  matchedBy: Array<'fts' | 'vector' | 'rerank'>
}

/** 检索请求参数。 */
export interface KbSearchOptions {
  query: string
  collection?: string
  /** An explicit empty selection matches no documents. */
  collections?: readonly string[]
  topK?: number
  expandParent?: boolean
  signal?: AbortSignal
}

/** 检索响应结果。 */
export interface KbSearchResult {
  mode: 'fts-only' | 'hybrid' | 'hybrid+rerank'
  query: string
  hits: KbSearchHit[]
}
