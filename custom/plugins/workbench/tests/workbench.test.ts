import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { AssetsStore } from '../../assets/src/store.ts'
import { StoryboardStore } from '../../canvas/src/store.ts'
import { EvalStore } from '../../eval-engine/src/store.ts'
import { JobStore } from '../../studio/src/jobs.ts'
import { TemporalMemoryStore } from '../../temporal-memory/src/store.ts'
import { CallLedger } from '../../wuli/call-ledger.ts'
import { apply } from '../src/index.ts'
import {
  buildWorkbenchOverview,
  DEFAULT_PALETTE_ENTRIES,
  filterPaletteEntries,
  searchWorkbench,
} from '../src/overview.ts'
import { renderWorkbenchHtml } from '../src/web-ui.ts'

/** 1x1 透明 PNG，用于真实素材库落盘测试。 */
const PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

/** 搭建包含真实各插件子库的临时数据目录。 */
function seedWorkspace(t: test.TestContext): { root: string; backupDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'wuli-wb-'))
  const backupDir = join(root, 'backups')
  t.after(() => rmSync(root, { recursive: true, force: true }))

  // KB 真实表结构：kb_collections / kb_documents / kb_parents / kb_chunks / kb_chunks_fts
  mkdirSync(join(root, 'kb'), { recursive: true })
  const kbDb = new DatabaseSync(join(root, 'kb', 'kb.sqlite'))
  kbDb.exec(`
    CREATE TABLE kb_collections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE kb_documents (
      id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL REFERENCES kb_collections(id) ON DELETE CASCADE,
      source_path TEXT NOT NULL,
      title TEXT NOT NULL,
      sha256 TEXT NOT NULL DEFAULT '',
      mtime_ms INTEGER NOT NULL DEFAULT 0,
      toc_json TEXT NOT NULL DEFAULT '[]',
      total_chars INTEGER NOT NULL DEFAULT 0,
      parent_count INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE kb_parents (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      heading_path TEXT NOT NULL,
      content TEXT NOT NULL
    );
    CREATE TABLE kb_chunks (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES kb_parents(id) ON DELETE CASCADE,
      doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
      collection_id TEXT NOT NULL REFERENCES kb_collections(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      heading_path TEXT NOT NULL,
      content TEXT NOT NULL,
      context_text TEXT NOT NULL,
      embedding_blob BLOB,
      embedding_dim INTEGER,
      embedding_model TEXT
    );
    CREATE VIRTUAL TABLE kb_chunks_fts USING fts5(chunk_id UNINDEXED, collection_id UNINDEXED, doc_id UNINDEXED, tokens);
    INSERT INTO kb_collections (id, name, description, created_at, updated_at) VALUES ('c1', '技术笔记', '', 1000, 1000);
    INSERT INTO kb_documents (id, collection_id, source_path, title, updated_at)
      VALUES ('d1', 'c1', '/docs/rag.md', '混合检索 100% 指南', 1000);
  `)
  kbDb.close()

  // Assets 真实存储 + .thumbs 衍生缓存
  const assets = new AssetsStore({ dbPath: join(root, 'assets', 'assets.sqlite'), rootDir: join(root, 'assets', 'files') })
  const img = assets.put({ bytes: PNG_BYTES, title: '霓虹雨夜封面', prompt: '赛博朋克猫' })
  const loc = assets.locate(img.id)
  if (loc) {
    const thumbDir = join(root, 'assets', 'files', img.sha256.slice(0, 2), '.thumbs')
    mkdirSync(thumbDir, { recursive: true })
    writeFileSync(join(thumbDir, `${img.id}.jpg`), Buffer.alloc(128))
  }
  assets.close()

  // Studio 真实表结构：studio_jobs（含失败的图片任务与进行中视频任务）
  const jobs = new JobStore(join(root, 'studio', 'studio.sqlite'))
  const failedImg = jobs.insert({
    prompt: '雨夜便利店门口',
    negativePrompt: '模糊',
    size: '1024x1024',
    count: 2,
    presetId: 'openai-compatible',
    profileId: 'img-1',
    model: 'demo-img',
    baseUrl: 'https://example.com/v1',
    referenceId: '',
  })
  jobs.update(failedImg.id, { status: 'failed', errorCode: 'timeout', error: '请求超时' })
  const runningVid = jobs.insert({
    kind: 'video',
    prompt: '缓慢推近镜头',
    negativePrompt: '',
    size: '768P',
    count: 1,
    duration: 6,
    resolution: '1080P',
    ratio: '16:9',
    presetId: 'minimax-video',
    profileId: 'vid-1',
    model: 'demo-vid',
    baseUrl: 'https://example.com/v1',
    referenceId: '',
  })
  jobs.update(runningVid.id, { status: 'running' })
  jobs.close()

  // Canvas 真实表结构：项目、失败镜头、全局角色与省 Token 统计 + render-cache
  const canvas = new StoryboardStore(join(root, 'canvas', 'canvas.sqlite'))
  const proj = canvas.createProject('雨夜猫短片', '9:16')
  const failedShot = canvas.createShot({ projectId: proj.id, x: 0, y: 0, type: 'image', prompt: '失败镜头' })
  canvas.updateShot(failedShot.id, { status: 'failed', error: '超时' })
  canvas.saveGlobalSubject({ name: '主角小满', appearance: '红色风衣，利落短发', refAssetIds: [img.id] })
  canvas.incrementOptStat('compressedChars', 240)
  canvas.incrementOptStat('savedPromptTokens', 88)
  canvas.incrementOptStat('llmCacheHits', 5)
  canvas.incrementOptStat('genCacheHits', 3)
  canvas.close()
  mkdirSync(join(root, 'canvas', 'render-cache'), { recursive: true })
  writeFileSync(join(root, 'canvas', 'render-cache', 'seg1.mp4'), Buffer.alloc(256))

  // 双时序记忆 + 评测库
  const mem = new TemporalMemoryStore(join(root, 'rsi', 'temporal-memory.sqlite'))
  mem.addFact({ domain: 'personal', topicKey: 'reply_lang', content: '始终使用简体中文回复' })
  mem.close()
  const ev = new EvalStore(join(root, 'rsi', 'eval.sqlite'))
  ev.close()

  // 备份目录
  mkdirSync(join(backupDir, '20261227'), { recursive: true })
  writeFileSync(join(backupDir, '20261227', 'wuli-data-20261227.tar.gz'), Buffer.alloc(512))

  // 统一调用账本
  const ledger = new CallLedger(join(root, 'workbench', 'ledger.sqlite'))
  ledger.record({ module: 'studio', kind: 'image', model: 'demo-img', status: 'succeeded', latencyMs: 900, fallbackUsed: true })
  ledger.record({ module: 'canvas', kind: 'llm', model: 'demo-llm', status: 'succeeded', latencyMs: 0, cacheHit: true, inputTokens: 120, outputTokens: 80 })
  ledger.close()

  return { root, backupDir }
}

