import assert from 'node:assert/strict'
import test from 'node:test'
import { EvalStore } from '../../eval-engine/src/store.ts'
import { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { classifyToolErrors, renderRsiHtml, RsiRegistryStore, runCodeRepairDemoCycle, runText2SqlDemoCycle } from '../src/index.ts'

test('RSI 演示闭环：劣质候选触发门禁拒绝，优质候选晋升并写入双时序演化链，支持一键回滚', async (t) => {
  const evalStore = new EvalStore(':memory:')
  const memoryStore = new TemporalMemoryStore(':memory:')
  const registry = new RsiRegistryStore(':memory:')
  t.after(() => {
    evalStore.close()
    memoryStore.close()
    registry.close()
  })

  const out = await runText2SqlDemoCycle({ evalStore, memoryStore, registry })
  assert.equal(out.baselineVersionId, 'v0')
  assert.equal(out.promotedVersionId, 'v2-promoted')

  // 当前生效版本为晋升后的 v2-promoted
  const active = registry.getActiveVersion('text2sql')
  assert.equal(active?.versionId, 'v2-promoted')
  assert.equal(active?.metrics?.successRate, 1)

  // v1-bad 必须被门禁拒绝（存在回退与 Token 超限）
  const rejected = registry.getVersion('v1-bad')
  assert.equal(rejected?.status, 'rejected')

  // 双时序规则应保留旧口径并由新口径覆盖
  const timeline = memoryStore.getTopicTimeline('text2sql', 'net_revenue_formula')
  assert.equal(timeline.length, 2)
  assert.ok(timeline[0].expiredAt !== null)
  assert.equal(timeline[1].expiredAt, null)

  // 支持一键回滚回基线 v0
  const rolled = registry.rollbackTo('text2sql', 'v0')
  assert.equal(rolled.versionId, 'v0')
  assert.equal(registry.getActiveVersion('text2sql')?.versionId, 'v0')
  assert.equal(registry.getVersion('v2-promoted')?.status, 'rolled_back')

  // 页面 HTML 正常内联样式表与关键节点
  const html = renderRsiHtml()
  assert.match(html, /评测与进化/)
  assert.match(html, /--accent: #1f4e46/)
  assert.match(html, /code-repair/)
})

test('code-repair 双领域演示闭环通过 pass@1 门禁晋升并写入记忆', async (t) => {
  const evalStore = new EvalStore(':memory:')
  const memoryStore = new TemporalMemoryStore(':memory:')
  const registry = new RsiRegistryStore(':memory:')
  t.after(() => {
    evalStore.close()
    memoryStore.close()
    registry.close()
  })
  const out = await runCodeRepairDemoCycle({ evalStore, memoryStore, registry })
  assert.equal(out.baselineVersionId, 'cr-v0')
  assert.equal(out.promotedVersionId, 'cr-v1')
  assert.equal(registry.getActiveVersion('code-repair')?.metrics?.successRate, 1)
  assert.equal(memoryStore.listActiveFacts({ domain: 'code-repair' }).length, 1)
})

test('classifyToolErrors 对工具报错按类型归类，页面含记忆 SVG 时间轴与粘贴回流', () => {
  const tax = classifyToolErrors([
    { toolName: 'kb_search', ok: false, error: '0 hits not found' },
    { toolName: 'fetch_url', ok: false, error: 'request timeout' },
    { toolName: 'sql_exec', ok: false, error: 'JSON parse error' },
    { toolName: 'tool_a', ok: false, error: 'missing required param' },
    { toolName: 'tool_ok', ok: true },
  ])
  assert.deepEqual(tax, {
    retrieval_miss: 1,
    timeout: 1,
    format_error: 1,
    invalid_args: 1,
  })
  const html = renderRsiHtml()
  assert.match(html, /memorySvgBox/)
  assert.match(html, /importTextBtn/)
  assert.match(html, /id="diffModal" class="modal-backdrop hidden"/)
  assert.doesNotMatch(html, /id="diffModal"[^>]*style=/)
})
