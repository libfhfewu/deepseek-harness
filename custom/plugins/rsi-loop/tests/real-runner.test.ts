import assert from 'node:assert/strict'
import test from 'node:test'
import { EvalStore } from '../../eval-engine/src/store.ts'
import { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import {
  collectLlmStream,
  parseProposedCandidates,
  RsiRegistryStore,
  runRealText2SqlRsiCycle,
  type RsiLlmCaller,
} from '../src/index.ts'

test('collectLlmStream 仅累加 text-delta，避免结束帧重复携带 text 导致翻倍', async () => {
  async function* mockStream() {
    yield { type: 'text-delta', text: 'SELECT ' }
    yield { type: 'text-delta', text: '1' }
    yield { type: 'done', text: 'SELECT 1', usage: { inputTokens: 12, outputTokens: 3 } }
  }
  const out = await collectLlmStream(mockStream())
  assert.equal(out.text, 'SELECT 1')
  assert.equal(out.inputTokens, 12)
  assert.equal(out.outputTokens, 3)
})

test('parseProposedCandidates 剥离 Markdown 围栏并校验字段', () => {
  const raw = '```json\n' + JSON.stringify({
    candidates: [
      {
        label: 'NULL 安全口径',
        promptPatch: '使用 COALESCE',
        toolHintPatch: '只读查询',
        rulesDelta: [{ topicKey: 'coupon_null', content: 'coupon_amount 可为空' }],
        reflectionsDelta: [{ failureSignature: 'null_sum', rootCause: '漏 COALESCE', lessonRule: '用 COALESCE' }],
      },
    ],
  }) + '\n```'
  const list = parseProposedCandidates(raw, 'real-v1', 2)
  assert.equal(list.length, 1)
  assert.equal(list[0].versionId, 'real-v1-c1')
  assert.equal(list[0].rulesDelta[0].topicKey, 'coupon_null')
  assert.throws(() => parseProposedCandidates('not json', 'real-v1'), /不是合法 JSON/)
})

test('runRealText2SqlRsiCycle 严格隔离 hidden_val、晋升优质候选并写入双时序记忆', async (t) => {
  const evalStore = new EvalStore(':memory:')
  const memoryStore = new TemporalMemoryStore(':memory:')
  const registry = new RsiRegistryStore(':memory:')
  t.after(() => {
    evalStore.close()
    memoryStore.close()
    registry.close()
  })

  const proposerPrompts: string[] = []
  const callLlm: RsiLlmCaller = async ({ system, user }) => {
    // 识别反思提案调用：断言绝不包含任何 hidden_val 题号
    if (system.includes('TextGrad + GEPA')) {
      proposerPrompts.push(user)
      assert.equal(user.includes('t2s-val-'), false, '反思提案器不得接触 hidden_val 题目')
      return {
        text: JSON.stringify({
          candidates: [
            {
              label: '劣质改写',
              promptPatch: 'BAD_PATCH',
              toolHintPatch: '',
              rulesDelta: [],
              reflectionsDelta: [],
            },
            {
              label: '退款与空值修正',
              promptPatch: 'GOOD_PATCH',
              toolHintPatch: '仅执行只读 SELECT',
              rulesDelta: [{ topicKey: 'net_revenue_formula', content: '净收入 = 商品总额 - COALESCE(coupon_amount, 0) - COALESCE(退款, 0)' }],
              reflectionsDelta: [{ failureSignature: 'refund_null', rootCause: '漏退款', lessonRule: '净收入需扣除退款并用 COALESCE' }],
            },
          ],
        }),
        inputTokens: 300,
        outputTokens: 150,
        latencyMs: 200,
      }
    }

    // 模拟不同 Prompt 下的真实 SQL 输出
    const isGood = system.includes('GOOD_PATCH')
    const isBad = system.includes('BAD_PATCH')
    let sql = 'SELECT 0'
    if (user.includes('paid）订单的总数')) {
      sql = "SELECT COUNT(*) AS paid_count FROM orders WHERE status = 'paid'"
    } else if (user.includes('库存为 0')) {
      sql = 'SELECT name, category FROM products WHERE stock = 0 ORDER BY id ASC'
    } else if (user.includes('每个城市的客户数量')) {
      sql = 'SELECT city, COUNT(*) AS customer_count FROM customers GROUP BY city ORDER BY customer_count DESC, city ASC'
    } else if (user.includes('优惠券总金额')) {
      sql = isGood ? "SELECT COALESCE(SUM(COALESCE(coupon_amount, 0)), 0) FROM orders WHERE status = 'paid'" : 'SELECT 0'
    } else if (user.includes('从未下过已支付')) {
      sql = "SELECT name FROM customers WHERE id NOT IN (SELECT customer_id FROM orders WHERE status = 'paid') ORDER BY id ASC"
    } else if (user.includes('销售总件数')) {
      sql = "SELECT p.category, SUM(oi.quantity) AS total_qty FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id WHERE o.status = 'paid' GROUP BY p.category ORDER BY total_qty DESC"
    } else if (user.includes('2026 年 5 月')) {
      sql = "SELECT o.id, c.name FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.status = 'paid' AND o.ordered_at >= '2026-05-01' AND o.ordered_at < '2026-06-01' ORDER BY o.id ASC"
    } else if (user.includes('发生过退款')) {
      sql = 'SELECT r.order_id, r.amount, c.name FROM refunds r JOIN orders o ON o.id = r.order_id JOIN customers c ON c.id = o.customer_id ORDER BY r.amount DESC'
    } else if (user.includes('每个等级')) {
      sql = isBad ? 'SELECT 0' : 'SELECT tier, COUNT(*) AS cnt FROM customers GROUP BY tier ORDER BY tier ASC'
    } else if (user.includes('商品总额')) {
      sql = "SELECT o.id AS order_id, SUM(oi.quantity * oi.unit_price) AS gross_amount FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE o.status = 'paid' GROUP BY o.id ORDER BY o.id ASC"
    } else if (user.includes('不少于 2 笔')) {
      sql = "SELECT c.name, COUNT(*) AS paid_orders FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.status = 'paid' GROUP BY c.id, c.name HAVING COUNT(*) >= 2 ORDER BY paid_orders DESC, c.id ASC"
    } else if (user.includes('退款总金额')) {
      sql = isGood ? 'SELECT COALESCE(SUM(amount), 0) AS total_refund FROM refunds' : 'SELECT 0'
    } else if (user.includes('净收入总额')) {
      sql = isGood
        ? "SELECT ROUND(SUM(oi.gross - COALESCE(o.coupon_amount, 0) - COALESCE(r.refund_amt, 0)), 2) AS net_revenue FROM orders o JOIN (SELECT order_id, SUM(quantity * unit_price) AS gross FROM order_items GROUP BY order_id) oi ON oi.order_id = o.id LEFT JOIN (SELECT order_id, SUM(amount) AS refund_amt FROM refunds GROUP BY order_id) r ON r.order_id = o.id WHERE o.status = 'paid'"
        : 'SELECT 0'
    } else if (user.includes('销量最高')) {
      sql = "SELECT p.name, SUM(oi.quantity) AS total_qty FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id WHERE o.status = 'paid' GROUP BY p.id, p.name ORDER BY total_qty DESC, p.id ASC LIMIT 1"
    }

    return { text: sql, inputTokens: 200, outputTokens: 50, latencyMs: 120 }
  }

  const out = await runRealText2SqlRsiCycle({ callLlm, evalStore, memoryStore, registry })
  assert.equal(out.status, 'completed')
  assert.equal(proposerPrompts.length, 1)
  assert.equal(out.promotedVersionId, 'real-v1-c2')
  assert.equal(registry.getVersion('real-v1-c1')?.status, 'rejected')
  assert.equal(registry.getActiveVersion('text2sql')?.versionId, 'real-v1-c2')
  assert.equal(memoryStore.listActiveFacts({ domain: 'text2sql' }).length, 1)
  assert.equal(memoryStore.listReflections('text2sql').length, 1)
})