test('buildWorkbenchOverview 在空目录与真实子库下均可准确聚合表数据、Token 总账与健康探针', (t) => {
  const emptyRoot = mkdtempSync(join(tmpdir(), 'wuli-wb-empty-'))
  t.after(() => rmSync(emptyRoot, { recursive: true, force: true }))
  const empty = buildWorkbenchOverview(emptyRoot, { skipFfmpegProbe: true })
  assert.equal(empty.counts.kbDocuments, 0)
  assert.equal(empty.counts.studioFailed, 0)
  assert.equal(empty.health.lastBackup, null)
  assert.ok(empty.attentionItems.length >= 2)

  const { root, backupDir } = seedWorkspace(t)
  const data = buildWorkbenchOverview(root, { backupDir, skipFfmpegProbe: true })
  assert.equal(data.counts.kbCollections, 1)
  assert.equal(data.counts.kbDocuments, 1)
  assert.equal(data.counts.assets, 1)
  assert.equal(data.counts.studioRunning, 1)
  assert.equal(data.counts.studioFailed, 1)
  assert.equal(data.counts.canvasProjects, 1)
  assert.equal(data.counts.canvasFailed, 1)
  assert.equal(data.counts.globalSubjects, 1)
  assert.equal(data.counts.activeFacts, 1)

  assert.deepEqual(data.tokenStats, {
    compressedChars: 240,
    savedPromptTokens: 88,
    llmCacheHits: 5,
    genCacheHits: 3,
  })

  assert.equal(data.health.storage.assetsBytes, PNG_BYTES.length)
  assert.equal(data.health.storage.cacheBytes, 128 + 256)
  assert.ok(data.health.storage.dbBytes > 0)
  assert.equal(data.health.lastBackup?.name, 'wuli-data-20261227.tar.gz')
  assert.equal(data.health.lastBackup?.bytes, 512)
  assert.equal(data.ledger.totals.calls, 2)
  assert.equal(data.ledger.totals.fallbackCount, 1)
  assert.equal(data.ledger.totals.cacheHits, 1)
  assert.equal(data.ledger.byDay.length, 7)

  // 失败任务附带可直接提交到 /studio-api/generate 的重试参数
  assert.equal(data.failedTasks.length, 1)
  assert.equal(data.failedTasks[0]?.error, '请求超时')
  assert.deepEqual(data.failedTasks[0]?.retryPayload, {
    kind: 'image',
    prompt: '雨夜便利店门口',
    negativePrompt: '模糊',
    sizeId: '1024x1024',
    count: 2,
    profileId: 'img-1',
    referenceId: undefined,
  })

  const html = renderWorkbenchHtml()
  assert.match(html, /行动中心 · 今日概览/)
  assert.match(html, /omniboxInput/)
  assert.match(html, /省 Token 总账/)
  assert.match(html, /系统健康与存储/)
  assert.match(html, /ledgerChart/)
})

