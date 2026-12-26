import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fetchWithRetry, mergeNegativePrompt } from '../src/image-client.ts'
import { JobStore, StudioQueue, type JobRecord } from '../src/jobs.ts'
import { normalizePresets, PresetError, resolvePreset } from '../src/presets.ts'
import { handleStudioApiRequest, pruneThumbsDir, type StudioApi } from '../src/web-api.ts'
import { renderStudioHtml } from '../src/web-ui.ts'

/** 轮询任务状态，直到满足条件或超时。 */
async function waitFor(store: JobStore, id: string, predicate: (job: JobRecord) => boolean): Promise<JobRecord> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const job = store.get(id)
    if (job && predicate(job)) return job
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('任务未在预期时间内到达目标状态')
}

/** 建立临时任务库并在用例结束后清理。 */
function withStore(t: test.TestContext): JobStore {
  const root = mkdtempSync(join(tmpdir(), 'wuli-studio-'))
  const store = new JobStore(join(root, 'studio.sqlite'))
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return store
}

const jobInput = {
  prompt: '雨夜街头',
  negativePrompt: '',
  size: '1024x1024',
  count: 1,
  presetId: 'openai-compatible',
  profileId: 'profile-1',
  model: 'demo-model',
  baseUrl: 'https://relay.example.com/v1',
  referenceId: '',
}

test('按接口主机挑选能力描述，未知主机回退默认预设', () => {
  const presets = normalizePresets(undefined)
  assert.equal(resolvePreset(presets, 'openai-compatible', 'https://api.openai.com/v1').id, 'openai-images')
  assert.equal(resolvePreset(presets, 'openai-compatible', 'https://relay.example.com/v1').id, 'openai-compatible')
  assert.equal(resolvePreset(presets, 'openai-compatible', '不是地址').id, 'openai-compatible')
  const openai = resolvePreset(presets, 'openai-compatible', 'https://api.openai.com/v1')
  assert.equal(openai.negativePrompt, 'none')
  assert.equal(presets[0].sizes[0].id, '512x512')
})

test('能力描述缺字段或越界时在加载阶段报错', () => {
  assert.throws(() => normalizePresets([]), PresetError)
  assert.throws(
    () => normalizePresets([{ id: 'a', sizes: [{ size: '64x64' }] }, { id: 'a', sizes: [{ size: '64x64' }] }]),
    /id 重复/,
  )
  assert.throws(() => normalizePresets([{ id: 'a', sizes: [{ size: '1024' }] }]), /宽x高/)
  assert.throws(() => normalizePresets([{ id: 'a', sizes: [{ size: '8x8' }], maxCount: 0 }]), /maxCount/)
  assert.throws(
    () => normalizePresets([{ id: 'a', sizes: [{ size: '8x8' }], negativePrompt: 'native' }]),
    /negativePrompt/,
  )
  const [preset] = normalizePresets([{ id: 'a', sizes: [{ size: '768x1024' }], supportsReference: true }])
  assert.equal(preset.sizes[0].ratio, '768:1024')
  assert.equal(preset.maxCount, 4)
  assert.equal(preset.supportsReference, true)
})

test('反向提示词按能力拼接或忽略', () => {
  const [generic, official] = normalizePresets(undefined)
  assert.equal(mergeNegativePrompt(generic, '一只猫', '模糊'), '一只猫\n\nNegative prompt: 模糊')
  assert.equal(mergeNegativePrompt(generic, '一只猫', '  '), '一只猫')
  assert.equal(mergeNegativePrompt(official, '一只猫', '模糊'), '一只猫')
})

test('队列按顺序执行并把结果写回任务记录', async (t) => {
  const store = withStore(t)
  const queue = new StudioQueue(store, 1, async () => ['asset-a'])
  t.after(() => queue.shutdown())
  const job = store.insert(jobInput)
  queue.enqueue(job)
  const done = await waitFor(store, job.id, (row) => row.status === 'succeeded')
  assert.deepEqual(done.assetIds, ['asset-a'])
  assert.equal(done.error, '')
})

test('失败任务保留可读原因，取消排队任务不进入执行', async (t) => {
  const store = withStore(t)
  const started: string[] = []
  const queue = new StudioQueue(store, 1, async (row) => {
    started.push(row.id)
    throw Object.assign(new Error('鉴权失败'), { code: 'auth' })
  })
  t.after(() => queue.shutdown())
  const job = store.insert(jobInput)
  queue.enqueue(job)
  const failed = await waitFor(store, job.id, (row) => row.status === 'failed')
  assert.equal(failed.errorCode, 'auth')
  assert.equal(failed.error, '鉴权失败')

  const canceled = store.insert({ ...jobInput, prompt: '第二张' })
  queue.cancel(canceled.id)
  assert.equal(store.get(canceled.id)?.status, 'canceled')
  assert.equal(started.includes(canceled.id), false)
})

