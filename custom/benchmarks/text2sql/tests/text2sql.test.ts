import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createEcommerceEvalDb } from '../schema.ts'
import { scoreText2Sql } from '../scorer.ts'

interface RawItem {
  id: string
  split: 'train' | 'hidden_val'
  question: string
  goldSql: string
  expectedSteps: number
  tags: string[]
}

const datasetPath = join(import.meta.dirname, '..', 'dataset.json')
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as {
  domain: string
  version: string
  train: RawItem[]
  hidden_val: RawItem[]
}

test('Text2SQL 基准集中所有标准 SQL 均可执行并通过自身结果集校验', () => {
  const db = createEcommerceEvalDb()
  try {
    const all = [...dataset.train, ...dataset.hidden_val]
    assert.ok(dataset.train.length >= 8, 'train 集至少包含 8 题')
    assert.ok(dataset.hidden_val.length >= 6, 'hidden_val 集至少包含 6 题')

    for (const item of all) {
      const score = scoreText2Sql(db, item.goldSql, item.goldSql)
      assert.equal(score.passed, true, `${item.id} 标准 SQL 校验失败: ${score.reason}`)
    }
  } finally {
    db.close()
  }
})

test('Text2SQL 校验器支持 markdown 围栏剥离、浮点容差、无序行比较并拦截写操作', () => {
  const db = createEcommerceEvalDb()
  try {
    // 剥离 markdown 代码围栏与分号
    const wrapped = scoreText2Sql(
      db,
      "```sql\nSELECT COUNT(*) AS cnt FROM orders WHERE status = 'paid';\n```",
      "SELECT COUNT(*) AS paid_count FROM orders WHERE status = 'paid'",
    )
    assert.equal(wrapped.passed, true)

    // 拦截危险写操作
    const dropRes = scoreText2Sql(db, 'DROP TABLE orders', 'SELECT COUNT(*) FROM orders')
    assert.equal(dropRes.passed, false)
    assert.match(dropRes.reason, /拒绝执行/)

    // 空 SQL
    assert.equal(scoreText2Sql(db, '   ', 'SELECT COUNT(*) FROM orders').passed, false)

    // 行数不匹配
    const wrong = scoreText2Sql(db, 'SELECT id FROM customers LIMIT 1', 'SELECT id FROM customers')
    assert.equal(wrong.passed, false)
    assert.match(wrong.reason, /行数不匹配/)
  } finally {
    db.close()
  }
})