test('searchWorkbench 支持跨 6 类内容检索、通配符转义与空查询默认导航', (t) => {
  const { root } = seedWorkspace(t)

  const defaults = searchWorkbench(root, '')
  assert.equal(defaults.length, DEFAULT_PALETTE_ENTRIES.length)
  assert.ok(defaults.every((item) => item.group === '导航'))

  assert.equal(searchWorkbench(root, '100%').some((i) => i.group === '知识库' && i.title.includes('混合检索')), true)
  assert.equal(searchWorkbench(root, '雨夜猫').some((i) => i.group === '视频画布'), true)
  assert.equal(searchWorkbench(root, '小满').some((i) => i.group === '角色库'), true)
  assert.equal(searchWorkbench(root, '霓虹雨夜').some((i) => i.group === '创作作品'), true)
  assert.equal(searchWorkbench(root, '简体中文').some((i) => i.group === '长期记忆'), true)
  // % 不应作为通配符匹配所有文档/素材
  assert.equal(searchWorkbench(root, '不存在%').length, 0)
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

test('workbench 插件注册 /workbench、/workbench-api/overview 与 /workbench-api/search 并在卸载时清理', async (t) => {
  const { root, backupDir } = seedWorkspace(t)
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void | Promise<void>>()
  const cleanups: Array<() => void> = []
  const fakeCtx = {
    webServer: {
      register(entry: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }) {
        routes.set(entry.path, entry.handler)
        return () => { routes.delete(entry.path) }
      },
    },
    effect(fn: () => () => void) {
      cleanups.push(fn())
    },
  }
  apply(fakeCtx as never, { dataRoot: root, backupDir })

  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    const handler = routes.get(pathname)
    if (!handler) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    void handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  t.after(() => {
    server.close()
    cleanups.forEach((fn) => fn())
  })
  const port = (server.address() as AddressInfo).port

  const pageRes = await fetch(`http://127.0.0.1:${port}/workbench`)
  assert.equal(pageRes.status, 200)
  assert.match(await pageRes.text(), /omniboxInput/)

  const ovRes = await fetch(`http://127.0.0.1:${port}/workbench-api/overview`)
  assert.equal(ovRes.status, 200)
  const ov = (await ovRes.json()) as { counts: { kbDocuments: number; studioFailed: number } }
  assert.equal(ov.counts.kbDocuments, 1)
  assert.equal(ov.counts.studioFailed, 1)

  const searchRes = await fetch(`http://127.0.0.1:${port}/workbench-api/search?q=${encodeURIComponent('小满')}`)
  assert.equal(searchRes.status, 200)
  const sData = (await searchRes.json()) as { items: Array<{ group: string }> }
  assert.equal(sData.items.some((i) => i.group === '角色库'), true)

  // 每日简报生成与归档至知识库
  const briefRes = await fetch(`http://127.0.0.1:${port}/workbench-api/briefing`)
  assert.equal(briefRes.status, 200)
  const brief = (await briefRes.json()) as { markdown: string }
  assert.match(brief.markdown, /WuLi 工作台简报/)
  const saveBrief = await fetch(`http://127.0.0.1:${port}/workbench-api/briefing/save-kb`, { method: 'POST' })
  assert.equal(saveBrief.status, 200)
  const savedBrief = (await saveBrief.json()) as { docId: string; replaced: boolean }
  assert.ok(savedBrief.docId)
  assert.equal(savedBrief.replaced, false)

  // PWA 资源路由
  const manifestRes = await fetch(`http://127.0.0.1:${port}/workbench-manifest.webmanifest`)
  assert.equal(manifestRes.status, 200)
  assert.match(await manifestRes.text(), /"start_url": "\/workbench"/)
  const swRes = await fetch(`http://127.0.0.1:${port}/workbench-sw.js`)
  assert.equal(swRes.status, 200)
  assert.match(await swRes.text(), /SHELL_CACHE/)
  const iconRes = await fetch(`http://127.0.0.1:${port}/workbench-icon.svg`)
  assert.equal(iconRes.status, 200)
  assert.match(await iconRes.text(), /<svg/)

  // 卸载清理应注销所有路由
  cleanups.forEach((fn) => fn())
  assert.equal(routes.size, 0)
})