test('重启时把中断的运行中任务标记为失败', (t) => {
  const store = withStore(t)
  const job = store.insert(jobInput)
  store.update(job.id, { status: 'running' })
  assert.equal(store.markInterrupted(), 1)
  const after = store.get(job.id)
  assert.equal(after?.status, 'failed')
  assert.equal(after?.errorCode, 'interrupted')
  assert.equal(store.markInterrupted(), 0)
})

test('重启时仅将已拿到远端 task_id 的视频任务重新放回队列续查', (t) => {
  const store = withStore(t)
  const resumable = store.insert({ ...jobInput, kind: 'video', prompt: '续查视频' })
  store.update(resumable.id, { status: 'running', externalTaskId: 'remote-123' })
  const unsubmitted = store.insert({ ...jobInput, kind: 'video', prompt: '未提交视频' })
  store.update(unsubmitted.id, { status: 'running' })
  const imageJob = store.insert({ ...jobInput, kind: 'image', prompt: '图片任务' })
  store.update(imageJob.id, { status: 'running' })

  assert.equal(store.requeueExternalVideoJobs(), 1)
  assert.equal(store.markInterrupted(), 2)
  assert.equal(store.get(resumable.id)?.status, 'queued')
  assert.equal(store.get(resumable.id)?.externalTaskId, 'remote-123')
  assert.equal(store.get(unsubmitted.id)?.status, 'failed')
  assert.equal(store.get(imageJob.id)?.status, 'failed')
})

test('任务存储持久化视频画幅比例 ratio', (t) => {
  const store = withStore(t)
  const job = store.insert({ ...jobInput, kind: 'video', ratio: '9:16', prompt: '竖屏视频' })
  assert.equal(store.get(job.id)?.ratio, '9:16')
})

test('素材预览接口支持 HTTP Range 206 分段读取与 416 越界提示', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-range-'))
  const filePath = join(root, 'sample.mp4')
  writeFileSync(filePath, Buffer.from('0123456789abcdef', 'utf8'))
  const api = {
    locateAsset: (id: string) =>
      id === 'a1' ? { path: filePath, mime: 'video/mp4', filename: 'sample.mp4' } : undefined,
  } as StudioApi
  const server = createServer((req, res) => {
    void handleStudioApiRequest(api, req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  t.after(() => {
    server.close()
    rmSync(root, { recursive: true, force: true })
  })
  const port = (server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${port}/studio-api/asset?id=a1`

  const full = await fetch(base)
  assert.equal(full.status, 200)
  assert.equal(full.headers.get('accept-ranges'), 'bytes')
  assert.equal(await full.text(), '0123456789abcdef')

  const partial = await fetch(base, { headers: { Range: 'bytes=4-9' } })
  assert.equal(partial.status, 206)
  assert.equal(partial.headers.get('content-range'), 'bytes 4-9/16')
  assert.equal(await partial.text(), '456789')

  const invalid = await fetch(base, { headers: { Range: 'bytes=99-120' } })
  assert.equal(invalid.status, 416)

  const thumbFallback = await fetch(`${base}&thumb=1`)
  assert.equal(thumbFallback.status, 200)
  assert.equal(await thumbFallback.text(), '0123456789abcdef')
})

test('创作中心页面渲染正确注入独立样式表与批量管理控件', () => {
  const html = renderStudioHtml()
  assert.ok(html.includes('<style>'))
  assert.ok(html.includes('--bg:'))
  assert.ok(html.includes('id="tab-speech"'))
  assert.ok(html.includes('id="worksBatchBar"'))
  assert.ok(html.includes('id="worksMoreBtn"'))
  assert.ok(html.includes('id="importCanvasModal"'))
  assert.ok(html.includes('id="viewerAudio"'))
  assert.ok(html.includes('id="studioPromptPills"'))
  assert.ok(html.includes('id="speechTemplates"'))
})

test('批量删除接口 POST /studio-api/assets/batch-delete 去重并汇总结果', async (t) => {
  const existing = new Set(['a1', 'a2'])
  const removed: string[] = []
  const api = {
    removeAsset: (id: string) => {
      removed.push(id)
      return existing.delete(id)
    },
  } as StudioApi
  const server = createServer((req, res) => {
    void handleStudioApiRequest(api, req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  t.after(() => server.close())
  const port = (server.address() as AddressInfo).port
  const url = `http://127.0.0.1:${port}/studio-api/assets/batch-delete`

  const emptyRes = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [] }),
  })
  assert.equal(emptyRes.status, 400)

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: ['a1', 'a1', 'missing', 'a2'] }),
  })
  assert.equal(res.status, 200)
  const payload = (await res.json()) as { deleted: number; total: number; failed: string[] }
  assert.deepEqual(payload, { deleted: 2, total: 3, failed: ['missing'] })
  assert.deepEqual(removed, ['a1', 'missing', 'a2'])
})

