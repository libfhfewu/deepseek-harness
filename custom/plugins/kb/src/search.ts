import type { HttpReranker, OpenAICompatibleEmbedder } from './embedder.ts'
import type { SqliteKnowledgeStore } from './store-sqlite.ts'
import type { KbSearchHit, KbSearchOptions, KbSearchResult } from './types.ts'

/** RRF 平滑常数（行业标准取 60）。 */
const RRF_K = 60

/**
 * 根据查询特征自适应调整 FTS5 精确词权重与向量语义权重：
 * - 含报错名、代码路径、SQL/标识符等精确特征时抬高 FTS5 权重；
 * - 偏向自然语言概念问答（如“为什么/怎么/区别/原理”）时抬高向量权重。
 */
export function computeAdaptiveWeights(query: string): { fts: number; vector: number; profile: 'exact' | 'semantic' | 'balanced' } {
  const q = query.trim()
  const isExact =
    /[`\\/]|\.[a-z]{1,4}\b|[A-Z][a-z]+[A-Z]|[a-z]+_[a-z]+|\b(?:error|exception|sql|select|insert|update|delete|http|status|\d{3})\b/i.test(q)
  if (isExact) return { fts: 1.35, vector: 0.75, profile: 'exact' }
  const isSemantic = /为什么|怎么|如何|区别|原理|思路|方案|建议|总结|适合/.test(q) && q.length >= 6
  if (isSemantic) return { fts: 0.85, vector: 1.25, profile: 'semantic' }
  return { fts: 1, vector: 1, profile: 'balanced' }
}

interface MergedCandidate {
  chunkId: string
  parentId: string
  docId: string
  collection: string
  title: string
  sourcePath: string
  headingPath: string
  parentSeq: number
  snippet: string
  score: number
  matchedBy: Set<'fts' | 'vector' | 'rerank'>
}

/**
 * 混合检索引擎：
 * 1. FTS5 关键词召回 Top 30；
 * 2. 若启用 Embedding，并行计算向量余弦相似度召回 Top 30；
 * 3. RRF 融合排序；
 * 4. 若启用 Reranker，对前 20 条精排（失败时优雅回退到 RRF 结果）；
 * 5. Small-to-Big 父块回溯，按父块去重返回完整语义上下文。
 */
export async function executeHybridSearch(
  store: SqliteKnowledgeStore,
  embedder: OpenAICompatibleEmbedder,
  reranker: HttpReranker,
  options: KbSearchOptions,
): Promise<KbSearchResult> {
  const query = options.query.trim()
  const topK = Math.max(1, Math.min(20, options.topK ?? 5))
  const expandParent = options.expandParent ?? true

  const names = options.collections ?? (options.collection?.trim() ? [options.collection.trim()] : undefined)
  const ids = names?.flatMap(name => store.findCollectionIdByName(name) ?? [])
  if (ids?.length === 0) {
    return { mode: resolveMode(embedder.enabled, reranker.enabled, false), query, hits: [] }
  }

  const merged = new Map<string, MergedCandidate>()
  const weights = computeAdaptiveWeights(query)

  // 1. 路 1：FTS5 BM25 关键词检索
  const ftsRows = store.searchFts(query, ids, 30)
  ftsRows.forEach((row, index) => {
    const rrf = weights.fts / (RRF_K + index + 1)
    merged.set(row.chunkId, {
      chunkId: row.chunkId,
      parentId: row.parentId,
      docId: row.docId,
      collection: row.collectionName,
      title: row.title,
      sourcePath: row.sourcePath,
      headingPath: row.headingPath,
      parentSeq: row.parentSeq,
      snippet: row.content,
      score: rrf,
      matchedBy: new Set(['fts']),
    })
  })

  // 2. 路 2：可选向量语义检索
  let usedVector = false
  if (embedder.enabled) {
    try {
      const [queryVec] = await embedder.embed([query], options.signal)
      if (queryVec && queryVec.length > 0) {
        const vectorRows = store.listVectorCandidates(ids, queryVec.length, embedder.indexModel)
        if (vectorRows.length > 0) {
          usedVector = true
          const scored = vectorRows
            .map((row) => ({
              row,
              sim: cosineSimilarity(queryVec, row.embedding),
            }))
            .filter((item) => item.sim > 0)
            .sort((a, b) => b.sim - a.sim)
            .slice(0, 30)

          scored.forEach(({ row }, index) => {
            const rrf = weights.vector / (RRF_K + index + 1)
            const existing = merged.get(row.chunkId)
            if (existing) {
              existing.score += rrf
              existing.matchedBy.add('vector')
            } else {
              merged.set(row.chunkId, {
                chunkId: row.chunkId,
                parentId: row.parentId,
                docId: row.docId,
                collection: row.collectionName,
                title: row.title,
                sourcePath: row.sourcePath,
                headingPath: row.headingPath,
                parentSeq: row.parentSeq,
                snippet: row.content,
                score: rrf,
                matchedBy: new Set(['vector']),
              })
            }
          })
        }
      }
    } catch (error) {
      // Embedding 临时失败时降级到 FTS5，不中断检索
      console.warn('[kb] 向量检索失败，已降级为 FTS5 关键词检索:', error)
    }
  }

  let ranked = Array.from(merged.values()).sort((a, b) => b.score - a.score)

  // 3. 可选 Reranker 精排
  let usedRerank = false
  if (reranker.enabled && ranked.length > 1) {
    const candidatesForRerank = ranked.slice(0, 20)
    try {
      const reranked = await reranker.rerank(
        query,
        candidatesForRerank.map((c) => `[${c.title} | ${c.headingPath}]\n${c.snippet}`),
        Math.min(candidatesForRerank.length, topK * 2),
        options.signal,
      )
      if (reranked.length > 0) {
        usedRerank = true
        ranked = reranked
          .filter((item) => item.index >= 0 && item.index < candidatesForRerank.length)
          .sort((a, b) => b.relevanceScore - a.relevanceScore)
          .map((item) => {
            const target = candidatesForRerank[item.index]
            target.score = item.relevanceScore
            target.matchedBy.add('rerank')
            return target
          })
      }
    } catch (error) {
      console.warn('[kb] Reranker 精排失败，已回退到 RRF 排序:', error)
    }
  }

  // 4. 按父块去重（同一父块被多个子块命中时保留最高分的那条），取 Top-K
  const deduped: MergedCandidate[] = []
  const seenParents = new Set<string>()
  for (const item of ranked) {
    if (seenParents.has(item.parentId)) continue
    seenParents.add(item.parentId)
    deduped.push(item)
    if (deduped.length >= topK) break
  }

  // 5. Small-to-Big 父块回溯
  const parentMap = expandParent
    ? store.getParentsByIds(deduped.map((item) => item.parentId))
    : new Map()

  const hits: KbSearchHit[] = deduped.map((item, idx) => ({
    rank: idx + 1,
    score: Number(item.score.toFixed(6)),
    collection: item.collection,
    docId: item.docId,
    title: item.title,
    sourcePath: item.sourcePath,
    headingPath: item.headingPath,
    parentSeq: item.parentSeq,
    snippet: item.snippet,
    parentContent: expandParent ? parentMap.get(item.parentId)?.content : undefined,
    matchedBy: Array.from(item.matchedBy),
  }))

  return {
    mode: resolveMode(usedVector, usedRerank, embedder.enabled),
    query,
    hits,
  }
}

/** 计算两个同维度向量的余弦相似度。 */
function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i]
    const vb = b[i]
    dot += va * vb
    normA += va * va
    normB += vb * vb
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom === 0 ? 0 : dot / denom
}

function resolveMode(
  usedVector: boolean,
  usedRerank: boolean,
  embedderConfigured: boolean,
): KbSearchResult['mode'] {
  if (usedVector && usedRerank) return 'hybrid+rerank'
  if (usedVector || (embedderConfigured && usedRerank)) return 'hybrid'
  return 'fts-only'
}
