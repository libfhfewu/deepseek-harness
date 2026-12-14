/**
 * OpenAI 兼容 Embedding 与 Reranker 客户端。
 * 未配置时自动保持禁用，不影响本地 FTS5 检索运行。
 */

export interface EmbeddingClientConfig {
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

/** OpenAI `/v1/embeddings` 协议客户端（兼容硅基流动、智谱、通义、OpenAI、Ollama）。 */
export class OpenAICompatibleEmbedder {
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
    this.endpoint = base.endsWith('/embeddings') ? base : `${base}/embeddings`
    this.apiKey = (config.apiKey ?? '').trim()
    this.model = model
    this.batchSize = Math.max(1, config.batchSize ?? 32)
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
      headers,
      body: JSON.stringify({
        model: this.model,
        input: batch,
      }),
      signal: combined,
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`Embedding 请求失败 (${response.status}): ${detail.slice(0, 300)}`)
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

/** 通用 Reranker 客户端（兼容 SiliconFlow / Jina / Cohere `/rerank` 接口）。 */
export class HttpReranker {
  readonly enabled: boolean
  readonly model: string
  private readonly endpoint: string
  private readonly apiKey: string
  private readonly timeoutMs: number

  constructor(config: RerankClientConfig) {
    const base = (config.baseUrl ?? '').trim().replace(/\/+$/, '')
    const model = (config.model ?? '').trim()
    this.enabled = base.length > 0 && model.length > 0
    this.endpoint = base.endsWith('/rerank') ? base : `${base}/rerank`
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

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: this.model,
        query,
        documents,
        top_n: Math.min(topN, documents.length),
      }),
      signal: combined,
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`Rerank 请求失败 (${response.status}): ${detail.slice(0, 300)}`)
    }

    const payload = (await response.json()) as {
      results?: Array<{ index: number; relevance_score?: number; score?: number }>
    }
    if (!Array.isArray(payload.results)) {
      throw new Error('Rerank 响应格式无效：缺少 results 数组')
    }

    return payload.results.map((item) => ({
      index: item.index,
      relevanceScore: item.relevance_score ?? item.score ?? 0,
    }))
  }
}
