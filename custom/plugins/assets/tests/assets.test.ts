import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { AssetsStore } from '../src/store.ts'

/** 1x1 透明 PNG，用于验证魔数识别与文件落盘。 */
const PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

/** 建立临时素材库，用例结束后关闭连接并清理目录。 */
function withStore(t: test.TestContext): AssetsStore {
  const root = mkdtempSync(join(tmpdir(), 'wuli-assets-'))
  const store = new AssetsStore({ dbPath: join(root, 'assets.sqlite'), rootDir: join(root, 'files') })
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return store
}

test('写入素材按文件头识别类型、标题缺省回退与列表倒序', (t) => {
  const store = withStore(t)
  const first = store.put({ bytes: PNG_BYTES, prompt: '一只橘猫', source: 'image-gen' })
  assert.equal(first.kind, 'image')
  assert.equal(first.mime, 'image/png')
  assert.equal(first.ext, 'png')
  assert.equal(first.bytes, PNG_BYTES.length)
  assert.equal(store.filename(first), `asset-${first.id.slice(0, 8)}.png`)

  const second = store.put({ bytes: PNG_BYTES, title: '封面候选', prompt: '一只橘猫', source: 'image-gen' })
  assert.equal(store.filename(second), '封面候选.png')

  const page = store.list({ kind: 'image' })
  assert.equal(page.total, 2)
  assert.deepEqual(
    page.items.map((item) => item.id),
    [second.id, first.id],
  )
  assert.equal(store.list({ kind: 'video' }).total, 0)
})

test('同毫秒连续写入素材时仍严格按写入倒序返回', (t) => {
  const store = withStore(t)
  const realNow = Date.now
  Date.now = () => 1700000000000
  t.after(() => {
    Date.now = realNow
  })
  const ids: string[] = []
  for (let i = 0; i < 20; i += 1) {
    ids.push(store.put({ bytes: PNG_BYTES, title: `item-${i}` }).id)
  }
  const page = store.list({ kind: 'image', limit: 20 })
  assert.deepEqual(
    page.items.map((item) => item.id),
    [...ids].reverse(),
  )
})

test('相同内容只落一份文件，最后一条记录删除后才移除', (t) => {
  const store = withStore(t)
  const a = store.put({ bytes: PNG_BYTES })
  const b = store.put({ bytes: PNG_BYTES })
  assert.equal(a.sha256, b.sha256)
  const path = store.locate(a.id)?.path
  assert.ok(path && existsSync(path))

  store.remove(a.id)
  assert.ok(path && existsSync(path))
  store.remove(b.id)
  assert.equal(path && existsSync(path), false)
  assert.equal(store.locate(b.id), undefined)
})

test('关键词检索转义通配符，分页受上限保护', (t) => {
  const store = withStore(t)
  store.put({ bytes: PNG_BYTES, title: '100% 纯棉', prompt: '布料' })
  store.put({ bytes: PNG_BYTES, title: '夏日海报', prompt: '海滩 椰树' })
  assert.equal(store.list({ query: '100%' }).total, 1)
  assert.equal(store.list({ query: '%' }).total, 1)
  assert.equal(store.list({ query: '海滩' }).total, 1)
  assert.equal(store.list({ limit: 999 }).items.length, 2)
  assert.equal(store.list({ limit: 1, offset: 1 }).items.length, 1)
  assert.deepEqual(store.stats().byKind, { image: 2 })
})

test('读取并定位素材；记录缺失时返回 undefined', (t) => {
  const store = withStore(t)
  const meta = store.put({ bytes: PNG_BYTES, prompt: '风景', params: { size: '1024x1024', count: 1 } })
  assert.deepEqual(store.get(meta.id)?.params, { size: '1024x1024', count: 1 })
  assert.deepEqual(Buffer.from(store.read(meta.id) ?? []), Buffer.from(PNG_BYTES))
  assert.equal(store.locate('missing'), undefined)
  assert.equal(store.remove('missing'), false)
})

test('删除素材时同步清理同分桶下的缩略图缓存', (t) => {
  const store = withStore(t)
  const meta = store.put({ bytes: PNG_BYTES })
  const loc = store.locate(meta.id)
  assert.ok(loc)
  const thumbDir = join(dirname(loc.path), '.thumbs')
  mkdirSync(thumbDir, { recursive: true })
  const safeId = meta.id.replace(/[^a-zA-Z0-9_-]/g, '_')
  const thumbPath = join(thumbDir, `${safeId}.jpg`)
  writeFileSync(thumbPath, Buffer.from('thumb'))
  assert.equal(existsSync(thumbPath), true)
  assert.equal(store.remove(meta.id), true)
  assert.equal(existsSync(thumbPath), false)
})
