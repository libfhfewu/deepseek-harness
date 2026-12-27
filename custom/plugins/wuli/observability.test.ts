import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CallLedger, readLedgerSummary } from './call-ledger.ts'
import { isFallbackEligibleError, ProfileCircuitBreaker } from './circuit-breaker.ts'

test('ProfileCircuitBreaker 达到阈值后熔断并自动降级，冷却后半开探测恢复', () => {
  const breaker = new ProfileCircuitBreaker({ failureThreshold: 3, cooldownMs: 10_000 })
  const profiles = [{ id: 'primary' }, { id: 'backup' }]
  const t0 = 1_700_000_000_000

  assert.deepEqual(breaker.pickCandidates(profiles, 'primary', t0).map((p) => p.id), ['primary', 'backup'])
  breaker.recordFailure('primary', '503 error', t0)
  breaker.recordFailure('primary', '503 error', t0 + 100)
  assert.equal(breaker.stateOf('primary', t0 + 100), 'closed')

  breaker.recordFailure('primary', '503 error', t0 + 200)
  assert.equal(breaker.stateOf('primary', t0 + 200), 'open')
  assert.deepEqual(breaker.pickCandidates(profiles, 'primary', t0 + 500).map((p) => p.id), ['backup'])

  // 冷却结束进入 half-open，放行一次探测
  assert.equal(breaker.stateOf('primary', t0 + 10_500), 'half-open')
  assert.equal(breaker.canAttempt('primary', t0 + 10_500), true)
  assert.equal(breaker.canAttempt('primary', t0 + 10_501), false)

  // 探测成功后恢复 closed，回到首位
  breaker.recordSuccess('primary')
  assert.equal(breaker.stateOf('primary', t0 + 10_600), 'closed')
  assert.deepEqual(breaker.pickCandidates(profiles, 'primary', t0 + 10_600).map((p) => p.id), ['primary', 'backup'])

  // 鉴权/参数错误不应触发跨配置故障转移
  assert.equal(isFallbackEligibleError(Object.assign(new Error('bad key'), { code: 'auth' })), false)
  assert.equal(isFallbackEligibleError(Object.assign(new Error('invalid'), { code: 'invalid-request' })), false)
  assert.equal(isFallbackEligibleError(Object.assign(new Error('rate limited'), { code: 'rate-limit' })), true)
  assert.equal(isFallbackEligibleError(new Error('HTTP 503 服务繁忙')), true)
})

test('CallLedger 写入 SQLite 并按 7 天趋势与模块正确聚合', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wuli-ledger-'))
  const dbPath = join(dir, 'ledger.sqlite')
  const now = Date.now()
  const ledger = new CallLedger(dbPath)
  t.after(() => {
    ledger.close()
    rmSync(dir, { recursive: true, force: true })
  })

  ledger.record({ module: 'studio', kind: 'image', model: 'm1', status: 'succeeded', latencyMs: 1200, fallbackUsed: true, createdAt: now })
  ledger.record({ module: 'canvas', kind: 'llm', model: 'm2', status: 'succeeded', latencyMs: 0, cacheHit: true, inputTokens: 0, outputTokens: 0, createdAt: now })
  ledger.record({ module: 'rsi-loop', kind: 'llm', model: 'm2', status: 'failed', latencyMs: 800, inputTokens: 300, outputTokens: 100, errorCode: 'timeout', createdAt: now - 86_400_000 })

  const summary = readLedgerSummary(dbPath, 7, now)
  assert.equal(summary.totals.calls, 3)
  assert.equal(summary.totals.succeeded, 2)
  assert.equal(summary.totals.failed, 1)
  assert.equal(summary.totals.cacheHits, 1)
  assert.equal(summary.totals.fallbackCount, 1)
  assert.equal(summary.totals.inputTokens, 300)
  assert.equal(summary.totals.outputTokens, 100)
  assert.equal(summary.byDay.length, 7)
  assert.equal(summary.byModule.length, 3)

  // 清理过期记录
  ledger.prune(now + 100 * 86_400_000)
  assert.equal(readLedgerSummary(dbPath, 7, now).totals.calls, 0)
})
