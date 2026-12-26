import { lexicalRelevance } from './scoring.ts'
import type { TemporalMemoryStore } from './store.ts'
import type { TemporalFactRecord } from './types.ts'

/** 语义冲突检测结果。 */
export interface ConflictCandidate {
  readonly existing: TemporalFactRecord
  readonly similarity: number
  readonly verdict: 'duplicate' | 'conflict' | 'distinct'
  readonly reason: string
}

/**
 * 冲突仲裁器：先用词元相似度粗筛高相似有效规则，再可选调用 LLM 判定同义重复或口径冲突。
 */
export async function detectFactConflicts(
  store: TemporalMemoryStore,
  input: { domain: string; topicKey: string; content: string; threshold?: number },
  arbitrate?: (existing: TemporalFactRecord, candidateContent: string) => Promise<'duplicate' | 'conflict' | 'distinct'>,
): Promise<ConflictCandidate[]> {
  const threshold = input.threshold ?? 0.55
  const active = store.listActiveFacts({ domain: input.domain })
  const results: ConflictCandidate[] = []

  for (const existing of active) {
    if (existing.topicKey === input.topicKey) {
      results.push({
        existing,
        similarity: 1,
        verdict: 'conflict',
        reason: `相同主题键 ${input.topicKey}，自动触发非破坏性覆盖`,
      })
      continue
    }
    // 使用双向平均覆盖率，避免短句子被长句子完全包含时误判为 duplicate。
    const sim = (lexicalRelevance(input.content, existing.content) + lexicalRelevance(existing.content, input.content)) / 2
    if (sim < threshold) continue
    const verdict = arbitrate ? await arbitrate(existing, input.content) : sim >= 0.92 ? 'duplicate' : 'conflict'
    results.push({
      existing,
      similarity: sim,
      verdict,
      reason: arbitrate ? '经仲裁器判定' : `词元相似度 ${sim.toFixed(2)} >= ${threshold}`,
    })
  }
  return results.sort((a, b) => b.similarity - a.similarity)
}
