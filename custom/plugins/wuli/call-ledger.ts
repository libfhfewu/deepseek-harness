import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** 单条调用账本写入参数（不保存提示词正文或密钥，仅保存可观测指标）。 */
export interface LedgerRecordInput {
  readonly module: 'studio' | 'canvas' | 'rsi-loop' | 'kb'
  readonly kind: 'llm' | 'image' | 'video' | 'speech'
  readonly provider?: string
  readonly model?: string
  readonly status: 'succeeded' | 'failed'
  readonly latencyMs: number
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cacheHit?: boolean
  readonly fallbackUsed?: boolean
  readonly errorCode?: string
  readonly createdAt?: number
}

/** 按日汇总条目，用于行动中心 7 天趋势图。 */
export interface LedgerDayPoint {
  readonly day: string
  readonly calls: number
  readonly failed: number
  readonly tokens: number
}

/** 按模块汇总条目。 */
export interface LedgerModuleStat {
  readonly module: string
  readonly calls: number
  readonly failed: number
  readonly cacheHits: number
  readonly avgLatencyMs: number
  readonly tokens: number
}

/** 账本聚合摘要。 */
export interface LedgerSummary {
  readonly totals: {
    readonly calls: number
    readonly succeeded: number
    readonly failed: number
    readonly cacheHits: number
    readonly fallbackCount: number
    readonly avgLatencyMs: number
    readonly inputTokens: number
    readonly outputTokens: number
  }
  readonly byDay: ReadonlyArray<LedgerDayPoint>
  readonly byModule: ReadonlyArray<LedgerModuleStat>
}

