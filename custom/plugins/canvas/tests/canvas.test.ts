import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { ServerResponse, type IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import { buildGenerationFingerprint, findReusableAsset } from '../src/cache.ts'
import { closestDuration, closestResolution, speechCapabilityOf, videoCapabilityOf } from '../src/index.ts'
import { SemanticTtlCache, compressAndDedupePrompt, estimateTextTokens, mergeSubjectContext, normalizeSemanticKey } from '../src/prompt-opt.ts'
import { buildAssContent, buildAudioNormalizeSuffix, buildBgmMixFilter, buildKenBurnsFilters, buildSegmentCacheKey, buildSrtContent, buildTimedSubtitleEntries, buildXfadeFilterGraph, collectRenderShots, escapeSubtitlesFilterPath, formatAssTimestamp, formatSrtTimestamp, pruneCacheDir, resolveRenderSize, runWithConcurrency, splitSubtitleClauses } from '../src/render.ts'
import { StoryboardStore } from '../src/store.ts'
import { handleCanvasApiRequest, type CanvasApi } from '../src/web-api.ts'
import { renderCanvasHtml } from '../src/web-ui.ts'

/** 建立临时画布库，用例结束后关闭连接并清理目录。 */
function withStore(t: test.TestContext): StoryboardStore {
  const root = mkdtempSync(join(tmpdir(), 'wuli-canvas-'))
  const store = new StoryboardStore(join(root, 'canvas.sqlite'))
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return store
}

test('项目按更新时间倒序，重命名与删除级联镜头', (t) => {
  const store = withStore(t)
  // 使用严格递增的模拟时钟，避免同一毫秒内创建/更新导致 updated_at 相同而在 Linux CI 上抖动。
  const originalNow = Date.now
  let clock = 1_700_000_000_000
  Date.now = () => (clock += 10)
  t.after(() => {
    Date.now = originalNow
  })

  const first = store.createProject('第一条片子')
  const second = store.createProject('')
  assert.equal(second.title, '未命名项目')
  assert.deepEqual(
    store.listProjects().map((project) => project.id),
    [second.id, first.id],
  )

  store.createShot({ projectId: first.id, x: 10, y: 20 })
  store.renameProject(first.id, '改名后')
  assert.equal(store.getProject(first.id)?.title, '改名后')
  assert.deepEqual(
    store.listProjects().map((project) => project.id),
    [first.id, second.id],
  )

  assert.equal(store.deleteProject(first.id), true)
  assert.equal(store.listShots(first.id).length, 0)
  assert.equal(store.deleteProject('missing'), false)
})

test('镜头序号自增、坐标与文本可更新，删除时清理参考关系', (t) => {
  const store = withStore(t)
  const project = store.createProject('分镜')
  const one = store.createShot({ projectId: project.id, x: 0, y: 0 })
  const two = store.createShot({ projectId: project.id, x: 320, y: 0 })
  assert.equal(one.seq, 1)
  assert.equal(two.seq, 2)
  assert.equal(one.status, 'draft')
  assert.equal(one.duration, 3)

  const moved = store.updateShot(two.id, { x: 480, y: 96, prompt: '雨夜街头', duration: 5, refShotId: one.id })
  assert.equal(moved?.x, 480)
  assert.equal(moved?.prompt, '雨夜街头')
  assert.equal(moved?.duration, 5)
  assert.equal(moved?.refShotId, one.id)

  store.updateShot(two.id, { status: 'ready', assetIds: ['asset-1'] })
  assert.deepEqual(store.getShot(two.id)?.assetIds, ['asset-1'])

  assert.equal(store.deleteShot(one.id), true)
  assert.equal(store.getShot(two.id)?.refShotId, '')
  assert.equal(store.updateShot('missing', { x: 1 }), undefined)
})

test('镜头序号可按分镜条重排，列表按新顺序返回', (t) => {
  const store = withStore(t)
  const project = store.createProject('排序')
  const one = store.createShot({ projectId: project.id, x: 0, y: 0 })
  const two = store.createShot({ projectId: project.id, x: 300, y: 0 })
  const three = store.createShot({ projectId: project.id, x: 600, y: 0 })

  // 把第三个镜头挪到最前：先换到不冲突的序号，再依次落位。
  store.updateShot(three.id, { seq: 4 })
  store.updateShot(one.id, { seq: 2 })
  store.updateShot(two.id, { seq: 3 })
  store.updateShot(three.id, { seq: 1 })

  assert.deepEqual(store.listShots(project.id).map((shot) => shot.id), [three.id, one.id, two.id])
  assert.equal(store.getShot(three.id)?.x, 600, '重排只改序号，不动画布坐标')
})

test('成片只收有素材的图片与视频镜头，按序号排序并取最近一张素材', () => {
  const shots = [
    { id: 'text', type: 'text', seq: 0, duration: 3, assetIds: [] },
    { id: 'image', type: 'image', seq: 2, duration: 3, assetIds: ['old', 'latest'] },
    { id: 'video', type: 'video', seq: 1, duration: 6, assetIds: ['clip'] },
    { id: 'audio', type: 'audio', seq: 3, duration: 3, assetIds: ['sound'], refShotId: 'video' },
    { id: 'empty', type: 'image', seq: 4, duration: 3, assetIds: [] },
  ]

  const picks = collectRenderShots(shots)
  assert.deepEqual(picks.map((pick) => pick.shot.id), ['video', 'image'])
  assert.equal(picks[1].assetId, 'latest', '一个镜头有多张素材时取最后生成的一张')
  assert.equal(picks[0].audioAssetId, 'sound', '连线指向镜头的音频节点参与该段配音')
  assert.equal(picks[1].audioAssetId, '', '没有连线的音频节点不参与合片')
})

test('镜头统计区分就绪、生成中与失败', (t) => {
  const store = withStore(t)
  const project = store.createProject('统计')
  const shots = [0, 1, 2, 3].map((index) => store.createShot({ projectId: project.id, x: index * 300, y: 0 }))
  store.updateShot(shots[0].id, { status: 'ready' })
  store.updateShot(shots[1].id, { status: 'generating' })
  store.updateShot(shots[2].id, { status: 'failed' })
  assert.deepEqual(store.stats(project.id), { total: 4, ready: 1, generating: 1, failed: 1 })
})

test('镜头默认尺寸为空时由服务端按能力表补齐，坐标保留小数', (t) => {
  const store = withStore(t)
  const project = store.createProject('坐标')
  const shot = store.createShot({ projectId: project.id, x: 12.5, y: -30.25, size: '' })
  assert.equal(shot.size, '')
  assert.equal(shot.x, 12.5)
  assert.equal(shot.y, -30.25)
  const sized = store.updateShot(shot.id, { size: '1024x1024' })
  assert.equal(sized?.size, '1024x1024')
})

test('复制镜头保留提示词、时长与参考关系，序号继续递增', (t) => {
  const store = withStore(t)
  const project = store.createProject('复制')
  const source = store.createShot({ projectId: project.id, x: 0, y: 0, prompt: '雨夜街头' })
  store.updateShot(source.id, { duration: 6, negativePrompt: '模糊', refAssetId: 'asset-1' })
  const copy = store.duplicateShot(source.id, 320, 0)
  assert.equal(copy?.seq, 2)
  assert.equal(copy?.prompt, '雨夜街头')
  assert.equal(copy?.duration, 6)
  assert.equal(copy?.negativePrompt, '模糊')
  assert.equal(copy?.refAssetId, 'asset-1')
  assert.equal(copy?.x, 320)
  assert.equal(store.duplicateShot('missing', 0, 0), undefined)
})

test('批量坐标写入只更新已有镜头', (t) => {
  const store = withStore(t)
  const project = store.createProject('批量')
  const a = store.createShot({ projectId: project.id, x: 0, y: 0 })
  const b = store.createShot({ projectId: project.id, x: 10, y: 10 })
  const updated = store.updatePositions([
    { id: a.id, x: 100, y: 200 },
    { id: b.id, x: 300, y: 400 },
    { id: 'missing', x: 1, y: 1 },
  ])
  assert.equal(updated.length, 2)
  assert.equal(store.getShot(a.id)?.x, 100)
  assert.equal(store.getShot(b.id)?.y, 400)
})

test('节点按类型带默认参数，参数补丁只覆盖提交的字段', (t) => {
  const store = withStore(t)
  const project = store.createProject('多模态')
  const image = store.createShot({ projectId: project.id, x: 0, y: 0, type: 'image' })
  assert.equal(image.type, 'image')
  assert.deepEqual(image.params, {
    ratio: '',
    resolution: '',
    count: 1,
    modelId: '',
    videoModelId: '',
    speechModelId: '',
    voice: '',
    speed: 1,
    mentions: [],
  })
  assert.equal(image.duration, 3)

  const video = store.createShot({ projectId: project.id, x: 320, y: 0, type: 'video' })
  assert.equal(video.params.ratio, '16:9')
  assert.equal(video.params.resolution, '1080P')
  assert.equal(video.duration, 6)

  const patched = store.updateShot(video.id, { params: { resolution: '768P', videoModelId: 'video-2' } })
  assert.equal(patched?.params.resolution, '768P')
  assert.equal(patched?.params.videoModelId, 'video-2')
  assert.equal(patched?.params.ratio, '16:9', '未提交的参数保持原值')

  const note = store.createShot({ projectId: project.id, x: 640, y: 0, type: 'note', text: '开场提示' })
  assert.equal(note.type, 'note')
  assert.equal(note.text, '开场提示')
  assert.deepEqual(note.refAssetIds, [])
})

test('@ 引用的素材与时长按节点保存，复制节点保留类型与参数', (t) => {
  const store = withStore(t)
  const project = store.createProject('引用')
  const source = store.createShot({ projectId: project.id, x: 0, y: 0, type: 'video', prompt: '雨夜' })
  store.updateShot(source.id, {
    duration: 9,
    params: { ratio: '9:16', count: 2, videoModelId: 'video-1' },
    refAssetIds: ['asset-1', 'asset-2'],
  })
  const saved = store.getShot(source.id)!
  assert.equal(saved.duration, 9)
  assert.equal(saved.params.ratio, '9:16')
  assert.equal(saved.params.count, 2)
  assert.equal(saved.params.videoModelId, 'video-1')
  assert.deepEqual(saved.refAssetIds, ['asset-1', 'asset-2'])

  const copy = store.duplicateShot(source.id, 400, 0)!
  assert.equal(copy.type, 'video')
  assert.equal(copy.duration, 9)
  assert.deepEqual(copy.params, saved.params)
  assert.deepEqual(copy.refAssetIds, ['asset-1', 'asset-2'])
})

test('旧库缺少多模态列时自动补齐，历史镜头按图片节点读取', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-canvas-legacy-'))
  const dbPath = join(root, 'canvas.sqlite')
  const legacy = new DatabaseSync(dbPath)
  legacy.exec(`
    CREATE TABLE canvas_projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      ratio TEXT NOT NULL DEFAULT '16:9',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE canvas_shots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      x REAL NOT NULL DEFAULT 0,
      y REAL NOT NULL DEFAULT 0,
      prompt TEXT NOT NULL DEFAULT '',
      negative_prompt TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL DEFAULT '',
      duration REAL NOT NULL DEFAULT 3,
      size TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      job_id TEXT NOT NULL DEFAULT '',
      asset_ids TEXT NOT NULL DEFAULT '[]',
      ref_shot_id TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO canvas_projects VALUES ('p-old', '旧项目', '16:9', 1, 1);
    INSERT INTO canvas_shots VALUES ('s-old', 'p-old', 1, 10, 20, '旧提示词', '', '', 3, '', 'draft', '', '[]', '', '', 1, 1);
  `)
  legacy.close()

  const store = new StoryboardStore(dbPath)
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const migrated = store.getShot('s-old')!
  assert.equal(migrated.type, 'image')
  assert.equal(migrated.prompt, '旧提示词')
  assert.deepEqual(migrated.assetIds, [])
  assert.deepEqual(migrated.refAssetIds, [])
  assert.equal(migrated.params.count, 1)
  assert.equal(migrated.params.videoModelId, '')
})

