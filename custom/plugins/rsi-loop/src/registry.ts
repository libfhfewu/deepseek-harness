import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { EvalMetricsSummary } from '../../eval-engine/src/types.ts'
import type { RsiIterationRecord, RsiVersionSnapshot } from './types.ts'

function mapVersionRow(row: Record<string, unknown>): RsiVersionSnapshot {
  return {
    versionId: String(row.version_id),
    domain: String(row.domain),
    parentVersionId: row.parent_version_id === null ? null : String(row.parent_version_id),
    status: String(row.status) as RsiVersionSnapshot['status'],
    promptPatch: String(row.prompt_patch),
    toolHintPatch: String(row.tool_hint_patch),
    rulesSummary: String(row.rules_summary),
    createdAt: Number(row.created_at),
    metrics: row.metrics_json === null ? null : (JSON.parse(String(row.metrics_json)) as EvalMetricsSummary),
    note: String(row.note),
  }
}

/**
 * 版本注册表与 RSI 审计存储（单文件 SQLite `rsi.sqlite`）。
 * 支持记录每个候选/晋升/拒绝版本快照，维护当前生效版本指针并支持一键回滚。
 */
export class RsiRegistryStore {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS rsi_versions (
        version_id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        parent_version_id TEXT,
        status TEXT NOT NULL,
        prompt_patch TEXT NOT NULL DEFAULT '',
        tool_hint_patch TEXT NOT NULL DEFAULT '',
        rules_summary TEXT NOT NULL DEFAULT '',
        metrics_json TEXT,
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rsi_active (
        domain TEXT PRIMARY KEY,
        version_id TEXT NOT NULL REFERENCES rsi_versions(version_id),
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rsi_iterations (
        iteration_id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        base_version_id TEXT NOT NULL,
        selected_version_id TEXT,
        outcome TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rsi_versions_domain ON rsi_versions(domain, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_rsi_iterations_domain ON rsi_iterations(domain, created_at DESC);
    `)
  }

  /** 保存一个版本快照，可选立即设为该领域生效版本。 */
  saveVersion(version: RsiVersionSnapshot, setActive = false): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO rsi_versions
          (version_id, domain, parent_version_id, status, prompt_patch, tool_hint_patch, rules_summary, metrics_json, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        version.versionId,
        version.domain,
        version.parentVersionId,
        version.status,
        version.promptPatch,
        version.toolHintPatch,
        version.rulesSummary,
        version.metrics ? JSON.stringify(version.metrics) : null,
        version.note,
        version.createdAt,
      )
    if (setActive) {
      this.setActiveVersion(version.domain, version.versionId, version.createdAt)
    }
  }

  /** 切换指定领域的当前生效版本指针。 */
  setActiveVersion(domain: string, versionId: string, updatedAt = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO rsi_active (domain, version_id, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET version_id = excluded.version_id, updated_at = excluded.updated_at`,
      )
      .run(domain, versionId, updatedAt)
  }

  /** 读取指定领域当前生效的版本快照。 */
  getActiveVersion(domain: string): RsiVersionSnapshot | undefined {
    const row = this.db
      .prepare(
        `SELECT v.* FROM rsi_active a
         JOIN rsi_versions v ON v.version_id = a.version_id
         WHERE a.domain = ?`,
      )
      .get(domain) as Record<string, unknown> | undefined
    return row ? mapVersionRow(row) : undefined
  }

  /** 读取指定版本快照。 */
  getVersion(versionId: string): RsiVersionSnapshot | undefined {
    const row = this.db
      .prepare('SELECT * FROM rsi_versions WHERE version_id = ?')
      .get(versionId) as Record<string, unknown> | undefined
    return row ? mapVersionRow(row) : undefined
  }

  /** 按时间倒序查询指定领域的版本列表。 */
  listVersions(domain?: string): RsiVersionSnapshot[] {
    const rows = domain
      ? (this.db
          .prepare('SELECT * FROM rsi_versions WHERE domain = ? ORDER BY created_at DESC, rowid DESC')
          .all(domain) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM rsi_versions ORDER BY created_at DESC, rowid DESC')
          .all() as Array<Record<string, unknown>>)
    return rows.map(mapVersionRow)
  }

  /** 手动或自动回滚至指定历史版本。 */
  rollbackTo(domain: string, targetVersionId: string): RsiVersionSnapshot {
    const target = this.getVersion(targetVersionId)
    if (!target || target.domain !== domain) {
      throw new Error(`目标版本不存在或不属于领域 ${domain}: ${targetVersionId}`)
    }
    const current = this.getActiveVersion(domain)
    if (current && current.versionId !== targetVersionId) {
      this.db
        .prepare("UPDATE rsi_versions SET status = 'rolled_back' WHERE version_id = ?")
        .run(current.versionId)
    }
    this.setActiveVersion(domain, targetVersionId)
    return this.getVersion(targetVersionId)!
  }

  /** 保存一轮 RSI 迭代的完整审计记录。 */
  saveIteration(record: RsiIterationRecord): void {
    this.db
      .prepare(
        `INSERT INTO rsi_iterations
          (iteration_id, domain, base_version_id, selected_version_id, outcome, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.iterationId,
        record.domain,
        record.baseVersionId,
        record.selectedVersionId,
        record.outcome,
        JSON.stringify(record),
        record.createdAt,
      )
  }

  /** 按时间倒序查询最近的 RSI 迭代审计日志。 */
  listIterations(domain?: string, limit = 20): RsiIterationRecord[] {
    const safeLimit = Math.max(1, Math.min(100, limit))
    const rows = domain
      ? (this.db
          .prepare('SELECT payload_json FROM rsi_iterations WHERE domain = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
          .all(domain, safeLimit) as Array<{ payload_json: string }>)
      : (this.db
          .prepare('SELECT payload_json FROM rsi_iterations ORDER BY created_at DESC, rowid DESC LIMIT ?')
          .all(safeLimit) as Array<{ payload_json: string }>)
    return rows.map((row) => JSON.parse(row.payload_json) as RsiIterationRecord)
  }

  close(): void {
    this.db.close()
  }
}
