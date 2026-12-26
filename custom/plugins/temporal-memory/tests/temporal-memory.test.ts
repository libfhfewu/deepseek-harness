import assert from 'node:assert/strict'
import test from 'node:test'
import { detectFactConflicts } from '../src/conflict.ts'
import { TemporalMemoryStore } from '../src/store.ts'

const DAY = 86_400_000

test('双时序规则支持冲突自动覆盖、演化链追踪与时间点回溯查询', (t) => {
  const store = new TemporalMemoryStore(':memory:')
  t.after(() => store.close())

  const t1 = 1_700_000_000_000
  const t2 = t1 + 10 * DAY
  const t3 = t2 + 10 * DAY

  const first = store.addFact({
    domain: 'text2sql',
    topicKey: 'net_revenue_formula',
    content: '订单净收入仅扣除优惠券，不扣除退款金额。',
    createdAt: t1,
    validAt: t1,
    source: 'v0-doc',
  })

  // 10 天后新规则覆盖旧规则，旧记录应保留且写入 expiredAt 与 supersededBy
  const second = store.addFact({
    domain: 'text2sql',
    topicKey: 'net_revenue_formula',
    content: '订单净收入 = 商品总额 - COALESCE(coupon_amount, 0) - COALESCE(退款总额, 0)。',
    createdAt: t2,
    validAt: t2,
    source: 'rsi-v1',
  })

  assert.deepEqual(second.supersededIds, [first.record.id])

  // 时间点回溯到 t1+1天：应该看到旧规则
  const atPast = store.listActiveFacts({ domain: 'text2sql', asOfMs: t1 + DAY })
  assert.equal(atPast.length, 1)
  assert.equal(atPast[0].id, first.record.id)

  // 当前时间 t2+1天：应该只看到新规则
  const atNow = store.listActiveFacts({ domain: 'text2sql', asOfMs: t2 + DAY })
  assert.equal(atNow.length, 1)
  assert.equal(atNow[0].id, second.record.id)

  // 完整演化链保留两条记录
  const timeline = store.getTopicTimeline('text2sql', 'net_revenue_formula')
  assert.equal(timeline.length, 2)
  assert.equal(timeline[0].expiredAt, t2)
  assert.equal(timeline[0].supersededBy, second.record.id)
  assert.equal(timeline[1].expiredAt, null)

  // 显式失效新规则后，t3 时无有效规则
  assert.equal(store.invalidateFact(second.record.id, t3), true)
  assert.equal(store.listActiveFacts({ domain: 'text2sql', asOfMs: t3 + DAY }).length, 0)
})

test('混合检索按相关性、时间衰减与命中置信度加权排序并生成 pre-step 提示块', (t) => {
  const store = new TemporalMemoryStore(':memory:')
  t.after(() => store.close())

  const now = 1_700_100_000_000

  // 较老的退款教训（60 天前）
  const oldRefl = store.recordReflection({
    domain: 'text2sql',
    failureSignature: 'refund_old',
    rootCause: '忽略退款表关联',
    lessonRule: '计算订单净收入时必须 LEFT JOIN refunds 聚合退款总额。',
    createdAt: now - 60 * DAY,
    confidence: 0.7,
  })

  // 较新的退款教训（1 天前，且反馈多次有帮助）
  const freshRefl = store.recordReflection({
    domain: 'text2sql',
    failureSignature: 'refund_null_guard',
    rootCause: '直接相减导致 NULL 传播',
    lessonRule: '计算订单净收入与退款总额时使用 COALESCE 包裹可空字段。',
    createdAt: now - DAY,
    confidence: 0.7,
  })
  store.recordOutcome('reflection', freshRefl.id, true, now)
  store.recordOutcome('reflection', freshRefl.id, true, now)
  store.recordOutcome('reflection', oldRefl.id, false, now - 60 * DAY)

  const hits = store.searchMemories('订单净收入 退款总额', {
    domain: 'text2sql',
    nowMs: now,
    topK: 5,
  })
  assert.equal(hits.length, 2)
  assert.equal(hits[0].id, freshRefl.id)
  assert.ok(hits[0].finalScore > hits[1].finalScore)

  const contextBlock = store.buildPreStepContext('订单净收入 退款总额', {
    domain: 'text2sql',
    nowMs: now,
  })
  assert.match(contextBlock, /历史有效记忆与教训/)
  assert.match(contextBlock, /\[教训:refund_null_guard\]/)
})

test('detectFactConflicts 识别相同主题键与高相似冲突规则', async (t) => {
  const store = new TemporalMemoryStore(':memory:')
  t.after(() => store.close())

  store.addFact({
    domain: 'text2sql',
    topicKey: 'net_revenue',
    content: '订单净收入等于商品总额减去优惠券再减去退款总额。',
  })

  const conflicts = await detectFactConflicts(store, {
    domain: 'text2sql',
    topicKey: 'revenue_alt',
    content: '订单净收入等于商品总额减去优惠券金额。',
    threshold: 0.45,
  })
  assert.ok(conflicts.length >= 1)
  assert.equal(conflicts[0].existing.topicKey, 'net_revenue')
  assert.equal(conflicts[0].verdict, 'conflict')
})