test('视频模型配置收敛为画布能力，缺档位时用服务商默认值', () => {
  const capability = videoCapabilityOf([
    {
      id: 'video-1',
      model: '海螺视频',
      providerLabel: 'MiniMax 海螺视频',
      durations: [6, 10],
      resolutions: ['768P', '1080P'],
      supportsFirstFrame: true,
    },
    { id: 'video-2', model: '备用视频' },
  ])
  assert.equal(capability.configured, true)
  assert.equal(capability.profileId, 'video-1')
  assert.equal(capability.model, '海螺视频')
  assert.equal(capability.profiles.length, 2)
  assert.deepEqual(capability.profiles[1]?.durations, [6, 10], '缺档位时用兜底值')
  assert.deepEqual(capability.profiles[1]?.resolutions, ['768P', '1080P'])

  const empty = videoCapabilityOf(undefined)
  assert.equal(empty.configured, false)
  assert.deepEqual(empty.profiles, [])
})

test('语音合成能力按配置收敛为画布可用的模型列表', () => {
  const capability = speechCapabilityOf([
    { id: 'speech-1', model: 'speech-2.6-hd', providerLabel: 'MiniMax 语音合成' },
    { id: 'speech-2', model: 'tts-1' },
  ])
  assert.equal(capability.configured, true)
  assert.equal(capability.profiles.length, 2)
  assert.equal(capability.profiles[1]?.providerLabel, '语音合成服务')

  const empty = speechCapabilityOf(undefined)
  assert.equal(empty.configured, false)
  assert.deepEqual(empty.profiles, [])
})

