import type { DatabaseSync } from 'node:sqlite'

/** Text2SQL 客观执行校验结果。 */
export interface SqlScoreResult {
  readonly passed: boolean
  readonly reason: string
  readonly expectedRows?: unknown[][]
  readonly actualRows?: unknown[][]
}

const READ_ONLY_SQL = /^\s*(SELECT|WITH)\b/i
const FORBIDDEN_SQL = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|ATTACH|DETACH|VACUUM|PRAGMA)\b/i

/** 标准化单个单元格值，支持浮点误差容忍与 null 归一化。 */
function normalizeCell(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value)
    return (Math.round(value * 100) / 100).toFixed(2)
  }
  return String(value).trim()
}

/** 将结果集转为按行序列化后的排序签名，消除列别名与无序行影响。 */
function normalizeRows(rows: Array<Record<string, unknown>>, ordered: boolean): string[] {
  const mapped = rows.map((row) => Object.values(row).map(normalizeCell).join('\u0001'))
  return ordered ? mapped : mapped.sort()
}

/**
 * 校验模型生成的 SQL 是否为只读查询且执行结果集与标准 SQL 一致。
 * @param db - 目标只读 SQLite 数据库实例。
 * @param candidateSql - 模型生成的 SQL。
 * @param goldSql - 基准标准 SQL。
 * @param options - 比较选项（ordered 控制是否严格要求行顺序）。
 */
export function scoreText2Sql(
  db: DatabaseSync,
  candidateSql: string,
  goldSql: string,
  options: { ordered?: boolean } = {},
): SqlScoreResult {
  const cleaned = candidateSql.replace(/```sql\s*|```/gi, '').trim().replace(/;+\s*$/, '')
  if (!cleaned) {
    return { passed: false, reason: 'SQL 为空' }
  }
  if (!READ_ONLY_SQL.test(cleaned) || FORBIDDEN_SQL.test(cleaned)) {
    return { passed: false, reason: '拒绝执行非只读或包含危险关键字的 SQL' }
  }

  let expected: Array<Record<string, unknown>>
  try {
    expected = db.prepare(goldSql).all() as Array<Record<string, unknown>>
  } catch (error) {
    return { passed: false, reason: `标准 SQL 执行异常: ${error instanceof Error ? error.message : String(error)}` }
  }

  let actual: Array<Record<string, unknown>>
  try {
    actual = db.prepare(cleaned).all() as Array<Record<string, unknown>>
  } catch (error) {
    return { passed: false, reason: `候选 SQL 执行失败: ${error instanceof Error ? error.message : String(error)}` }
  }

  const ordered = options.ordered ?? /\bORDER\s+BY\b/i.test(goldSql)
  const expectedSig = normalizeRows(expected, ordered)
  const actualSig = normalizeRows(actual, ordered)

  if (expectedSig.length !== actualSig.length) {
    return {
      passed: false,
      reason: `行数不匹配：期望 ${expectedSig.length} 行，实际 ${actualSig.length} 行`,
      expectedRows: expected.map(Object.values),
      actualRows: actual.map(Object.values),
    }
  }

  for (let i = 0; i < expectedSig.length; i += 1) {
    if (expectedSig[i] !== actualSig[i]) {
      return {
        passed: false,
        reason: `第 ${i + 1} 行结果不一致`,
        expectedRows: expected.map(Object.values),
        actualRows: actual.map(Object.values),
      }
    }
  }

  return { passed: true, reason: '结果集完全匹配' }
}
