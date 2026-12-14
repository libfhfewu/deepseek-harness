/**
 * OpenAI 兼容 Embedding 与 Reranker 客户端。
 * 兼容硅基流动、阿里云百炼（DashScope）、智谱 AI、OpenAI 与本地 Ollama；
 * 未配置时自动保持禁用，不影响本地 FTS5 检索运行。
 */

export interface EmbeddingClientConfig {
  indexModel?: string
  baseUrl?: string
  apiKey?: string
  model?: string
  batchSize?: number
  timeoutMs?: number
}

export interface RerankClientConfig {
  baseUrl?: string
  apiKey?: string
  model?: string
  timeoutMs?: number
}

export interface RerankItem {
  index: number
  relevanceScore: number
}

/** OpenAI `/v1/embeddings` 协议客户端（兼容硅基流动、智谱、通义百炼、OpenAI、Ollama）。 */
export class OpenAICompatibleEmbedder {
  readonly indexModel: string
  readonly enabled: boolean
  readonly model: string
  private readonly endpoint: string
  private readonly apiKey: string
  private readonly batchSize: number
  private readonly timeoutMs: number

  constructor(config: EmbeddingClientConfig) {
    const base = (config.baseUrl ?? '').trim().replace(/\/+$/, '')
    const model = (config.model ?? '').trim()
    this.enabled = base.length > 0 && model.length > 0

    // 自动兼容常见地址写法：
    // 1. 阿里云百炼误填 /api/v1 时自动纠偏为 /compatible-mode/v1/embeddings
    // 2. 本地 Ollama 填裸地址 http://127.0.0.1:11434 时自动补 /v1/embeddings
    if (/dashscope\.aliyuncs\.com\/api\/v1$/i.test(base)) {
      this.endpoint = base.replace(/\/api\/v1$/i, '/compatible-mode/v1/embeddings')
    } else if (/^https?:\/\/(127\.0\.0\.1|localhost):11434$/i.test(base)) {
      this.endpoint = `${base}/v1/embeddings`
    } else {
      this.endpoint = base.endsWith('/embeddings') ? base : `${base}/embeddings`
    }

    this.apiKey = (config.apiKey ?? '').trim()
    this.model = model
    this.indexModel = config.indexModel ?? model

    // 阿里云百炼 text-embedding-v3/v4 单次批量上限为 10 条，自动限流避免 400 报错
    const requestedBatch = Math.max(1, config.batchSize ?? 32)
    const isDashScope = /dashscope\.aliyuncs\.com/i.test(this.endpoint)
    this.batchSize = isDashScope ? Math.min(requestedBatch, 10) : requestedBatch
    this.timeoutMs = config.timeoutMs ?? 30_000
  }

  /** 批量计算文本向量，返回与输入顺序一致的 Float32Array 数组。 */
  async embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    if (!this.enabled || texts.length === 0) return []

    const results: Float32Array[] = []
    for (let offset = 0; offset < texts.length; offset += this.batchSize) {
      const batch = texts.slice(offset, offset + this.batchSize)
      const vectors = await this.embedBatch(batch, signal)
      results.push(...vectors)
    }
    return results
  }

  private async embedBatch(batch: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`
    }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify({
        model: this.model,
        input: batch,
      }),
      signal: combined,
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(
        `Embedding 请求失败 (${response.status}) [${this.endpoint}]: ${detail.slice(0, 300)}`,
      )
    }

    const payload = (await response.json()) as {
      data?: Array<{ index: number; embedding: number[] }>
    }
    if (!Array.isArray(payload.data) || payload.data.length !== batch.length) {
      throw new Error('Embedding 响应格式无效：返回的向量数量与输入不匹配')
    }

    const sorted = [...payload.data].sort((a, b) => a.index - b.index)
    return sorted.map((item) => Float32Array.from(item.embedding))
  }
}

/** 通用 Reranker 客户端（兼容 SiliconFlow / Jina / Cohere / 智谱 以及阿里云百炼 DashScope 原生接口）。 */
export class HttpReranker {
  readonly enabled: boolean
  readonly model: string
  private readonly endpoint: string
  private readonly isDashScopeNative: boolean
  private readonly apiKey: string
  private readonly timeoutMs: number

  constructor(config: RerankClientConfig) {
    const base = (config.baseUrl ?? '').trim().replace(/\/+$/, '')
    const model = (config.model ?? '').trim()
    this.enabled = base.length > 0 && model.length > 0

    // 自动识别阿里云百炼 DashScope 原生文本重排接口
    const isDashScopeHost = /dashscope\.aliyuncs\.com/i.test(base)
    const isDashScopeCompatible = /\/compatible-api\//i.test(base)
    this.isDashScopeNative = isDashScopeHost && !isDashScopeCompatible

    if (this.isDashScopeNative) {
      this.endpoint = base.includes('/services/rerank/text-rerank/text-rerank')
        ? base
        : `${base.replace(/\/reranks?$/i, '')}/services/rerank/text-rerank/text-rerank`
    } else if (/\/reranks?$/i.test(base)) {
      this.endpoint = base
    } else if (isDashScopeCompatible) {
      this.endpoint = `${base}/reranks`
    } else {
      this.endpoint = `${base}/rerank`
    }

    this.apiKey = (config.apiKey ?? '').trim()
    this.model = model
    this.timeoutMs = config.timeoutMs ?? 30_000
  }

  /** 对候选文本进行相关性精排。 */
  async rerank(
    query: string,
    documents: string[],
    topN: number,
    signal?: AbortSignal,
  ): Promise<RerankItem[]> {
    if (!this.enabled || documents.length === 0) return []

    const timeoutSignal = AbortSignal.timeout(this.timeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`
    }

    const limit = Math.min(topN, documents.length)
    const requestBody = this.isDashScopeNative
      ? {
          model: this.model,
          input: {
            query,
            documents,
          },
          parameters: {
            top_n: limit,
            return_documents: false,
          },
        }
      : {
          model: this.model,
          query,
          documents,
          top_n: limit,
        }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify(requestBody),
      signal: combined,
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(
        `Rerank 请求失败 (${response.status}) [${this.endpoint}]: ${detail.slice(0, 300)}`,
      )
    }

    const payload = (await response.json()) as {
      results?: Array<{ index: number; relevance_score?: number; score?: number }>
      output?: {
        results?: Array<{ index: number; relevance_score?: number; score?: number }>
      }
    }
    const list = Array.isArray(payload.results)
      ? payload.results
      : Array.isArray(payload.output?.results)
        ? payload.output.results
        : null
    if (!list) {
      throw new Error('Rerank 响应格式无效：缺少 results / output.results 数组')
    }

    return list.map((item) => ({
      index: item.index,
      relevanceScore: item.relevance_score ?? item.score ?? 0,
    }))
  }
}