test('视频时长与清晰度收敛到模型支持的档位', () => {
  assert.equal(closestDuration([6, 10], 9), 10)
  assert.equal(closestDuration([6, 10], 3), 6)
  assert.equal(closestDuration([6], 10), 6)
  assert.equal(closestResolution(['768P', '1080P'], '1080P'), '1080P')
  assert.equal(closestResolution(['768P', '1080P'], '4k'), '1080P', '不认识的档位取最高档')
  assert.equal(closestResolution([], '1080p'), '1080P')
})

test('HTTP 更新接口透传 seq 与 speechModelId，并持久化到画布库', async (t) => {
  const store = withStore(t)
  const project = store.createProject('测试顺序与音色')
  const shot = store.createShot({ projectId: project.id, x: 0, y: 0, type: 'audio', text: '开场白' })
  const req = Readable.from([
    JSON.stringify({ id: shot.id, seq: 3, params: { speechModelId: 'speech-2' } }),
  ]) as IncomingMessage
  req.url = '/canvas-api/shots/update'
  req.method = 'POST'

  let statusCode = 0
  let rawBody = ''
  const res = new ServerResponse(req)
  res.writeHead = ((status: number) => {
    statusCode = status
    return res
  }) as ServerResponse['writeHead']
  res.end = ((chunk?: string) => {
    rawBody = typeof chunk === 'string' ? chunk : ''
    return res
  }) as ServerResponse['end']

  const api = {
    updateShot: (id, patch) => store.updateShot(id, patch),
  } as CanvasApi
  await handleCanvasApiRequest(api, req, res)

  assert.equal(statusCode, 200)
  const parsed = JSON.parse(rawBody) as { shot: { seq: number; params: { speechModelId?: string } } }
  assert.equal(parsed.shot.seq, 3)
  assert.equal(parsed.shot.params.speechModelId, 'speech-2')
  const reloaded = store.getShot(shot.id)
  assert.equal(reloaded?.seq, 3)
  assert.equal(reloaded?.params.speechModelId, 'speech-2')
})

test('启动清理仅标记无 jobId 的中断生成节点，不影响队列任务', (t) => {
  const store = withStore(t)
  const project = store.createProject('中断恢复')
  const syncAudio = store.createShot({ projectId: project.id, x: 0, y: 0, type: 'audio', text: '旁白' })
  const queuedImage = store.createShot({ projectId: project.id, x: 200, y: 0, type: 'image', prompt: '画面' })
  store.updateShot(syncAudio.id, { status: 'generating', jobId: '' })
  store.updateShot(queuedImage.id, { status: 'generating', jobId: 'job-1' })

  assert.equal(store.markInterruptedSyncShots(), 1)
  assert.equal(store.getShot(syncAudio.id)?.status, 'failed')
  assert.equal(store.getShot(queuedImage.id)?.status, 'generating')
})

