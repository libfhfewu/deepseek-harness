import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { EvalMetricsSummary, EvalRunDiff, EvalRunRecord, EvalSplit, TaskEvalResult } from './types.ts'

/**
 * 评测结果持久化存储（单文件 SQLite `eval.sqlite`）。
 * 支持记录每次 run 的五维指标汇总与逐题轨迹，并计算任意两次运行的回归对比。
 */
export class EvalStore {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS eval_runs (
        run_id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        split TEXT NOT NULL,
        version_id TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS eval_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        passed INTEGER NOT NULL,
        reason TEXT NOT NULL,
        result_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_eval_runs_lookup ON eval_runs(domain, split, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_eval_results_run ON eval_results(run_id);
    `)
  }

  /** 保存一次完整的评测运行与逐题轨迹。 */
  saveRun(record: EvalRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO eval_runs (run_id, domain, split, version_id, summary_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.runId,
        record.domain,
        record.split,
        record.versionId,
        JSON.stringify(record.summary),
        record.createdAt,
      )

    const insertResult = this.db.prepare(
      `INSERT INTO eval_results (run_id, task_id, passed, reason, result_json)
       VALUES (?, ?, ?, ?, ?)`,
    )
    for (const item of record.results) {
      insertResult.run(record.runId, item.taskId, item.passed ? 1 : 0, item.reason, JSON.stringify(item))
    }
  }

  /** 读取单次评测运行的完整记录。 */
  getRun(runId: string): EvalRunRecord | undefined {
    const row = this.db
      .prepare('SELECT run_id, domain, split, version_id, summary_json, created_at FROM eval_runs WHERE run_id = ?')
      .get(runId) as Record<string, unknown> | undefined
    if (!row) return undefined

    const items = this.db
      .prepare('SELECT result_json FROM eval_results WHERE run_id = ? ORDER BY id ASC')
      .all(runId) as Array<{ result_json: string }>

    return {
      runId: String(row.run_id),
      domain: String(row.domain),
      split: String(row.split) as EvalSplit,
      versionId: String(row.version_id),
      createdAt: Number(row.created_at),
      summary: JSON.parse(String(row.summary_json)) as EvalMetricsSummary,
      results: items.map((item) => JSON.parse(item.result_json) as TaskEvalResult),
    }
  }

  /** 按时间倒序查询最近的评测运行摘要（不含逐题大轨迹）。 */
  listRuns(filter: { domain?: string; split?: EvalSplit; limit?: number } = {}): Array<Omit<EvalRunRecord, 'results'>> {
    const clauses: string[] = []
    const params: Array<string | number> = []
    if (filter.domain) {
      clauses.push('domain = ?')
      params.push(filter.domain)
    }
    if (filter.split) {
      clauses.push('split = ?')
      params.push(filter.split)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const limit = Math.max(1, Math.min(200, filter.limit ?? 20))
    params.push(limit)

    const rows = this.db
      .prepare(`SELECT run_id, domain, split, version_id, summary_json, created_at FROM eval_runs ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>

    return rows.map((row) => ({
      runId: String(row.run_id),
      domain: String(row.domain),
      split: String(row.split) as EvalSplit,
      versionId: String(row.version_id),
      createdAt: Number(row.created_at),
      summary: JSON.parse(String(row.summary_json)) as EvalMetricsSummary,
    }))
  }

  /** 对比基线与候选两次 run，识别提升样本与回归（pass -> fail）样本。 */
  diffRuns(baselineRunId: string, candidateRunId: string): EvalRunDiff {
    const baseline = this.getRun(baselineRunId)
    const candidate = this.getRun(candidateRunId)
    if (!baseline) throw new Error(`未找到基线评测记录: ${baselineRunId}`)
    if (!candidate) throw new Error(`未找到候选评测记录: ${candidateRunId}`)

    const baseMap = new Map(baseline.results.map((r) => [r.taskId, r]))
    const improvements: string[] = []
    const regressions: string[] = []
    const unchangedPass: string[] = []
    const unchangedFail: string[] = []

    for (const item of candidate.results) {
      const prev = baseMap.get(item.taskId)
      if (!prev) continue
      if (!prev.passed && item.passed) improvements.push(item.taskId)
      else if (prev.passed && !item.passed) regressions.push(item.taskId)
      else if (item.passed) unchangedPass.push(item.taskId)
      else unchangedFail.push(item.taskId)
    }

    return {
      baselineRunId,
      candidateRunId,
      baselineVersion: baseline.versionId,
      candidateVersion: candidate.versionId,
      deltaSuccessRate: candidate.summary.successRate - baseline.summary.successRate,
      deltaToolAccuracy: candidate.summary.toolAccuracy - baseline.summary.toolAccuracy,
      deltaLoopRate: candidate.summary.loopRate - baseline.summary.loopRate,
      deltaAvgRedundantSteps: candidate.summary.avgRedundantSteps - baseline.summary.avgRedundantSteps,
      deltaAvgTokens: candidate.summary.avgTokensPerTask - baseline.summary.avgTokensPerTask,
      improvements,
      regressions,
      unchangedPass,
      unchangedFail,
    }
  }

  close(): void {
    this.db.close()
  }
}