test('独立配音接口 POST /studio-api/speech 校验台词并透传音色语速', async (t) => {
  let received: Record<string, unknown> | undefined
  const api = {
    synthesizeSpeech: async (input) => {
      received = { ...input }
      return {
        id: 'aud-1',
        kind: 'audio',
        sha256: 'abc',
        ext: 'mp3',
        mime: 'audio/mpeg',
        bytes: 128,
        title: input.text,
        prompt: '',
        negativePrompt: '',
        provider: 'studio',
        model: 'speech-2.6-hd',
        params: {},
        source: 'speech-gen',
        createdAt: Date.now(),
      }
    },
  } as StudioApi
  const server = createServer((req, res) => {
    void handleStudioApiRequest(api, req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  t.after(() => server.close())
  const port = (server.address() as AddressInfo).port
  const url = `http://127.0.0.1:${port}/studio-api/speech`

  const emptyRes = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '   ' }),
  })
  assert.equal(emptyRes.status, 400)

  const okRes = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '你好世界', profileId: 'sp-1', voice: 'female-yujie', speed: 1.25 }),
  })
  assert.equal(okRes.status, 200)
  const payload = (await okRes.json()) as { asset: { id: string; url: string } }
  assert.equal(payload.asset.id, 'aud-1')
  assert.equal(payload.asset.url, '/studio-api/asset?id=aud-1')
  assert.deepEqual(received, { text: '你好世界', profileId: 'sp-1', voice: 'female-yujie', speed: 1.25 })
})

test('fetchWithRetry 仅对 429/5xx 瞬时错误重试且不重试 400/401', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    if (calls < 3) return new Response('busy', { status: 503 })
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }) as typeof fetch
  const ok = await fetchWithRetry('https://example.com/gen', { method: 'POST' }, { maxRetries: 2, retryBaseMs: 1 })
  assert.equal(ok.status, 200)
  assert.equal(calls, 3)

  calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response('bad key', { status: 401 })
  }) as typeof fetch
  const authFail = await fetchWithRetry('https://example.com/gen', { method: 'POST' }, { maxRetries: 2, retryBaseMs: 1 })
  assert.equal(authFail.status, 401)
  assert.equal(calls, 1)
})

test('缩略图目录自动淘汰及作品存储统计/清理 HTTP 接口可用', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wuli-thumbs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'a.jpg'), Buffer.alloc(100))
  writeFileSync(join(dir, 'b.jpg'), Buffer.alloc(100))
  const pruned = pruneThumbsDir(dir, { maxBytes: 120, maxAgeMs: 60_000 })
  assert.equal(pruned.removedFiles, 1)

  let cleanedOpts: Record<string, unknown> | undefined
  const api = {
    assetStats: () => ({ total: 5, bytes: 2048, byKind: { image: 5 }, thumbCount: 2, thumbBytes: 512, renderCacheCount: 1, renderCacheBytes: 1024 }),
    cleanupAssets: (opts) => {
      cleanedOpts = { ...opts }
      return { removedFiles: 3, freedBytes: 1536 }
    },
  } as StudioApi
  const server = createServer((req, res) => {
    void handleStudioApiRequest(api, req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  t.after(() => server.close())
  const port = (server.address() as AddressInfo).port

  const statsRes = await fetch(`http://127.0.0.1:${port}/studio-api/assets/stats`)
  assert.equal(statsRes.status, 200)
  const statsJson = (await statsRes.json()) as { stats: { total: number; thumbBytes: number } }
  assert.equal(statsJson.stats.total, 5)
  assert.equal(statsJson.stats.thumbBytes, 512)

  const cleanRes = await fetch(`http://127.0.0.1:${port}/studio-api/assets/cleanup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clearThumbs: true, clearRenderCache: false }),
  })
  assert.equal(cleanRes.status, 200)
  assert.deepEqual(cleanedOpts, { clearThumbs: true, clearRenderCache: false })
  const cleanJson = (await cleanRes.json()) as { removedFiles: number; freedBytes: number }
  assert.equal(cleanJson.removedFiles, 3)
})