test('成片分辨率按画幅比例与清晰度映射并保证偶数尺寸', () => {
  assert.deepEqual(resolveRenderSize('9:16'), { width: 720, height: 1280 })
  assert.deepEqual(resolveRenderSize('9:16', '1080P'), { width: 1080, height: 1920 })
  assert.deepEqual(resolveRenderSize('16:9', '1080P'), { width: 1920, height: 1080 })
  assert.deepEqual(resolveRenderSize('1:1'), { width: 720, height: 720 })
  assert.deepEqual(resolveRenderSize('1:1', '1080P'), { width: 1080, height: 1080 })
  assert.deepEqual(resolveRenderSize('4:3'), { width: 960, height: 720 })
  assert.deepEqual(resolveRenderSize('3:4'), { width: 720, height: 960 })
  assert.deepEqual(resolveRenderSize(undefined), { width: 1280, height: 720 })
})

test('SRT 字幕生成、时间戳格式化与 Windows 滤镜路径转义', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000')
  assert.equal(formatSrtTimestamp(65.432), '00:01:05,432')
  const srt = buildSrtContent([
    { startSec: 0, endSec: 3.2, text: '第一句台词' },
    { startSec: 3.2, endSec: 5.5, text: '   ' },
    { startSec: 3.2, endSec: 6, text: '第二句台词' },
  ])
  assert.equal(
    srt,
    '1\n00:00:00,000 --> 00:00:03,200\n第一句台词\n\n2\n00:00:03,200 --> 00:00:06,000\n第二句台词\n',
  )
  assert.equal(escapeSubtitlesFilterPath('C:\\tmp\\subs.srt'), 'C\\:/tmp/subs.srt')
})

test('长台词按标点智能断句并按字数比例切分 SRT 时间轴', () => {
  const clauses = splitSubtitleClauses('夜色降临了。街道上霓虹闪烁，一只小猫轻轻跑过，消失在雨幕尽头的巷子口。')
  assert.ok(clauses.length >= 3)
  assert.equal(clauses[0], '夜色降临了。')

  const entries = buildTimedSubtitleEntries(2, 6, '第一句比较短。第二句稍微长一点点。')
  assert.equal(entries.length, 2)
  assert.equal(entries[0]?.startSec, 2)
  assert.ok(Math.abs((entries[1]?.endSec ?? 0) - 8) < 1e-6)
  assert.ok((entries[1]?.endSec ?? 0) - (entries[1]?.startSec ?? 0) > (entries[0]?.endSec ?? 0) - (entries[0]?.startSec ?? 0))
})

test('HTTP 更新接口透传音频音色与语速，并夹紧越界语速', async (t) => {
  const store = withStore(t)
  const project = store.createProject('音色与语速')
  const shot = store.createShot({ projectId: project.id, x: 0, y: 0, type: 'audio', text: '测试台词' })
  const req = Readable.from([
    JSON.stringify({ id: shot.id, params: { voice: 'female-yujie', speed: 1.25 } }),
  ]) as IncomingMessage
  req.url = '/canvas-api/shots/update'
  req.method = 'POST'
  const res = new ServerResponse(req)
  let rawBody = ''
  res.writeHead = (() => res) as ServerResponse['writeHead']
  res.end = ((chunk?: string) => {
    rawBody = typeof chunk === 'string' ? chunk : ''
    return res
  }) as ServerResponse['end']
  const api = { updateShot: (id, patch) => store.updateShot(id, patch) } as CanvasApi
  await handleCanvasApiRequest(api, req, res)
  const parsed = JSON.parse(rawBody) as { shot: { params: { voice?: string; speed?: number } } }
  assert.equal(parsed.shot.params.voice, 'female-yujie')
  assert.equal(parsed.shot.params.speed, 1.25)
})

test('异步导出接口返回 202 并支持查询进度与取消', async () => {
  const send = async (method: string, url: string, body?: Record<string, unknown>) => {
    const req = Readable.from(body ? [JSON.stringify(body)] : []) as IncomingMessage
    req.url = url
    req.method = method
    let statusCode = 0
    let rawBody = ''
    const res = new ServerResponse(req)
    res.writeHead = ((status: number) => {
      statusCode = status
      return res
    }) as ServerResponse['writeHead']
    res.end = ((chunk?: string) => {
      rawBody = typeof chunk === 'string' ? chunk : ''
      return res
    }) as ServerResponse['end']
    let current: Record<string, unknown> = { id: 'rt-1', projectId: 'p1', status: 'running', done: 1, total: 3 }
    const api = {
      startRender: (id, opts) => {
        const ratio = typeof opts === 'string' ? opts : opts?.ratio
        return { ...current, projectId: id, ratio }
      },
      getRender: (taskId) => (taskId === 'rt-1' ? current : undefined),
      cancelRender: (taskId) => (taskId === 'rt-1' ? (current = { ...current, status: 'canceled' }) : undefined),
    } as CanvasApi
    await handleCanvasApiRequest(api, req, res)
    return { statusCode, data: JSON.parse(rawBody) as Record<string, unknown> }
  }

  const started = await send('POST', '/canvas-api/render', { id: 'p1', ratio: '9:16', async: true })
  assert.equal(started.statusCode, 202)
  assert.equal((started.data.task as { ratio?: string }).ratio, '9:16')

  const polled = await send('GET', '/canvas-api/render?taskId=rt-1')
  assert.equal(polled.statusCode, 200)
  assert.equal((polled.data.task as { done: number }).done, 1)

  const canceled = await send('POST', '/canvas-api/render/cancel', { taskId: 'rt-1' })
  assert.equal(canceled.statusCode, 200)
  assert.equal((canceled.data.task as { status: string }).status, 'canceled')
})

