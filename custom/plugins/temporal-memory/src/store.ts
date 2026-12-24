import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { computeConfidenceWeight, lexicalRelevance, timeDecayFactor } from './scoring.ts'
import type {
  EpisodicReflectionRecord,
  MemoryKind,
  MemorySearchHit,
  MemorySearchOptions,
  TemporalFactRecord,
} from './types.ts'

function mapFactRow(row: Record<string, unknown>): TemporalFactRecord {
  return {
    id: String(row.id),
    domain: String(row.domain),
    topicKey: String(row.topic_key),
    content: String(row.content),
    confidence: Number(row.confidence),
    hitCount: Number(row.hit_count),
    helpedCount: Number(row.helped_count),
    createdAt: Number(row.created_at),
    validAt: Number(row.valid_at),
    invalidAt: row.invalid_at === null ? null : Number(row.invalid_at),
    expiredAt: row.expired_at === null ? null : Number(row.expired_at),
    supersededBy: row.superseded_by === null ? null : String(row.superseded_by),
    source: String(row.source),
  }
}

function mapReflectionRow(row: Record<string, unknown>): EpisodicReflectionRecord {
  return {
    id: String(row.id),
    domain: String(row.domain),
    failureSignature: String(row.failure_signature),
    rootCause: String(row.root_cause),
    lessonRule: String(row.lesson_rule),
    confidence: Number(row.confidence),
    hitCount: Number(row.hit_count),
    helpedCount: Number(row.helped_count),
    createdAt: Number(row.created_at),
    lastUsedAt: Number(row.last_used_at),
  }
}

/**
 * 双时序事实/规则记忆 + 情景反思记忆存储（单文件 SQLite `temporal-memory.sqlite`）。
 * 支持非破坏性冲突覆盖、Point-in-Time 时间点回溯、遗忘衰减检索与生效反馈统计。
 */
export class TemporalMemoryStore {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS temporal_facts (
        id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        topic_key TEXT NOT NULL,
        content TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.7,
        hit_count INTEGER NOT NULL DEFAULT 0,
        helped_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        valid_at INTEGER NOT NULL,
        invalid_at INTEGER,
        expired_at INTEGER,
        superseded_by TEXT,
        source TEXT NOT NULL DEFAULT 'manual'
      );

      CREATE TABLE IF NOT EXISTS episodic_reflections (
        id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        failure_signature TEXT NOT NULL,
        root_cause TEXT NOT NULL,
        lesson_rule TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.7,
        hit_count INTEGER NOT NULL DEFAULT 0,
        helped_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_facts_topic ON temporal_facts(domain, topic_key, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_reflections_domain ON episodic_reflections(domain, failure_signature);
    `)
  }

  /**
   * 写入一条双时序事实/规则。
   * 若同一 (domain, topicKey) 下已存在未覆盖的有效记录，自动将其标记为 expired_at 并记录 superseded_by。
   */
  addFact(input: {
    domain: string
    topicKey: string
    content: string
    validAt?: number
    createdAt?: number
    confidence?: number
    source?: string
  }): { record: TemporalFactRecord; supersededIds: string[] } {
    const now = input.createdAt ?? Date.now()
    const validAt = input.validAt ?? now
    const confidence = Math.max(0.1, Math.min(1, input.confidence ?? 0.75))
    const id = `fact-${randomUUID().slice(0, 12)}`
    const source = input.source ?? 'manual'

    const existing = this.db
      .prepare(
        `SELECT id FROM temporal_facts
         WHERE domain = ? AND topic_key = ? AND expired_at IS NULL AND invalid_at IS NULL`,
      )
      .all(input.domain, input.topicKey) as Array<{ id: string }>

    const supersededIds = existing.map((row) => row.id)
    if (supersededIds.length > 0) {
      const expireStmt = this.db.prepare(
        `UPDATE temporal_facts SET expired_at = ?, superseded_by = ? WHERE id = ?`,
      )
      for (const oldId of supersededIds) {
        expireStmt.run(now, id, oldId)
      }
    }

    this.db
      .prepare(
        `INSERT INTO temporal_facts
          (id, domain, topic_key, content, confidence, hit_count, helped_count, created_at, valid_at, invalid_at, expired_at, superseded_by, source)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, NULL, NULL, NULL, ?)`,
      )
      .run(id, input.domain, input.topicKey, input.content.trim(), confidence, now, validAt, source)

    const row = this.db
      .prepare('SELECT * FROM temporal_facts WHERE id = ?')
      .get(id) as Record<string, unknown>
    return { record: mapFactRow(row), supersededIds }
  }

  /** 显式标记一条事实/规则在现实世界失效（不物理删除，保留审计历史）。 */
  invalidateFact(id: string, invalidAt = Date.now()): boolean {
    const info = this.db
      .prepare('UPDATE temporal_facts SET invalid_at = ? WHERE id = ? AND invalid_at IS NULL')
      .run(invalidAt, id)
    return Number(info.changes) > 0
  }

  /**
   * 按双时序快照查询在指定时间点有效的事实/规则。
   * 条件：valid_at <= asOfMs < invalid_at 且 created_at <= asOfMs < expired_at。
   */
  listActiveFacts(options: { domain?: string; asOfMs?: number } = {}): TemporalFactRecord[] {
    const asOf = options.asOfMs ?? Date.now()
    const clauses = [
      'valid_at <= ?',
      '(invalid_at IS NULL OR invalid_at > ?)',
      'created_at <= ?',
      '(expired_at IS NULL OR expired_at > ?)',
    ]
    const params: Array<string | number> = [asOf, asOf, asOf, asOf]
    if (options.domain) {
      clauses.push('domain = ?')
      params.push(options.domain)
    }
    const rows = this.db
      .prepare(`SELECT * FROM temporal_facts WHERE ${clauses.join(' AND ')} ORDER BY valid_at DESC, created_at DESC, rowid DESC`)
      .all(...params) as Array<Record<string, unknown>>
    return rows.map(mapFactRow)
  }

  /** 查询同一 (domain, topicKey) 的完整冲突覆盖与演化历史。 */
  getTopicTimeline(domain: string, topicKey: string): TemporalFactRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM temporal_facts WHERE domain = ? AND topic_key = ? ORDER BY created_at ASC, rowid ASC')
      .all(domain, topicKey) as Array<Record<string, unknown>>
    return rows.map(mapFactRow)
  }

  /** 写入一条失败轨迹归因的情景反思记录（Reflexion）。 */
  recordReflection(input: {
    domain: string
    failureSignature: string
    rootCause: string
    lessonRule: string
    confidence?: number
    createdAt?: number
  }): EpisodicReflectionRecord {
    const now = input.createdAt ?? Date.now()
    const id = `refl-${randomUUID().slice(0, 12)}`
    const confidence = Math.max(0.1, Math.min(1, input.confidence ?? 0.7))

    this.db
      .prepare(
        `INSERT INTO episodic_reflections
          (id, domain, failure_signature, root_cause, lesson_rule, confidence, hit_count, helped_count, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      )
      .run(id, input.domain, input.failureSignature.trim(), input.rootCause.trim(), input.lessonRule.trim(), confidence, now, now)

    const row = this.db
      .prepare('SELECT * FROM episodic_reflections WHERE id = ?')
      .get(id) as Record<string, unknown>
    return mapReflectionRow(row)
  }

