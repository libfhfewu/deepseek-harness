import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { EvalStore } from '../../eval-engine/src/store.ts'
import { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { buildWorkbenchOverview, DEFAULT_PALETTE_ENTRIES, filterPaletteEntries } from '../src/overview.ts'
import { renderWorkbenchHtml } from '../src/web-ui.ts'

test('buildWorkbenchOverview 在空目录与真实子库下均可安全聚合', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-wb-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const empty = buildWorkbenchOverview(root)
  assert.equal(empty.counts.kbDocuments, 0)
  assert.equal(empty.counts.activeFacts, 0)
  assert.ok(empty.attentionItems.length >= 2)

  // 写入真实双时序记忆与评测数据后，聚合计数应实时更新
  const mem = new TemporalMemoryStore(join(root, 'rsi', 'temporal-memory.sqlite'))
  mem.addFact({ domain: 'personal', topicKey: 'lang', content: '始终使用简体中文' })
  mem.close()

  const ev = new EvalStore(join(root, 'rsi', 'eval.sqlite'))
  ev.close()

  const filled = buildWorkbenchOverview(root)
  assert.equal(filled.counts.activeFacts, 1)

  const html = renderWorkbenchHtml()
  assert.match(html, /行动中心 · 今日概览/)
  assert.match(html, /Ctrl/)
})

test('filterPaletteEntries 支持中英文关键词模糊过滤', () => {
  assert.equal(filterPaletteEntries(DEFAULT_PALETTE_ENTRIES, '').length, DEFAULT_PALETTE_ENTRIES.length)
  assert.deepEqual(
    filterPaletteEntries(DEFAULT_PALETTE_ENTRIES, 'rsi').map((i) => i.id),
    ['nav-rsi'],
  )
  assert.deepEqual(
    filterPaletteEntries(DEFAULT_PALETTE_ENTRIES, '画布').map((i) => i.id),
    ['nav-canvas'],
  )
})