test('画布轻量状态接口透传 lite 参数，页面渲染正确注入独立样式', async () => {
  const html = renderCanvasHtml()
  assert.ok(html.includes('<style>'))
  assert.ok(html.includes('width: 280px;'))
  assert.equal(html.includes('__NODE_WIDTH__'), false)

  const seen: Array<{ id: string; lite: boolean | undefined }> = []
  const req = Readable.from([]) as IncomingMessage
  req.url = '/canvas-api/project?id=p1&lite=1'
  req.method = 'GET'
  const res = new ServerResponse(req)
  let statusCode = 0
  res.writeHead = ((status: number) => {
    statusCode = status
    return res
  }) as ServerResponse['writeHead']
  res.end = (() => res) as ServerResponse['end']
  const api = {
    projectBundle: async (id, lite) => {
      seen.push({ id, lite })
      return { project: { id }, shots: [], stats: {} }
    },
  } as CanvasApi
  await handleCanvasApiRequest(api, req, res)
  assert.equal(statusCode, 200)
  assert.deepEqual(seen, [{ id: 'p1', lite: true }])
})

test('Ken Burns 动态运镜滤镜按序号交替推近/拉远/横移，loudnorm 仅作用真实音轨', () => {
  const f0 = buildKenBurnsFilters(1280, 720, 4, 0).join(',')
  const f1 = buildKenBurnsFilters(1280, 720, 4, 1).join(',')
  const f2 = buildKenBurnsFilters(1280, 720, 4, 2).join(',')
  assert.match(f0, /scale=2560:1440/)
  assert.match(f0, /min\(1\.0\+0\.12\*on\/120,1\.14\)/)
  assert.match(f1, /max\(1\.12-0\.12\*on\/120,1\.0\)/)
  assert.match(f2, /zoompan=z='1\.10'/)

  assert.equal(buildAudioNormalizeSuffix(true, true), ',loudnorm=I=-16:TP=-1.5:LRA=11')
  assert.equal(buildAudioNormalizeSuffix(true, false), '')
  assert.equal(buildAudioNormalizeSuffix(false, true), '')
})

test('生成参数指纹缓存精确复用有效素材并在参数变更或文件缺失时失效', (t) => {
  const store = withStore(t)
  const project = store.createProject('缓存测试')
  const a = store.createShot({ projectId: project.id, x: 0, y: 0, type: 'image', prompt: '雨夜橘猫' })
  const readyA = store.updateShot(a.id, { status: 'ready', assetIds: ['asset-ok'] })!
  const b = store.createShot({ projectId: project.id, x: 300, y: 0, type: 'image', prompt: '雨夜橘猫' })
  const c = store.createShot({ projectId: project.id, x: 600, y: 0, type: 'image', prompt: '晴天白猫' })

  assert.equal(buildGenerationFingerprint(readyA, 'm1'), buildGenerationFingerprint(b, 'm1'))
  assert.notEqual(buildGenerationFingerprint(readyA, 'm1'), buildGenerationFingerprint(c, 'm1'))
  assert.notEqual(buildGenerationFingerprint(readyA, 'm1'), buildGenerationFingerprint(b, 'm2'))

  const hit = findReusableAsset([readyA, b, c], b, 'm1', (id) => id === 'asset-ok')
  assert.equal(hit?.sourceShotId, readyA.id)
  assert.deepEqual(hit?.assetIds, ['asset-ok'])

  // 素材文件缺失时不误命中
  assert.equal(findReusableAsset([readyA, b, c], b, 'm1', () => false), undefined)
  // 提示词不同不误命中
  assert.equal(findReusableAsset([readyA, b, c], c, 'm1', () => true), undefined)
})

test('HTTP 生成接口透传 force 标志，导出接口透传 imageMotion 与 normalizeAudio', async () => {
  const seenGenerate: Array<{ force?: boolean }> = []
  const seenRender: Array<{ imageMotion?: string; normalizeAudio?: boolean }> = []
  const call = async (url: string, body: Record<string, unknown>) => {
    const req = Readable.from([JSON.stringify(body)]) as IncomingMessage
    req.url = url
    req.method = 'POST'
    const res = new ServerResponse(req)
    let raw = ''
    res.writeHead = (() => res) as ServerResponse['writeHead']
    res.end = ((chunk?: string) => {
      raw = typeof chunk === 'string' ? chunk : ''
      return res
    }) as ServerResponse['end']
    const api = {
      generateShot: async (_id, _count, options) => {
        seenGenerate.push(options ?? {})
        return { id: 's1', cacheHit: !options?.force }
      },
      startRender: (_id, opts) => {
        if (opts && typeof opts !== 'string') {
          seenRender.push({ imageMotion: opts.imageMotion, normalizeAudio: opts.normalizeAudio })
        }
        return { id: 'rt-2', status: 'running' }
      },
    } as CanvasApi
    await handleCanvasApiRequest(api, req, res)
    return JSON.parse(raw) as Record<string, unknown>
  }

  const cachedRes = await call('/canvas-api/shots/generate', { id: 's1' })
  assert.equal(cachedRes.cacheHit, true)
  const forcedRes = await call('/canvas-api/shots/generate', { id: 's1', force: true })
  assert.equal(forcedRes.cacheHit, false)
  assert.deepEqual(seenGenerate, [{ force: false }, { force: true }])

  await call('/canvas-api/render', { id: 'p1', async: true, imageMotion: 'kenburns', normalizeAudio: false })
  assert.deepEqual(seenRender, [{ imageMotion: 'kenburns', normalizeAudio: false }])
})