  /** 查询指定领域的全部情景反思记录。 */
  listReflections(domain?: string): EpisodicReflectionRecord[] {
    const rows = domain
      ? (this.db
          .prepare('SELECT * FROM episodic_reflections WHERE domain = ? ORDER BY last_used_at DESC, rowid DESC')
          .all(domain) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM episodic_reflections ORDER BY last_used_at DESC, rowid DESC')
          .all() as Array<Record<string, unknown>>)
    return rows.map(mapReflectionRow)
  }

  /** 回写记忆被注入后的任务成败反馈，用于动态调整置信度权重。 */
  recordOutcome(kind: MemoryKind, id: string, helped: boolean, usedAt = Date.now()): boolean {
    if (kind === 'fact') {
      const info = this.db
        .prepare('UPDATE temporal_facts SET hit_count = hit_count + 1, helped_count = helped_count + ? WHERE id = ?')
        .run(helped ? 1 : 0, id)
      return Number(info.changes) > 0
    }
    const info = this.db
      .prepare(
        'UPDATE episodic_reflections SET hit_count = hit_count + 1, helped_count = helped_count + ?, last_used_at = ? WHERE id = ?',
      )
      .run(helped ? 1 : 0, usedAt, id)
    return Number(info.changes) > 0
  }

  /**
   * 融合双时序有效规则与情景反思，按 `相关性 × 时间衰减 × 置信度` 排序召回。
   */
  searchMemories(query: string, options: MemorySearchOptions = {}): MemorySearchHit[] {
    const nowMs = options.nowMs ?? Date.now()
    const lambda = options.decayLambda ?? 0.02
    const topK = Math.max(1, options.topK ?? 5)
    const minScore = options.minScore ?? 0.05

    const hits: MemorySearchHit[] = []

    for (const fact of this.listActiveFacts({ domain: options.domain, asOfMs: nowMs })) {
      const relevance = lexicalRelevance(query, `${fact.topicKey} ${fact.content}`)
      if (relevance <= 0) continue
      const decayFactor = timeDecayFactor(fact.validAt, nowMs, lambda)
      const confidenceWeight = computeConfidenceWeight(fact.confidence, fact.hitCount, fact.helpedCount)
      const finalScore = relevance * decayFactor * confidenceWeight
      if (finalScore >= minScore) {
        hits.push({
          kind: 'fact',
          id: fact.id,
          domain: fact.domain,
          topicKey: fact.topicKey,
          text: fact.content,
          relevance,
          decayFactor,
          confidenceWeight,
          finalScore,
        })
      }
    }

    for (const refl of this.listReflections(options.domain)) {
      const relevance = lexicalRelevance(query, `${refl.failureSignature} ${refl.rootCause} ${refl.lessonRule}`)
      if (relevance <= 0) continue
      const decayFactor = timeDecayFactor(refl.lastUsedAt, nowMs, lambda)
      const confidenceWeight = computeConfidenceWeight(refl.confidence, refl.hitCount, refl.helpedCount)
      const finalScore = relevance * decayFactor * confidenceWeight
      if (finalScore >= minScore) {
        hits.push({
          kind: 'reflection',
          id: refl.id,
          domain: refl.domain,
          failureSignature: refl.failureSignature,
          text: refl.lessonRule,
          relevance,
          decayFactor,
          confidenceWeight,
          finalScore,
        })
      }
    }

    hits.sort((a, b) => b.finalScore - a.finalScore)
    return hits.slice(0, topK)
  }

  /** 生成适合在 `agent/pre-step` 阶段注入模型上下文的精简记忆提示块。 */
  buildPreStepContext(query: string, options: MemorySearchOptions = {}): string {
    const hits = this.searchMemories(query, options)
    if (hits.length === 0) return ''
    const lines = hits.map((hit) => {
      const tag = hit.kind === 'fact' ? `规则:${hit.topicKey}` : `教训:${hit.failureSignature}`
      return `- [${tag}] ${hit.text} (score=${hit.finalScore.toFixed(2)})`
    })
    return ['以下是与当前任务相关的历史有效记忆与教训：', ...lines].join('\n')
  }

  close(): void {
    this.db.close()
  }
}
