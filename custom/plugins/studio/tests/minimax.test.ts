import assert from 'node:assert/strict'
import test from 'node:test'
import { generateImages, isMiniMaxUrl, normalizeMiniMaxV1Base } from '../src/image-client.ts'
import { DEFAULT_PRESETS, normalizePresets, resolvePreset } from '../src/presets.ts'
import { generateVideo } from '../src/video-client.ts'

test('MiniMax 主机识别与预设解析', () => {
  const presets = normalizePresets(DEFAULT_PRESETS)
  assert.equal(isMiniMaxUrl('https://api.minimaxi.com/v1'), true)
  assert.equal(isMiniMaxUrl('https://api.minimax.io'), true)
  assert.equal(isMiniMaxUrl('https://api.openai.com/v1'), false)

  assert.equal(normalizeMiniMaxV1Base('https://api.minimaxi.com'), 'https://api.minimaxi.com/v1')
  assert.equal(normalizeMiniMaxV1Base('https://api.minimaxi.com/v1/image_generation'), 'https://api.minimaxi.com/v1')

  const picked = resolvePreset(presets, 'openai-compatible', 'https://api.minimaxi.com/v1')
  assert.equal(picked.id, 'minimax-images')
  assert.equal(picked.maxCount, 9)
})

test('MiniMax 图片生成：原生 /v1/image_generation 请求与 base64/参考图解析', async () => {
  const presets = normalizePresets(DEFAULT_PRESETS)
  const preset = resolvePreset(presets, 'openai-compatible', 'https://api.minimaxi.com/v1')

  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; body: Record<string, unknown> }> = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> })
    return new Response(
      JSON.stringify({
        base_resp: { status_code: 0, status_msg: 'success' },
        data: {
          image_base64: [Buffer.from('fake-jpg-bytes').toString('base64')],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch

  try {
    const results = await generateImages({
      baseUrl: 'https://api.minimaxi.com/v1',
      apiKey: 'sk-minimax-test',
      model: 'image-01',
      preset,
      prompt: '赛博朋克雨夜街头',
      negativePrompt: '模糊',
      size: '1280x720',
      count: 1,
      reference: { bytes: new Uint8Array([1, 2, 3]), mime: 'image/png', filename: 'ref.png' },
      timeoutMs: 10_000,
    })

    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://api.minimaxi.com/v1/image_generation')
    assert.equal(calls[0].body.model, 'image-01')
    assert.equal(calls[0].body.aspect_ratio, '16:9')
    assert.ok(Array.isArray(calls[0].body.subject_reference))
    assert.equal(results.length, 1)
    assert.equal(Buffer.from(results[0].bytes).toString('utf8'), 'fake-jpg-bytes')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('MiniMax 视频生成：提交 -> 轮询 -> 获取文件链接 -> 下载 MP4 全链路', async () => {
  const originalFetch = globalThis.fetch
  let pollCount = 0
  const visited: string[] = []

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    visited.push(url)

    if (url.endsWith('/v1/video_generation')) {
      return new Response(
        JSON.stringify({ task_id: 'task-999', base_resp: { status_code: 0, status_msg: 'success' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (url.includes('/v1/query/video_generation?task_id=task-999')) {
      pollCount += 1
      if (pollCount === 1) {
        return new Response(
          JSON.stringify({ status: 'Processing', base_resp: { status_code: 0 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ status: 'Success', file_id: 'file-888', base_resp: { status_code: 0 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (url.includes('/v1/files/retrieve?file_id=file-888')) {
      return new Response(
        JSON.stringify({
          file: { file_id: 'file-888', download_url: 'https://cdn.example.com/out.mp4' },
          base_resp: { status_code: 0 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (url === 'https://cdn.example.com/out.mp4') {
      return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' },
      })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch

  try {
    const result = await generateVideo({
      baseUrl: 'https://api.minimaxi.com',
      apiKey: 'sk-minimax-test',
      model: 'MiniMax-Hailuo-2.3',
      prompt: '航拍雾中松林，电影质感',
      duration: 6,
      resolution: '768P',
      firstFrame: { bytes: new Uint8Array([9, 8, 7]), mime: 'image/png', filename: 'first.png' },
      timeoutMs: 15_000,
      pollIntervalMs: 200,
    })

    assert.equal(result.taskId, 'task-999')
    assert.equal(result.fileId, 'file-888')
    assert.equal(result.mime, 'video/mp4')
    assert.equal(result.bytes.length, 8)
    assert.equal(pollCount, 2)
    assert.equal(visited.length, 5)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('MiniMax V2 视频生成（api.minimax.cn/v2/video_generation + MiniMax-H3）全链路', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; body?: Record<string, unknown> }> = []
  let polls = 0

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({
      url,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
    })

    if (url === 'https://api.minimax.cn/v2/video_generation') {
      return new Response(JSON.stringify({ task_id: 'v2-task-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url === 'https://api.minimax.cn/v2/query/video_generation/v2-task-123') {
      polls += 1
      if (polls === 1) {
        return new Response(JSON.stringify({ task: { id: 'v2-task-123', status: 'running' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(
        JSON.stringify({
          task: {
            id: 'v2-task-123',
            status: 'succeeded',
            content: { url: 'https://cdn.hailuoai.com/prod/v2-out.mp4' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (url === 'https://cdn.hailuoai.com/prod/v2-out.mp4') {
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' },
      })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch

  try {
    const result = await generateVideo({
      baseUrl: 'https://api.minimax.cn/v2/video_generation',
      apiKey: 'sk-minimax-v2',
      model: 'MiniMax-H3',
      prompt: '未来都市航拍',
      duration: 6,
      resolution: '768P',
      firstFrame: { bytes: new Uint8Array([7, 8]), mime: 'image/png', filename: 'frame.png' },
      timeoutMs: 15_000,
      pollIntervalMs: 200,
    })

    assert.equal(calls[0].url, 'https://api.minimax.cn/v2/video_generation')
    assert.ok(Array.isArray(calls[0].body?.content))
    assert.equal((calls[0].body?.content as unknown[]).length, 2)
    assert.equal(calls[1].url, 'https://api.minimax.cn/v2/query/video_generation/v2-task-123')
    assert.equal(result.taskId, 'v2-task-123')
    assert.equal(result.bytes.length, 4)
  } finally {
    globalThis.fetch = originalFetch
  }
})