test('BGM 人声闪避滤镜与片段级渲染缓存键行为正确', () => {
  const ducked = buildBgmMixFilter(0.25, true)
  assert.match(ducked, /sidechaincompress/)
  assert.match(ducked, /volume=0\.25/)
  assert.doesNotMatch(buildBgmMixFilter(0.25, false), /sidechaincompress/)

  const base = {
    shotId: 's1',
    kind: 'image' as const,
    path: '/nonexistent/a.png',
    duration: 3,
  }
  const spec = {
    width: 1280,
    height: 720,
    targetDuration: 3,
    imageMotion: 'kenburns' as const,
    transition: 'none' as const,
    normalizeAudio: true,
    variant: 0,
  }
  const k1 = buildSegmentCacheKey(base, spec)
  const k2 = buildSegmentCacheKey(base, { ...spec, targetDuration: 5 })
  const k3 = buildSegmentCacheKey(base, { ...spec, variant: 1 })
  assert.notEqual(k1, k2)
  assert.notEqual(k1, k3)
  assert.equal(k1, buildSegmentCacheKey(base, spec))
})

test('HTTP 接口支持预估消耗、尾帧接力与 duckBgm 透传', async () => {
  const seenDuck: Array<boolean | undefined> = []
  const call = async (method: string, url: string, body?: Record<string, unknown>) => {
    const req = Readable.from(body ? [JSON.stringify(body)] : []) as IncomingMessage
    req.url = url
    req.method = method
    const res = new ServerResponse(req)
    let statusCode = 0
    let raw = ''
    res.writeHead = ((s: number) => {
      statusCode = s
      return res
    }) as ServerResponse['writeHead']
    res.end = ((chunk?: string) => {
      raw = typeof chunk === 'string' ? chunk : ''
      return res
    }) as ServerResponse['end']
    const api = {
      estimateProjectGeneration: async () => ({
        newImages: 2,
        newVideoSeconds: 6,
        newAudioChars: 0,
        cacheHits: 1,
        skipped: 0,
        deferred: 0,
      }),
      chainVideoLastFrame: async (id) => ({
        shot: { id: 'next-video', refShotId: id, refAssetId: 'last-png' },
        frameAsset: { id: 'last-png', kind: 'image' },
      }),
      startRender: (_id, opts) => {
        if (opts && typeof opts !== 'string') seenDuck.push(opts.duckBgm)
        return { id: 'rt-3', status: 'running' }
      },
    } as CanvasApi
    await handleCanvasApiRequest(api, req, res)
    return { statusCode, data: JSON.parse(raw) as Record<string, unknown> }
  }

  const est = await call('GET', '/canvas-api/projects/estimate?id=p1')
  assert.equal(est.statusCode, 200)
  assert.equal((est.data.estimate as { cacheHits: number }).cacheHits, 1)

  const chained = await call('POST', '/canvas-api/shots/chain-last-frame', { id: 'v1' })
  assert.equal(chained.statusCode, 200)
  assert.equal((chained.data.shot as { refAssetId: string }).refAssetId, 'last-png')

  await call('POST', '/canvas-api/render', { id: 'p1', async: true, duckBgm: false })
  await call('POST', '/canvas-api/render', { id: 'p1', async: true })
  assert.deepEqual(seenDuck, [false, true])
})

test('xfade 交叉叠化滤镜图与限并发转码辅助函数行为正确', async () => {
  assert.equal(buildXfadeFilterGraph([3]), undefined)
  const g = buildXfadeFilterGraph([3, 4, 2], 0.4)
  assert.ok(g)
  assert.equal(g.fadeSec, 0.4)
  assert.match(g.filterComplex, /xfade=transition=fade:duration=0\.4:offset=2\.60\[xv1\]/)
  assert.match(g.filterComplex, /xfade=transition=fade:duration=0\.4:offset=6\.20\[xv\]/)
  assert.match(g.filterComplex, /acrossfade=d=0\.4/)
  // 极短镜头自动钳制叠化时长，避免负偏移
  const clamped = buildXfadeFilterGraph([0.5, 0.5], 0.8)
  assert.ok(clamped && clamped.fadeSec <= 0.23)

  let active = 0
  let maxActive = 0
  const results = await runWithConcurrency([10, 20, 30, 40], 2, async (value) => {
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise((resolve) => setTimeout(resolve, 15))
    active -= 1
    return value * 2
  })
  assert.equal(maxActive, 2)
  assert.deepEqual(results, [20, 40, 60, 80])
})

test('SSE 实时推送接口 /canvas-api/events 输出 text/event-stream 并透传 xfade 转场', async () => {
  const req = Readable.from([]) as IncomingMessage
  req.url = '/canvas-api/events?projectId=p1'
  req.method = 'GET'
  const chunks: string[] = []
  let headers: Record<string, string> = {}
  const res = new ServerResponse(req)
  res.writeHead = ((_status: number, h?: Record<string, string>) => {
    headers = h ?? {}
    return res
  }) as ServerResponse['writeHead']
  res.write = ((chunk: string) => {
    chunks.push(String(chunk))
    return true
  }) as ServerResponse['write']
  const api = {
    projectBundle: async (id: string) => ({ project: { id }, shots: [{ id: 's1', status: 'generating' }] }),
  } as CanvasApi
  await handleCanvasApiRequest(api, req, res)
  await new Promise((resolve) => setTimeout(resolve, 20))
  req.emit('close')
  assert.match(headers['Content-Type'] ?? '', /text\/event-stream/)
  const joined = chunks.join('')
  assert.match(joined, /: connected/)
  assert.match(joined, /event: update/)
  assert.match(joined, /"shots"/)

  let seenTransition = ''
  const rReq = Readable.from([JSON.stringify({ id: 'p1', async: true, transition: 'xfade' })]) as IncomingMessage
  rReq.url = '/canvas-api/render'
  rReq.method = 'POST'
  const rRes = new ServerResponse(rReq)
  rRes.writeHead = (() => rRes) as ServerResponse['writeHead']
  rRes.end = (() => rRes) as ServerResponse['end']
  await handleCanvasApiRequest(
    {
      startRender: (_id, opts) => {
        if (opts && typeof opts !== 'string') seenTransition = opts.transition ?? ''
        return { id: 'rt-x', status: 'running' }
      },
    } as CanvasApi,
    rReq,
    rRes,
  )
  assert.equal(seenTransition, 'xfade')
})