/** 将时间戳转为本地 YYYY-MM-DD。 */
function dayKeyOf(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * 统一 SQLite LLM 与多模态调用账本：
 * 零外部依赖，跨插件共享同一个 `workbench/ledger.sqlite`（WAL 模式），
 * 用于统计调用成功率、延迟、Token 消耗、缓存命中与故障转移次数。
 */
export class CallLedger {
  private readonly db: DatabaseSync
  private writes = 0

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS llm_call_ledger (
        id TEXT PRIMARY KEY,
        module TEXT NOT NULL,
        kind TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_hit INTEGER NOT NULL DEFAULT 0,
        fallback_used INTEGER NOT NULL DEFAULT 0,
        error_code TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ledger_created ON llm_call_ledger(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ledger_module ON llm_call_ledger(module, created_at DESC);
    `)
  }

  /** 安全写入一条调用记录；失败时吞掉异常，避免可观测性故障影响主业务。 */
  record(entry: LedgerRecordInput): void {
    try {
      const now = entry.createdAt ?? Date.now()
      this.db
        .prepare(`
          INSERT INTO llm_call_ledger (
            id, module, kind, provider, model, status,
            latency_ms, input_tokens, output_tokens, cache_hit, fallback_used, error_code, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          randomUUID(),
          entry.module,
          entry.kind,
          String(entry.provider ?? '').slice(0, 64),
          String(entry.model ?? '').slice(0, 120),
          entry.status,
          Math.max(0, Math.round(entry.latencyMs || 0)),
          Math.max(0, Math.round(entry.inputTokens || 0)),
          Math.max(0, Math.round(entry.outputTokens || 0)),
          entry.cacheHit ? 1 : 0,
          entry.fallbackUsed ? 1 : 0,
          String(entry.errorCode ?? '').slice(0, 48),
          now,
        )
      this.writes += 1
      if (this.writes % 200 === 0) this.prune(now)
    } catch {
      // 可观测埋点失败不阻断生成或推理流程。
    }
  }

  /** 清理超过 90 天或超出 10,000 条的旧日志。 */
  prune(now = Date.now(), maxAgeMs = 90 * 24 * 3600 * 1000, maxRows = 10_000): void {
    this.db.prepare('DELETE FROM llm_call_ledger WHERE created_at < ?').run(now - maxAgeMs)
    this.db
      .prepare(`
        DELETE FROM llm_call_ledger
        WHERE id NOT IN (
          SELECT id FROM llm_call_ledger ORDER BY created_at DESC LIMIT ?
        )
      `)
      .run(Math.max(100, maxRows))
  }

  /** 关闭数据库连接。 */
  close(): void {
    this.db.close()
  }
}

/** 生成空的近 N 天摘要结构。 */
function emptySummary(days: number, now: number): LedgerSummary {
  const byDay: LedgerDayPoint[] = []
  for (let i = days - 1; i >= 0; i -= 1) {
    byDay.push({ day: dayKeyOf(now - i * 86_400_000), calls: 0, failed: 0, tokens: 0 })
  }
  return {
    totals: {
      calls: 0,
      succeeded: 0,
      failed: 0,
      cacheHits: 0,
      fallbackCount: 0,
      avgLatencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
    },
    byDay,
    byModule: [],
  }
}

/** 只读汇总指定账本库近 N 天的调用指标、模块分布与每日趋势。 */
export function readLedgerSummary(dbPath: string, days = 7, now = Date.now()): LedgerSummary {
  const safeDays = Math.max(1, Math.min(30, Math.trunc(days)))
  if (!existsSync(dbPath)) return emptySummary(safeDays, now)
  const startTs = now - (safeDays - 1) * 86_400_000
  const startDate = new Date(startTs)
  startDate.setHours(0, 0, 0, 0)
  const since = startDate.getTime()

  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db
      .prepare(`
        SELECT module, status, latency_ms, input_tokens, output_tokens, cache_hit, fallback_used, created_at
        FROM llm_call_ledger
        WHERE created_at >= ?
        ORDER BY created_at ASC
      `)
      .all(since) as Array<Record<string, unknown>>

    const dayMap = new Map<string, { calls: number; failed: number; tokens: number }>()
    for (let i = safeDays - 1; i >= 0; i -= 1) {
      dayMap.set(dayKeyOf(now - i * 86_400_000), { calls: 0, failed: 0, tokens: 0 })
    }
    const modMap = new Map<string, { calls: number; failed: number; cacheHits: number; latencySum: number; tokens: number }>()
    let succeeded = 0
    let failed = 0
    let cacheHits = 0
    let fallbackCount = 0
    let latencySum = 0
    let inputTokens = 0
    let outputTokens = 0

    for (const row of rows) {
      const mod = String(row.module ?? 'unknown')
      const isFail = String(row.status) === 'failed'
      const lat = Number(row.latency_ms) || 0
      const inTok = Number(row.input_tokens) || 0
      const outTok = Number(row.output_tokens) || 0
      const hit = Number(row.cache_hit) === 1
      const fb = Number(row.fallback_used) === 1

      if (isFail) failed += 1
      else succeeded += 1
      if (hit) cacheHits += 1
      if (fb) fallbackCount += 1
      latencySum += lat
      inputTokens += inTok
      outputTokens += outTok

      const dk = dayKeyOf(Number(row.created_at) || now)
      const dBucket = dayMap.get(dk)
      if (dBucket) {
        dBucket.calls += 1
        if (isFail) dBucket.failed += 1
        dBucket.tokens += inTok + outTok
      }

      const mBucket = modMap.get(mod) ?? { calls: 0, failed: 0, cacheHits: 0, latencySum: 0, tokens: 0 }
      mBucket.calls += 1
      if (isFail) mBucket.failed += 1
      if (hit) mBucket.cacheHits += 1
      mBucket.latencySum += lat
      mBucket.tokens += inTok + outTok
      modMap.set(mod, mBucket)
    }

    const totalCalls = rows.length
    const byDay: LedgerDayPoint[] = Array.from(dayMap.entries()).map(([day, val]) => ({ day, ...val }))
    const byModule: LedgerModuleStat[] = Array.from(modMap.entries())
      .map(([module, val]) => ({
        module,
        calls: val.calls,
        failed: val.failed,
        cacheHits: val.cacheHits,
        avgLatencyMs: val.calls > 0 ? Math.round(val.latencySum / val.calls) : 0,
        tokens: val.tokens,
      }))
      .sort((a, b) => b.calls - a.calls)

    return {
      totals: {
        calls: totalCalls,
        succeeded,
        failed,
        cacheHits,
        fallbackCount,
        avgLatencyMs: totalCalls > 0 ? Math.round(latencySum / totalCalls) : 0,
        inputTokens,
        outputTokens,
      },
      byDay,
      byModule,
    }
  } catch {
    return emptySummary(safeDays, now)
  } finally {
    db?.close()
  }
}