test('提示词去重压缩、主体设定合并注入与语义缓存 TTL/淘汰逻辑正确', (t) => {
  const store = withStore(t)
  const project = store.createProject('角色测试')
  const subject = store.createShot({
    projectId: project.id,
    x: 0,
    y: 0,
    type: 'subject',
    text: '小满',
    prompt: '红色风衣，短发，电影感',
    refAssetIds: ['ref-1'],
  })
  const imageShot = store.createShot({
    projectId: project.id,
    x: 320,
    y: 0,
    type: 'image',
    prompt: '雨夜街头，电影感，电影感，缓慢推近，雨夜街头',
    refShotId: subject.id,
  })

  assert.equal(estimateTextTokens(''), 0)
  assert.ok(estimateTextTokens('你好世界') > estimateTextTokens('hi'))

  const compressed = compressAndDedupePrompt('电影感， 柔光，电影感；柔光\n浅景深')
  assert.equal(compressed.prompt, '电影感，柔光，浅景深')
  assert.equal(compressed.removedCount, 2)
  assert.ok(compressed.savedChars > 0)
  assert.ok(compressed.estimatedSavedTokens > 0)

  const merged = mergeSubjectContext(imageShot, subject)
  assert.match(merged.prompt, /主角「小满」/)
  assert.match(merged.prompt, /红色风衣/)
  assert.equal(merged.prompt.split('电影感').length - 1, 1, '主体与镜头重复风格词应去重')

  const k1 = normalizeSemanticKey('plan', '请帮我生成一个雨夜霓虹街头的视频分镜', 'm:5')
  const k2 = normalizeSemanticKey('plan', '雨夜霓虹街头', 'm:5')
  const k3 = normalizeSemanticKey('plan', '雨夜霓虹街头', 'm:8')
  assert.equal(k1, k2)
  assert.notEqual(k1, k3)

  const cache = new SemanticTtlCache<string>(1000, 2)
  cache.set('a', '1', 100)
  cache.set('b', '2', 100)
  assert.equal(cache.get('a', 500), '1')
  cache.set('c', '3', 500)
  assert.equal(cache.get('a', 500), undefined, '超出 maxSize 应淘汰最早条目')
  assert.equal(cache.get('b', 1200), undefined, '过期条目应返回 undefined')
  assert.equal(cache.get('c', 1200), '3')
})

test('ASS 动效字幕支持四套预设与竖屏安全区排版', () => {
  assert.equal(formatAssTimestamp(65.432), '0:01:05.43')
  assert.equal(buildAssContent([], 1280, 720, 'clean'), '')

  const entries = [{ startSec: 0, endSec: 2.5, text: '欢迎来到视频创作画布' }]
  const clean = buildAssContent(entries, 1280, 720, 'clean')
  assert.match(clean, /\[V4\+ Styles\]/)
  assert.match(clean, /\{\\fad\(160,160\)\}欢迎来到视频创作画布/)
  assert.match(clean, /0:00:00\.00,0:00:02\.50/)

  const box = buildAssContent(entries, 1280, 720, 'box')
  assert.match(box, /,3,10,0,2,/)

  const highlight = buildAssContent(entries, 1280, 720, 'highlight')
  assert.match(highlight, /&H005AC8FF/)

  const vertical = buildAssContent(entries, 720, 1280, 'vertical')
  const verticalMarginV = Math.round(1280 * 0.16)
  assert.match(vertical, new RegExp(`,${verticalMarginV},1`))
})

test('HTTP 接口暴露 token-stats 并校验透传 subtitleStyle', async () => {
  const seenStyles: string[] = []
  const call = async (method: string, url: string, body?: Record<string, unknown>) => {
    const req = Readable.from(body ? [JSON.stringify(body)] : []) as IncomingMessage
    req.url = url
    req.method = method
    const res = new ServerResponse(req)
    let raw = ''
    let status = 0
    res.writeHead = ((s: number) => {
      status = s
      return res
    }) as ServerResponse['writeHead']
    res.end = ((chunk?: string) => {
      raw = typeof chunk === 'string' ? chunk : ''
      return res
    }) as ServerResponse['end']
    const api = {
      tokenStats: () => ({ compressedChars: 120, savedPromptTokens: 42, llmCacheHits: 3, genCacheHits: 2 }),
      startRender: (_id, opts) => {
        if (opts && typeof opts !== 'string') seenStyles.push(opts.subtitleStyle ?? '')
        return { id: 'rt-sub', status: 'running' }
      },
    } as CanvasApi
    await handleCanvasApiRequest(api, req, res)
    return { status, data: JSON.parse(raw) as Record<string, unknown> }
  }

  const statsRes = await call('GET', '/canvas-api/token-stats')
  assert.equal(statsRes.status, 200)
  assert.deepEqual(statsRes.data.stats, {
    compressedChars: 120,
    savedPromptTokens: 42,
    llmCacheHits: 3,
    genCacheHits: 2,
  })

  await call('POST', '/canvas-api/render', { id: 'p1', async: true, subtitleStyle: 'vertical' })
  await call('POST', '/canvas-api/render', { id: 'p1', async: true, subtitleStyle: 'highlight' })
  await call('POST', '/canvas-api/render', { id: 'p1', async: true, subtitleStyle: 'unknown-preset' })
  assert.deepEqual(seenStyles, ['vertical', 'highlight', 'clean'])
})

test('缓存目录自动清理按 TTL 与容量上限 LRU 淘汰旧分片', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wuli-cache-prune-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const oldFile = join(dir, 'old.mp4')
  const midFile = join(dir, 'mid.mp4')
  const newFile = join(dir, 'new.mp4')
  writeFileSync(oldFile, Buffer.alloc(100))
  writeFileSync(midFile, Buffer.alloc(100))
  writeFileSync(newFile, Buffer.alloc(100))
  const now = 1_700_000_000_000
  utimesSync(oldFile, new Date(now - 10_000_000), new Date(now - 10_000_000))
  utimesSync(midFile, new Date(now - 2_000), new Date(now - 2_000))
  utimesSync(newFile, new Date(now - 500), new Date(now - 500))

  const result = pruneCacheDir(dir, { ext: '.mp4', maxBytes: 150, maxAgeMs: 5_000_000, now })
  assert.equal(result.removedFiles, 2, '应先清理超龄 old.mp4，再按 LRU 清理 mid.mp4')
  assert.equal(result.freedBytes, 200)
  const keep = pruneCacheDir(dir, { ext: '.mp4', maxBytes: 150, maxAgeMs: 5_000_000, now })
  assert.equal(keep.removedFiles, 0)
})

test('SQLite 持久化省 Token 统计、语义缓存与跨项目全局角色库 CRUD', (t) => {
  const store = withStore(t)
  store.incrementOptStat('compressedChars', 50)
  store.incrementOptStat('savedPromptTokens', 18)
  store.incrementOptStat('llmCacheHits', 2)
  store.incrementOptStat('genCacheHits', 1)
  assert.deepEqual(store.getOptStats(), {
    compressedChars: 50,
    savedPromptTokens: 18,
    llmCacheHits: 2,
    genCacheHits: 1,
  })

  store.setSemanticCache('k1', 'plan', { title: 't1', shots: [] }, 10_000, 1000, 2)
  store.setSemanticCache('k2', 'plan', { title: 't2', shots: [] }, 10_000, 1001, 2)
  store.setSemanticCache('k3', 'plan', { title: 't3', shots: [] }, 10_000, 1002, 2)
  assert.equal(store.getSemanticCache('k1', 1500), undefined, '超过每命名空间上限应淘汰最旧条目')
  assert.deepEqual(store.getSemanticCache('k3', 1500), { title: 't3', shots: [] })
  assert.equal(store.getSemanticCache('k3', 20_000), undefined, '过期条目应返回 undefined')

  const saved = store.saveGlobalSubject({
    name: '林小满',
    appearance: '米白风衣，短发',
    refAssetIds: ['r1', 'r2', 'r3', 'r4'],
  })
  assert.equal(saved.refAssetIds.length, 3, '全局角色参考图上限为 3 张')
  assert.equal(store.listGlobalSubjects().length, 1)
  assert.equal(store.deleteGlobalSubject(saved.id), true)
  assert.equal(store.listGlobalSubjects().length, 0)
})

test('HTTP 接口支持全局角色库 CRUD 与 autoChain 参数透传', async () => {
  const seenAutoChain: Array<boolean | undefined> = []
  const items: Array<{ id: string; name: string }> = []
  const call = async (method: string, url: string, body?: Record<string, unknown>) => {
    const req = Readable.from(body ? [JSON.stringify(body)] : []) as IncomingMessage
    req.url = url
    req.method = method
    const res = new ServerResponse(req)
    let raw = ''
    let status = 0
    res.writeHead = ((s: number) => {
      status = s
      return res
    }) as ServerResponse['writeHead']
    res.end = ((chunk?: string) => {
      raw = typeof chunk === 'string' ? chunk : ''
      return res
    }) as ServerResponse['end']
    const api = {
      generateProject: async (_id, opts) => {
        seenAutoChain.push(opts?.autoChain)
        return { queued: 1, skipped: 0, deferred: 1, pipelineActive: Boolean(opts?.autoChain) }
      },
      listGlobalSubjects: () => items,
      saveGlobalSubject: (input) => {
        const row = { id: 'sub-1', name: input.name }
        items.push(row)
        return row
      },
      deleteGlobalSubject: (id) => {
        const idx = items.findIndex((r) => r.id === id)
        if (idx < 0) return false
        items.splice(idx, 1)
        return true
      },
    } as CanvasApi
    await handleCanvasApiRequest(api, req, res)
    return { status, data: JSON.parse(raw) as Record<string, unknown> }
  }

  await call('POST', '/canvas-api/projects/generate', { id: 'p1' })
  await call('POST', '/canvas-api/projects/generate', { id: 'p1', autoChain: false })
  assert.deepEqual(seenAutoChain, [true, false])

  const created = await call('POST', '/canvas-api/subjects', { name: '小满', appearance: '红风衣', refAssetIds: ['r1'] })
  assert.equal(created.status, 200)
  const listed = await call('GET', '/canvas-api/subjects')
  assert.equal((listed.data.items as unknown[]).length, 1)
  const deleted = await call('DELETE', '/canvas-api/subjects?id=sub-1')
  assert.equal(deleted.status, 200)
  assert.equal(items.length, 0)
})
