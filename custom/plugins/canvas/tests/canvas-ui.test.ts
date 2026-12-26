import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { renderCanvasHtml } from '../src/web-ui.ts'

/** 画布页面在 jsdom 中的运行实例与请求记录。 */
interface Harness {
  dom: JSDOM
  window: JSDOM['window']
  requests: Array<{ path: string; method: string; body: string }>
  errors: string[]
  shots: Array<Record<string, unknown>>
  blobs: Blob[]
  waitFor(check: () => boolean): Promise<void>
}

/** 一张图片节点、一个引用它的空镜头，以及一个视频节点。 */
const SHOTS: Array<Record<string, unknown>> = [
  {
    id: 'shot-1',
    projectId: 'p1',
    seq: 1,
    type: 'image',
    x: 100,
    y: 100,
    prompt: '雨夜霓虹街头',
    negativePrompt: '',
    text: '',
    duration: 3,
    size: '1024x1024',
    params: { ratio: 'auto', resolution: '', count: 1, modelId: '', videoModelId: '', mentions: [] },
    status: 'ready',
    jobId: '',
    assetIds: ['asset-a', 'asset-b'],
    refShotId: '',
    refAssetId: '',
    refAssetIds: [],
    error: '',
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'shot-2',
    projectId: 'p1',
    seq: 2,
    type: 'image',
    x: 400,
    y: 100,
    prompt: '便利店门口',
    negativePrompt: '',
    text: '',
    duration: 3,
    size: '1024x1024',
    params: { ratio: 'auto', resolution: '', count: 1, modelId: '', videoModelId: '', mentions: [] },
    status: 'draft',
    jobId: '',
    assetIds: [],
    refShotId: 'shot-1',
    refAssetId: '',
    refAssetIds: [],
    error: '',
    createdAt: 2,
    updatedAt: 2,
  },
  {
    id: 'shot-3',
    projectId: 'p1',
    seq: 3,
    type: 'video',
    x: 700,
    y: 100,
    prompt: '镜头推近',
    negativePrompt: '',
    text: '',
    duration: 6,
    size: '',
    params: { ratio: '16:9', resolution: '1080P', count: 1, modelId: '', videoModelId: '', mentions: [] },
    status: 'ready',
    jobId: '',
    assetIds: ['asset-v'],
    refShotId: '',
    refAssetId: '',
    refAssetIds: [],
    error: '',
    createdAt: 3,
    updatedAt: 3,
  },
]

/** 一个音频节点，用于验证配音生成入口。 */
const AUDIO_SHOT: Record<string, unknown> = {
  id: 'shot-audio',
  projectId: 'p1',
  seq: 4,
  type: 'audio',
  x: 100,
  y: 700,
  prompt: '',
  negativePrompt: '',
  text: '欢迎收看本期节目',
  duration: 3,
  size: '',
  params: { ratio: '16:9', resolution: '', count: 1, modelId: '', videoModelId: '', speechModelId: '', mentions: [] },
  status: 'draft',
  jobId: '',
  assetIds: [],
  refShotId: '',
  refAssetId: '',
  refAssetIds: [],
  error: '',
  createdAt: 4,
  updatedAt: 4,
}

/** 建立运行真实页面脚本的 jsdom 环境，并把 fetch 换成可断言的桩。 */
function boot(t: test.TestContext, extraShots: Array<Record<string, unknown>> = []): Harness {
  const requests: Harness['requests'] = []
  const errors: string[] = []
  const blobs: Blob[] = []
  const shots = [...SHOTS, ...extraShots].map((shot) => ({ ...shot, params: { ...(shot.params as object) } }))
  const respond = (payload: unknown) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
    json: async () => JSON.parse(JSON.stringify(payload)),
  })
  const dom = new JSDOM(renderCanvasHtml(), {
    runScripts: 'dangerously',
    url: 'http://localhost/canvas',
    beforeParse(window) {
      window.addEventListener('error', (event) => {
        errors.push(String((event as ErrorEvent).error ?? (event as ErrorEvent).message))
      })
      window.addEventListener('unhandledrejection', (event) => {
        errors.push(String((event as PromiseRejectionEvent).reason))
      })
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
      window.confirm = () => true
      window.Element.prototype.getBoundingClientRect = function rect() {
        return { x: 0, y: 0, left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800, toJSON() {} } as DOMRect
      }
      // jsdom 不做布局计算；固定卡片实测高度，验证页面按真实高度而不是估算常量计算。
      Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 620 })
      // 导出走 Blob 下载：拦住 URL 与链接点击，把生成的内容留在测试里断言。
      Object.defineProperty(window.URL, 'createObjectURL', {
        configurable: true,
        value: (blob: Blob) => {
          blobs.push(blob)
          return 'blob:mock'
        },
      })
      Object.defineProperty(window.URL, 'revokeObjectURL', { configurable: true, value: () => {} })
      window.HTMLAnchorElement.prototype.click = function anchorClick() {}
      window.fetch = (async (input: string, init: RequestInit = {}) => {
        const path = String(input)
        const method = (init.method ?? 'GET').toUpperCase()
        const body = typeof init.body === 'string' ? init.body : ''
        requests.push({ path, method, body })
        if (path === '/canvas-api/projects' && method === 'GET') {
          return respond({
            items: [{ id: 'p1', title: 'demo', stats: { total: shots.length, ready: 2, generating: 0, failed: 0 } }],
          })
        }
        if (path.startsWith('/canvas-api/project?')) {
          return respond({
            project: { id: 'p1', title: 'demo', ratio: '16:9', createdAt: 1, updatedAt: 1 },
            shots,
            stats: { total: shots.length, ready: 2, generating: 0, failed: 0 },
            capability: {
              configured: true,
              id: 'profile-1',
              profileId: 'profile-1',
              model: 'fake-image',
              presetLabel: 'OpenAI 兼容服务',
              sizes: [{ id: '1024x1024', label: '1024 × 1024', ratio: '1:1', size: '1024x1024' }],
              maxCount: 4,
              supportsReference: true,
              supportsReferenceLines: true,
              profiles: [
                {
                  id: 'profile-1',
                  model: 'fake-image',
                  presetLabel: 'OpenAI 兼容服务',
                  sizes: [
                    { id: '1024x1024', label: '1024 × 1024', ratio: '1:1', size: '1024x1024' },
                    { id: '1536x864', label: '1536 × 864', ratio: '16:9', size: '1536x864' },
                  ],
                  maxCount: 4,
                  supportsReference: true,
                },
                {
                  id: 'profile-2',
                  model: 'second-image',
                  presetLabel: '备用服务',
                  sizes: [{ id: '768x1344', label: '768 × 1344', ratio: '9:16', size: '768x1344' }],
                  maxCount: 1,
                  supportsReference: false,
                },
              ],
              video: {
                configured: true,
                profileId: 'video-1',
                model: 'fake-video',
                providerLabel: 'MiniMax 海螺视频',
                durations: [6, 10],
                resolutions: ['768P', '1080P'],
                supportsFirstFrame: true,
                profiles: [
                  {
                    id: 'video-1',
                    model: 'fake-video',
                    providerLabel: 'MiniMax 海螺视频',
                    durations: [6, 10],
                    resolutions: ['768P', '1080P'],
                    supportsFirstFrame: true,
                  },
                  {
                    id: 'video-2',
                    model: 'second-video',
                    providerLabel: '视频模型服务',
                    durations: [5],
                    resolutions: ['720P'],
                    supportsFirstFrame: false,
                  },
                ],
              },
              speech: {
                configured: true,
                profiles: [
                  { id: 'speech-1', model: 'fake-speech', providerLabel: 'MiniMax 语音合成' },
                  { id: 'speech-2', model: 'second-speech', providerLabel: '语音合成服务' },
                ],
              },
            },
          })
        }
        if (path === '/canvas-api/render' && method === 'POST') {
          return respond({ task: { id: 'rt-1', status: 'running', done: 1, total: 3 } })
        }
        if (path.startsWith('/canvas-api/render?taskId=') && method === 'GET') {
          const canceled = requests.some((req) => req.path === '/canvas-api/render/cancel')
          return respond({ task: { id: 'rt-1', status: canceled ? 'canceled' : 'running', done: 1, total: 3 } })
        }
        if (path === '/canvas-api/render/cancel' && method === 'POST') {
          return respond({ task: { id: 'rt-1', status: 'canceled', done: 1, total: 3 } })
        }
        if (path === '/canvas-api/critique' && method === 'POST') {
          return respond({
            critique: {
              score: 8,
              summary: '画面信息完整，运镜可执行。',
              strengths: ['光线描述具体'],
              issues: ['缺少主体动作'],
              suggestion: '雨夜霓虹街头，女孩抱起发光的猫，镜头缓慢推近',
              withImage: true,
            },
          })
        }
        if (path === '/canvas-api/plan' && method === 'POST') {
          return respond({
            plan: {
              title: '测试分镜',
              shots: [
                { type: 'image', prompt: '雨夜街头', duration: 3, ref: 0 },
                { type: 'video', prompt: '推近镜头', duration: 6, ref: 1 },
              ],
            },
          })
        }
        if (path === '/canvas-api/projects/generate' && method === 'POST') {
          return respond({ queued: 2, skipped: 0 })
        }
        if (path === '/canvas-api/shots' && method === 'POST') {
          const payload = JSON.parse(body) as Record<string, unknown>
          const shot = {
            id: `shot-new-${shots.length + 1}`,
            projectId: 'p1',
            seq: shots.length + 1,
            type: payload.type ?? 'image',
            x: payload.x,
            y: payload.y,
            prompt: payload.prompt ?? '',
            negativePrompt: '',
            text: payload.text ?? '',
            duration: payload.duration ?? 3,
            size: payload.size ?? '',
            params: payload.params ?? {},
            status: 'draft',
            jobId: '',
            assetIds: [],
            refShotId: payload.refShotId ?? '',
            refAssetId: '',
            refAssetIds: payload.refAssetIds ?? [],
            error: '',
            createdAt: 9,
            updatedAt: 9,
          }
          shots.push(shot)
          return respond({ shot })
        }
        if (path.startsWith('/canvas-api/shots/update')) {
          const payload = JSON.parse(body) as Record<string, unknown>
          const target = shots.find((shot) => shot.id === payload.id)
          if (target) {
            if (payload.params && target.params) {
              payload.params = { ...(target.params as object), ...(payload.params as object) }
            }
            Object.assign(target, payload)
          }
          return respond({ shot: target })
        }
        if (path.startsWith('/canvas-api/shots/generate')) {
          const payload = JSON.parse(body) as Record<string, unknown>
          const target = shots.find((shot) => shot.id === payload.id)!
          Object.assign(target, { status: 'generating', jobId: 'job-1' })
          return respond({ shot: target })
        }
        if (path.startsWith('/canvas-api/shots/cancel')) {
          const payload = JSON.parse(body) as Record<string, unknown>
          const target = shots.find((shot) => shot.id === payload.id)!
          Object.assign(target, { status: 'draft', jobId: '', error: '' })
          return respond({ shot: target })
        }
        if (path.startsWith('/canvas-api/shots/duplicate')) {
          const payload = JSON.parse(body) as Record<string, unknown>
          const source = shots.find((shot) => shot.id === payload.id)!
          const copy = { ...source, id: 'shot-copy', seq: shots.length + 1, x: (source.x as number) + 300 }
          shots.push(copy)
          return respond({ shot: copy })
        }
        if (path.startsWith('/canvas-api/shots/upload')) {
          const payload = JSON.parse(body) as Record<string, unknown>
          const shot = {
            id: `shot-upload-${shots.length + 1}`,
            projectId: 'p1',
            seq: shots.length + 1,
            type: 'image',
            x: payload.x,
            y: payload.y,
            prompt: '本地素材',
            negativePrompt: '',
            text: '',
            duration: 3,
            size: '',
            params: { ratio: 'auto', resolution: '', count: 1, modelId: '', videoModelId: '', mentions: [] },
            status: 'ready',
            jobId: '',
            assetIds: ['asset-upload'],
            refShotId: '',
            refAssetId: '',
            refAssetIds: [],
            error: '',
            createdAt: 10,
            updatedAt: 10,
          }
          shots.push(shot)
          return respond({ shot })
        }
        if (path.startsWith('/canvas-api/shots/positions')) {
          const payload = JSON.parse(body) as { items: Array<{ id: string; x: number; y: number }> }
          const updated = payload.items.map((item) => {
            const target = shots.find((shot) => shot.id === item.id)!
            Object.assign(target, { x: item.x, y: item.y })
            return target
          })
          return respond({ shots: updated })
        }
        return respond({ ok: true })
      }) as typeof fetch
    },
  })
  const waitFor = async (check: () => boolean) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (check()) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error(`页面状态未在预期时间内就绪；页面错误：${errors.join(' | ') || '无'}`)
  }
  t.after(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40))
    dom.window.close()
  })
  return { dom, window: dom.window, requests, errors, shots, blobs, waitFor }
}

/** 派发鼠标事件，补齐 jsdom 缺失的坐标属性。 */
function mouse(window: JSDOM['window'], target: EventTarget, type: string, init: MouseEventInit): void {
  target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, ...init }))
}

/** 派发键盘事件。 */
function key(window: JSDOM['window'], target: EventTarget, keyName: string): void {
  target.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: keyName }))
}

/** 按文本找按钮。 */
function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((button) => button.textContent === text)
  assert.ok(found, `没有找到按钮「${text}」`)
  return found as HTMLButtonElement
}

/** 读取最后一次请求体。 */
function lastBody(harness: Harness, pathPart: string): Record<string, unknown> {
  const hits = harness.requests.filter((request) => request.path.includes(pathPart))
  assert.ok(hits.length > 0, `没有命中接口 ${pathPart}`)
  return JSON.parse(hits[hits.length - 1].body) as Record<string, unknown>
}

test('页面渲染多类型节点，遮罩不会覆盖有内容的画布', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const empty = document.getElementById('emptyState')
  assert.equal(empty?.hidden, true)
  assert.equal(document.querySelectorAll('.node .dot.out').length, 3)
  assert.equal(document.querySelectorAll('.node .node-media img').length, 1)
  assert.equal(document.querySelectorAll('.node[data-type="video"] .node-media video').length, 1)
  assert.equal(document.querySelector('.node[data-type="video"] .type-chip')?.textContent, '视')
})

test('多图镜头可以翻页，双击打开大图预览', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node img').length === 1)
  const document = harness.dom.window.document
  const image = document.querySelector('.node .node-media img') as HTMLImageElement
  assert.match(image.src, /asset-a/)

  const next = document.querySelector('.media-nav button:last-child') as HTMLButtonElement
  mouse(harness.window, next, 'click', { button: 0 })
  await harness.waitFor(() => /asset-b/.test((document.querySelector('.node img') as HTMLImageElement).src))

  const preview = document.getElementById('previewModal')
  assert.equal(preview?.hidden, true)
  mouse(harness.window, document.querySelector('.node .node-media img') as Element, 'dblclick', { button: 0 })
  await harness.waitFor(() => preview?.hidden === false)
  assert.match((document.getElementById('previewImage') as HTMLImageElement).src, /asset-b/)
})

test('右键菜单可以复制节点', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node') as HTMLElement
  mouse(harness.window, node, 'contextmenu', { button: 2, clientX: 120, clientY: 140 })

  const menu = document.getElementById('menu') as HTMLElement
  assert.equal(menu.hidden, false)
  const items = Array.from(menu.querySelectorAll('button')).map((button) => button.textContent)
  assert.ok(items.includes('复制节点'))
  assert.ok(items.includes('以当前画面为参考重生一张'))

  mouse(harness.window, buttonByText(menu, '复制节点'), 'click', { button: 0 })
  await harness.waitFor(() => harness.requests.some((request) => request.path.startsWith('/canvas-api/shots/duplicate')))
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 4)
})

test('按住 Shift 拖拽可以框选多个节点', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const viewport = document.getElementById('viewport') as HTMLElement

  mouse(harness.window, viewport, 'mousedown', { button: 0, shiftKey: true, clientX: 10, clientY: 10 })
  mouse(harness.window, harness.window, 'mousemove', { clientX: 1150, clientY: 780 })
  await harness.waitFor(() => document.querySelectorAll('.node.selected').length === 3)
  mouse(harness.window, harness.window, 'mouseup', { clientX: 1150, clientY: 780 })
  assert.equal(document.querySelectorAll('.node.selected').length, 3)

  key(harness.window, harness.window, 'Escape')
  assert.equal(document.querySelectorAll('.node.selected').length, 0)
})

test('从圆点拖到另一个节点即建立参考关系', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const nodes = document.querySelectorAll('.node')
  const dot = (nodes[1] as HTMLElement).querySelector('.dot.out') as HTMLElement
  const target = nodes[0] as HTMLElement

  mouse(harness.window, dot, 'mousedown', { button: 0, clientX: 300, clientY: 150 })
  mouse(harness.window, harness.window, 'mousemove', { clientX: 260, clientY: 150 })
  const temp = document.getElementById('tempLink') as SVGPathElement
  assert.equal(temp.hidden, false)

  mouse(harness.window, target, 'mouseup', { clientX: 260, clientY: 150 })
  await harness.waitFor(() => harness.requests.some((request) => request.path.startsWith('/canvas-api/shots/update')
    && request.body.includes('shot-1')))
  assert.equal(temp.hidden, true)
})

test('新建节点菜单列出全部类型，待接入项只给提示不建节点', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  mouse(harness.window, document.getElementById('addShot') as HTMLElement, 'click', { button: 0 })

  const menu = document.getElementById('newMenu') as HTMLElement
  assert.equal(menu.hidden, false)
  const labels = Array.from(menu.querySelectorAll('button')).map((button) => button.textContent)
  for (const label of ['图片', '视频', '音频', '文本', '便签', '表格', '主体', '从资产库选择', '本地上传']) {
    assert.ok(labels.some((text) => text?.startsWith(label)), `新建节点菜单缺少「${label}」`)
  }
  assert.ok(labels.some((text) => text?.startsWith('多轨时间线')), '缺少多轨时间线入口')
  assert.ok(labels.some((text) => text?.startsWith('导演台')), '缺少导演台入口')
  assert.ok(labels.some((text) => text?.startsWith('3D 模型')), '缺少 3D 模型项')

  mouse(harness.window, buttonByText(menu, '3D 模型待接入'), 'click', { button: 0 })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(harness.requests.filter((request) => request.path === '/canvas-api/shots').length, 0)
  assert.equal((document.getElementById('toast') as HTMLElement).hidden, false)
})

test('节点右侧加号新建下游节点并自动连线', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-1"]') as HTMLElement
  mouse(harness.window, node.querySelector('.plus.right') as HTMLElement, 'click', { button: 0, clientX: 380, clientY: 200 })

  const menu = document.getElementById('newMenu') as HTMLElement
  assert.equal(menu.hidden, false)
  mouse(harness.window, buttonByText(menu, '视频'), 'click', { button: 0 })

  await harness.waitFor(() => harness.shots.some((shot) => shot.type === 'video' && shot.refShotId === 'shot-1'))
  const created = harness.shots.find((shot) => shot.type === 'video' && shot.refShotId === 'shot-1')!
  assert.equal(created.x, 100 + 280 + 80)
  assert.equal(harness.shots.filter((shot) => shot.type === 'video').length, 2)
})

test('视频节点内联参数（视频模型、时长、清晰度）写入后端', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-3"]') as HTMLElement

  const generate = buttonByText(node, '再生成一条')
  assert.equal(generate.disabled, false, '已配置视频模型时「生成视频」应可点击')

  const model = node.querySelector('select[data-field="videoModelId"]') as HTMLSelectElement
  assert.equal(model.options.length, 2, '应列出系统设置里的两套视频模型')

  mouse(harness.window, buttonByText(node, '10s'), 'click', { button: 0 })
  await harness.waitFor(() => lastBody(harness, '/shots/update').duration === 10)

  mouse(harness.window, buttonByText(node, '768P'), 'click', { button: 0 })
  await harness.waitFor(() => (lastBody(harness, '/shots/update').params as Record<string, unknown>).resolution === '768P')

  model.value = 'video-2'
  model.dispatchEvent(new harness.window.Event('change', { bubbles: true }))
  await harness.waitFor(() => (lastBody(harness, '/shots/update').params as Record<string, unknown>).videoModelId === 'video-2')

  assert.equal(harness.errors.length, 0, `页面错误：${harness.errors.join(' | ')}`)
})

test('视频节点可以排队生成视频', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-3"]') as HTMLElement

  mouse(harness.window, buttonByText(node, '再生成一条'), 'click', { button: 0 })
  await harness.waitFor(() => harness.requests.some((request) => request.path.startsWith('/canvas-api/shots/generate')))
  assert.equal(lastBody(harness, '/shots/generate').id, 'shot-3')
  await harness.waitFor(() => !!document.querySelector('.node[data-id="shot-3"] .node-progress'))
})

test('底部提示词条可以用 @ 引用节点素材并提交生成', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  const input = document.getElementById('composerInput') as HTMLTextAreaElement
  mouse(harness.window, document.getElementById('composerRef') as HTMLElement, 'click', { button: 0 })
  const menu = document.getElementById('menu') as HTMLElement
  mouse(harness.window, buttonByText(menu, '图片1'), 'click', { button: 0 })
  assert.match(input.value, /@图片1/)
  assert.equal(document.querySelectorAll('#composerChips .chip.on').length, 1)

  input.value = '@图片1 的动作，换成雪夜场景'
  input.dispatchEvent(new harness.window.Event('input', { bubbles: true }))
  mouse(harness.window, document.getElementById('composerSend') as HTMLElement, 'click', { button: 0 })

  await harness.waitFor(() => harness.shots.some((shot) => String(shot.prompt).includes('雪夜')))
  const created = harness.shots.find((shot) => String(shot.prompt).includes('雪夜'))!
  assert.deepEqual(created.refAssetIds, ['asset-b'])
  assert.equal(created.refShotId, 'shot-1')
  assert.deepEqual((created.params as Record<string, unknown>).mentions, ['shot-1'])
  await harness.waitFor(() => harness.requests.some((request) => request.path.startsWith('/canvas-api/shots/generate')))
})

test('本地上传直接把文件变成已就绪节点', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const input = document.getElementById('fileInput') as HTMLInputElement
  const file = new harness.window.File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], '本地图.png', { type: 'image/png' })
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  input.dispatchEvent(new harness.window.Event('change', { bubbles: true }))

  await harness.waitFor(() => harness.requests.some((request) => request.path.startsWith('/canvas-api/shots/upload')))
  const body = lastBody(harness, '/shots/upload')
  assert.equal(body.filename, '本地图.png')
  assert.ok(String(body.contentBase64).length > 0)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 4)
})

test('改生成参数只原地更新控件，提示词输入框不丢焦点', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-1"]') as HTMLElement
  mouse(harness.window, node, 'mousedown', { button: 0 })
  const area = node.querySelector('textarea') as HTMLTextAreaElement
  area.focus()
  assert.equal(document.activeElement, area)

  mouse(harness.window, buttonByText(node, '16:9'), 'click', { button: 0 })
  await harness.waitFor(() => buttonByText(node, '16:9').classList.contains('on'))

  assert.equal((lastBody(harness, '/shots/update').params as Record<string, unknown>).ratio, '16:9')
  assert.equal(document.querySelector('.node[data-id="shot-1"]'), node, '参数变化不应重建节点 DOM')
  assert.equal(document.activeElement, area, '提示词输入框应保持焦点')
  assert.equal(area.value, '雨夜霓虹街头')
  assert.ok(!buttonByText(node, '1:1').classList.contains('on'), '旧比例应取消高亮')
})

test('提示词里的 @ 引用与引用 chip 双向对齐', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const input = document.getElementById('composerInput') as HTMLTextAreaElement
  const chipCount = () => document.querySelectorAll('#composerChips .chip.on').length

  input.value = '@图片1 的动作，参考 @视频3'
  input.dispatchEvent(new harness.window.Event('input', { bubbles: true }))
  await harness.waitFor(() => chipCount() === 2)

  input.value = '@图片1 的动作'
  input.dispatchEvent(new harness.window.Event('input', { bubbles: true }))
  await harness.waitFor(() => chipCount() === 1)

  input.value = '@图片1 和 @视频3'
  input.dispatchEvent(new harness.window.Event('input', { bubbles: true }))
  await harness.waitFor(() => chipCount() === 2)

  mouse(harness.window, buttonByText(document.getElementById('composerChips') as HTMLElement, '@图片1'), 'click', { button: 0 })
  await harness.waitFor(() => !input.value.includes('@图片1'))
  assert.equal(chipCount(), 1, '移除 chip 应同时删掉文本里的引用')
  assert.match(input.value, /@视频3/)
})

test('适应视图按节点实测高度缩放', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const transform = (document.getElementById('world') as HTMLElement).style.transform
  assert.ok(!/scale\(1\)/.test(transform), `高度 620 的节点不应按 520 估算缩放；实际 ${transform}`)
})

test('自动整理按节点实测高度留出行距', async (t) => {
  const extra = [4, 5].map((seq) => ({
    ...SHOTS[1]!,
    id: `shot-${seq}`,
    seq,
    x: 1000,
    y: 600,
    prompt: '补充镜头',
    status: 'draft',
    assetIds: [],
    refShotId: '',
  }))
  const harness = boot(t, extra)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 5)
  const document = harness.dom.window.document

  mouse(harness.window, document.getElementById('autoLayout') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => harness.requests.some((request) => request.path.includes('/shots/positions')))
  const items = lastBody(harness, '/shots/positions').items as Array<{ id: string; y: number }>
  assert.equal(items[0]?.y, 60)
  assert.equal(items[4]?.y, 60 + 620 + 48, '第二行应跳过实测高度 620 再加行距')
})

test('取消生成只给提示，不把节点标成失败', async (t) => {
  const harness = boot(t)
  const document = harness.dom.window.document
  await harness.waitFor(() => document.querySelectorAll('.node').length === 3)

  mouse(harness.window, buttonByText(document.querySelector('.node[data-id="shot-2"]') as HTMLElement, '生成画面'), 'click', { button: 0 })
  await harness.waitFor(() => !!document.querySelector('.node[data-id="shot-2"] .node-progress'))

  const running = document.querySelector('.node[data-id="shot-2"]') as HTMLElement
  mouse(harness.window, buttonByText(running, '取消'), 'click', { button: 0 })
  await harness.waitFor(() => !document.querySelector('.node[data-id="shot-2"] .node-progress'))

  assert.equal(document.querySelector('.node-error'), null, '取消不是失败，不应出现红色错误文案')
  const toast = document.getElementById('toast') as HTMLElement
  assert.equal(toast.hidden, false)
  assert.match(toast.textContent ?? '', /已取消/)
})

test('图片节点可以切换生成模型，尺寸与数量跟随所选模型', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-1"]') as HTMLElement
  mouse(harness.window, node, 'mousedown', { button: 0 })

  const model = node.querySelector('select[data-field="modelId"]') as HTMLSelectElement
  assert.equal(model.options.length, 2, '应列出创作中心里的两套图片模型')

  model.value = 'profile-2'
  model.dispatchEvent(new harness.window.Event('change', { bubbles: true }))
  await harness.waitFor(() => (lastBody(harness, '/shots/update').params as Record<string, unknown>).modelId === 'profile-2')

  const params = lastBody(harness, '/shots/update').params as Record<string, unknown>
  assert.equal(params.ratio, '', '换模型后比例回到自适应')
  await harness.waitFor(() => node.querySelectorAll('.chips[data-field="ratio"] .chip').length === 2)
  assert.ok(buttonByText(node, '9:16'), '比例 chips 应换成新模型的尺寸表')
  assert.equal((node.querySelector('select[data-field="count"]') as HTMLSelectElement).options.length, 1)
  assert.equal(harness.errors.length, 0, `页面错误：${harness.errors.join(' | ')}`)
})

test('拖动节点时吸附到其它节点的边并显示参考线', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-3"]') as HTMLElement

  mouse(harness.window, node.querySelector('.node-cap') as HTMLElement, 'mousedown', { button: 0, clientX: 800, clientY: 120 })
  // 先拖远（不吸附），再回到对齐位置附近：吸附必须以按下时的坐标为基准。
  mouse(harness.window, harness.window, 'mousemove', { clientX: 800, clientY: 160 })
  mouse(harness.window, harness.window, 'mousemove', { clientX: 800, clientY: 123 })

  const guide = document.querySelector('#guides .guide-h') as HTMLElement | null
  assert.ok(guide, '与其它节点顶边对齐时应显示水平参考线')
  assert.equal(guide?.style.top, '100px')

  mouse(harness.window, harness.window, 'mouseup', { clientX: 800, clientY: 123 })
  await harness.waitFor(() => harness.requests.some((request) => request.path.includes('/shots/positions')))
  const items = lastBody(harness, '/shots/positions').items as Array<{ id: string; y: number }>
  assert.equal(items[0]?.y, 100, '3px 的偏移应被吸附回对齐位置')
  assert.equal(document.querySelector('#guides .guide-h'), null, '松开后参考线应清除')
})

test('多选右键可对齐与等距分布', async (t) => {
  const extra = { ...SHOTS[2]!, id: 'shot-4', seq: 4, x: 950, y: 300, prompt: '收尾', assetIds: [] }
  const harness = boot(t, [extra])
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 4)
  const document = harness.dom.window.document

  harness.window.dispatchEvent(new harness.window.KeyboardEvent('keydown', {
    key: 'a',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  }))
  assert.equal(document.querySelectorAll('.node.selected').length, 4)
  assert.ok(document.getElementById('menu') !== null)

  const menu = document.getElementById('menu') as HTMLElement
  mouse(harness.window, document.querySelector('.node[data-id="shot-1"]') as HTMLElement, 'contextmenu', { button: 2, clientX: 200, clientY: 200 })
  const labels = Array.from(menu.querySelectorAll('button')).map((button) => button.textContent)
  for (const label of ['左对齐', '水平居中', '右对齐', '顶对齐', '垂直居中', '底对齐', '水平等距', '垂直等距']) {
    assert.ok(labels.includes(label), `节点菜单缺少「${label}」`)
  }

  mouse(harness.window, buttonByText(menu, '顶对齐'), 'click', { button: 0 })
  await harness.waitFor(() => harness.shots.every((shot) => shot.y === 100))

  mouse(harness.window, document.querySelector('.node[data-id="shot-1"]') as HTMLElement, 'contextmenu', { button: 2, clientX: 200, clientY: 200 })
  mouse(harness.window, buttonByText(menu, '水平等距'), 'click', { button: 0 })
  await harness.waitFor(() => harness.shots.map((shot) => shot.x).join(',') === '100,383,667,950')
})

test('空白处菜单可以导出 Markdown 分镜表', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  mouse(harness.window, document.getElementById('viewport') as HTMLElement, 'contextmenu', { button: 2, clientX: 900, clientY: 600 })
  const menu = document.getElementById('menu') as HTMLElement
  mouse(harness.window, buttonByText(menu, '导出分镜清单'), 'click', { button: 0 })
  await harness.waitFor(() => harness.blobs.length === 1)

  const text = await new Promise<string>((resolve, reject) => {
    const reader = new harness.window.FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取导出的分镜表失败'))
    reader.readAsText(harness.blobs[0] as Blob)
  })
  assert.match(text, /^# demo/)
  assert.match(text, /\| 1 \| 图片 \| 雨夜霓虹街头 \|/)
  assert.match(text, /\| 3 \| 视频 \| 镜头推近 \|/)
  assert.match(text, /\| 6s \|/, '视频节点导出带时长')
  assert.match(text, /参考 图片1/, '参考关系写进表格')
})

test('生成期间有输入焦点时，状态变化仍会撤掉进度遮罩', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const typing = document.getElementById('composerInput') as HTMLTextAreaElement
  typing.focus()

  const running = harness.shots[1]!
  running.status = 'generating'
  running.jobId = 'job-2'
  mouse(harness.window, document.getElementById('refreshStatus') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => !!document.querySelector('.node[data-id="shot-2"] .node-progress'))

  running.status = 'failed'
  running.jobId = ''
  running.error = '额度不足，请充值后重试'
  mouse(harness.window, document.getElementById('refreshStatus') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => !document.querySelector('.node[data-id="shot-2"] .node-progress'))

  const node = document.querySelector('.node[data-id="shot-2"]') as HTMLElement
  assert.equal(node.querySelector('.badge')?.textContent, '失败')
  assert.match(node.querySelector('.node-error')?.textContent ?? '', /额度不足/)
  assert.equal(document.activeElement, typing, '状态回流不应打断正在输入的提示词')
  assert.equal(node.querySelector('.node-actions button')?.textContent, '生成画面')
})

test('生成中的轮询不会把正在拖动的节点弹回原位', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  mouse(harness.window, buttonByText(document.querySelector('.node[data-id="shot-2"]') as HTMLElement, '生成画面'), 'click', { button: 0 })
  await harness.waitFor(() => !!document.querySelector('.node[data-id="shot-2"] .node-progress'))

  const node = document.querySelector('.node[data-id="shot-3"]') as HTMLElement
  mouse(harness.window, node.querySelector('.node-cap') as HTMLElement, 'mousedown', { button: 0, clientX: 800, clientY: 400 })
  mouse(harness.window, harness.window, 'mousemove', { clientX: 900, clientY: 500 })
  const left = node.style.left
  assert.notEqual(left, '700px', '拖动应立即改变节点位置')

  // 等一轮轮询（1.8s）跑完，确认它没有用服务端坐标覆盖拖动中的节点。
  await new Promise((resolve) => setTimeout(resolve, 2400))
  assert.equal((document.querySelector('.node[data-id="shot-3"]') as HTMLElement).style.left, left, '轮询不应把拖动中的节点弹回')

  mouse(harness.window, harness.window, 'mouseup', { clientX: 900, clientY: 500 })
  await harness.waitFor(() => harness.requests.some((request) => request.path.includes('/shots/positions')))
  const items = lastBody(harness, '/shots/positions').items as Array<{ id: string; x: number }>
  assert.equal(items[0]?.x, Math.round((Number(left.replace('px', '')))))
})

test('未选中只展示图片，点击后浮出操作条并能预览大图', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-1"]') as HTMLElement

  assert.ok(node.classList.contains('collapsed'), '未选中时应收起参数区，只展示画面')
  assert.ok(!node.classList.contains('selected'))

  const tools = node.querySelector('.node-tools') as HTMLElement
  const labels = Array.from(tools.querySelectorAll('button')).map((button) => button.getAttribute('aria-label'))
  for (const label of ['预览', '下载', '变体', '转视频', 'AI 修图', '复制', '删除']) {
    assert.ok(labels.includes(label), `操作条缺少「${label}」`)
  }

  mouse(harness.window, node, 'mousedown', { button: 0 })
  assert.ok(node.classList.contains('selected'), '点击后应选中')
  assert.ok(!node.classList.contains('collapsed'), '选中后应展开参数与操作区')

  const preview = tools.querySelector('button[aria-label="预览"]') as HTMLButtonElement
  mouse(harness.window, preview, 'click', { button: 0 })
  await harness.waitFor(() => !(document.getElementById('previewModal') as HTMLElement).hidden)
  assert.equal((document.getElementById('previewHint') as HTMLElement).textContent, '图片1')
})

test('分镜条按序号排列镜头，点击定位并可用箭头调整顺序', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  mouse(harness.window, document.getElementById('toggleDrawer') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => document.querySelectorAll('.strip-card').length === 3)
  assert.equal((document.getElementById('drawer') as HTMLElement).hidden, false)

  const cards = Array.from(document.querySelectorAll('.strip-card')) as HTMLElement[]
  assert.deepEqual(cards.map((card) => card.getAttribute('data-id')), ['shot-1', 'shot-2', 'shot-3'])
  assert.equal(cards[0].querySelector('.strip-seq')?.textContent, '01')
  assert.match(cards[2].textContent || '', /视频/)

  mouse(harness.window, cards[1], 'click', { button: 0 })
  assert.ok(
    document.querySelector('.node[data-id="shot-2"]')?.classList.contains('selected'),
    '点击分镜卡应选中对应节点',
  )

  const firstCard = document.querySelector('.strip-card') as HTMLElement
  mouse(harness.window, buttonByText(firstCard, '↓'), 'click', { button: 0 })
  await harness.waitFor(() => harness.shots.find((shot) => shot.id === 'shot-1')?.seq === 2)
  const updates = harness.requests
    .filter((request) => request.path.includes('/canvas-api/shots/update'))
    .map((request) => JSON.parse(request.body) as Record<string, unknown>)
  assert.ok(
    updates.some((body) => body.id === 'shot-1' && body.seq === 2),
    '下移后应把新序号提交给后端',
  )
  await harness.waitFor(() => {
    const order = Array.from(document.querySelectorAll('.strip-card')).map((card) => card.getAttribute('data-id'))
    return order[0] === 'shot-2'
  })

  // 收起后不再占用画布右侧空间。
  mouse(harness.window, document.getElementById('drawerClose') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('drawer') as HTMLElement).hidden, true)
})

test('任务面板只列生成中与失败节点，可取消与重试', async (t) => {
  const harness = boot(t, [
    { ...SHOTS[0], id: 'shot-4', seq: 4, prompt: '正在生成的镜头', status: 'generating' },
    { ...SHOTS[0], id: 'shot-5', seq: 5, prompt: '失败的镜头', status: 'failed', error: '模型超时' },
  ])
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 5)
  const document = harness.dom.window.document

  mouse(harness.window, document.getElementById('toggleDrawer') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.querySelectorAll('#drawerTabs button')[1] as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => document.querySelectorAll('.task-row').length === 2)
  assert.equal((document.getElementById('taskSummary') as HTMLElement).textContent, '1 个生成中 · 1 个失败')

  const rows = Array.from(document.querySelectorAll('.task-row')) as HTMLElement[]
  assert.deepEqual(rows.map((row) => row.getAttribute('data-id')), ['shot-4', 'shot-5'])
  assert.match(rows[1].textContent || '', /模型超时/)

  mouse(harness.window, buttonByText(rows[0], '取消'), 'click', { button: 0 })
  await harness.waitFor(() => harness.requests.some((request) => request.path.includes('/canvas-api/shots/cancel')))
  await harness.waitFor(() => document.querySelectorAll('.task-row').length === 1)

  const retryRow = document.querySelector('.task-row') as HTMLElement
  mouse(harness.window, buttonByText(retryRow, '重试'), 'click', { button: 0 })
  await harness.waitFor(() => harness.requests.some((request) => request.path.includes('/canvas-api/shots/generate')))
})

test('AI 分镜先出草稿，确认后按顺序建节点并带上引用', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  mouse(harness.window, document.getElementById('aiPlan') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => !(document.getElementById('planModal') as HTMLElement).hidden)
  assert.match(document.querySelector('.plan-list')?.textContent || '', /确认后再创建节点/)

  const idea = document.getElementById('planIdea') as HTMLTextAreaElement
  idea.value = '雨夜街头，女孩追着发光的猫'
  mouse(harness.window, document.getElementById('planRun') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => document.querySelectorAll('.plan-shot').length === 2)
  const planRows = document.querySelectorAll('.plan-shot')
  assert.equal((planRows[0].querySelector('input') as HTMLInputElement).value, '雨夜街头')
  assert.match(planRows[1].textContent || '', /6s · 视频/)

  mouse(harness.window, document.getElementById('planCreate') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => document.querySelectorAll('.node').length === 5)
  assert.equal((document.getElementById('planModal') as HTMLElement).hidden, true)

  const creates = harness.requests
    .filter((request) => request.path === '/canvas-api/shots' && request.method === 'POST')
    .map((request) => JSON.parse(request.body) as Record<string, unknown>)
  assert.equal(creates.length, 2)
  assert.equal(creates[0].type, 'image')
  assert.equal(creates[1].type, 'video')
  assert.ok(String(creates[1].refShotId ?? '').length > 0, '第二个镜头应引用第一个镜头')
  assert.ok(harness.requests.some((request) => request.path === '/canvas-api/projects/generate'))
})

test('节点评审给出评分与建议，可一键改写提示词', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  const review = document.querySelector('.node[data-id="shot-1"] .node-tools button[aria-label="评审"]')
  assert.ok(review, '图片节点应有评审按钮')
  mouse(harness.window, review as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => Boolean(document.querySelector('.critique-score')))
  assert.match(document.getElementById('critiqueBody')?.textContent || '', /缺少主体动作/)
  assert.match(document.querySelector('.critique-badge')?.textContent || '', /已结合画面/)
  assert.equal((document.getElementById('critiqueApply') as HTMLButtonElement).disabled, false)

  mouse(harness.window, document.getElementById('critiqueApply') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((request) => {
      if (!request.path.includes('/canvas-api/shots/update')) return false
      const body = JSON.parse(request.body) as Record<string, unknown>
      return typeof body.prompt === 'string' && body.prompt.includes('抱起发光的猫')
    }),
  )
  assert.equal((document.getElementById('critiqueModal') as HTMLElement).hidden, true)
})

test('音频节点可以生成配音', async (t) => {
  const harness = boot(t, [AUDIO_SHOT])
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 4)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-audio"]') as HTMLElement
  assert.match(node.querySelector('.node-media')?.textContent || '', /还没有配音/)

  mouse(harness.window, node, 'mousedown', { button: 0 })
  const speak = node.querySelector('.node-actions button') as HTMLButtonElement
  assert.equal(speak.textContent, '生成配音')
  assert.equal(node.querySelector('.node-warn'), null, '已配置语音模型时不应再显示配音尚未接入警告')

  const modelSelect = node.querySelector('select[data-field="speechModelId"]') as HTMLSelectElement
  const voiceSelect = node.querySelector('select[data-field="voice"]') as HTMLSelectElement
  assert.ok(
    Array.from(voiceSelect.options).some((opt) => opt.textContent?.includes('MiniMax')),
    '默认 MiniMax 语音模型应展示 MiniMax 音色',
  )
  modelSelect.value = 'speech-2'
  modelSelect.dispatchEvent(new harness.window.Event('change', { bubbles: true }))
  await harness.waitFor(() =>
    Array.from(voiceSelect.options).some((opt) => opt.textContent?.includes('OpenAI')),
  )
  assert.ok(!Array.from(voiceSelect.options).some((opt) => opt.textContent?.includes('MiniMax')))

  const composerType = document.getElementById('composerType') as HTMLSelectElement
  composerType.value = 'audio'
  composerType.dispatchEvent(new harness.window.Event('change', { bubbles: true }))
  assert.doesNotMatch(document.getElementById('composerSummary')?.textContent || '', /待接入配音/)

  const before = harness.requests.filter((row) => row.path === '/canvas-api/shots/generate').length
  mouse(harness.window, speak, 'click', { button: 0 })
  await harness.waitFor(
    () => harness.requests.filter((row) => row.path === '/canvas-api/shots/generate').length > before,
  )
  const sent = harness.requests.filter((row) => row.path === '/canvas-api/shots/generate').pop()
  assert.deepEqual(JSON.parse(sent?.body || '{}'), { id: 'shot-audio' })
})

test('工作流模板一键铺开多个已连线节点', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  mouse(harness.window, document.getElementById('openTemplates') as HTMLElement, 'click', { button: 0 })
  const modal = document.getElementById('templateModal') as HTMLElement
  assert.equal(modal.hidden, false)
  const applyBtn = modal.querySelector('.template-item button') as HTMLButtonElement
  const before = harness.requests.filter((row) => row.path === '/canvas-api/shots').length
  mouse(harness.window, applyBtn, 'click', { button: 0 })
  await harness.waitFor(
    () => harness.requests.filter((row) => row.path === '/canvas-api/shots').length >= before + 4,
  )
  assert.equal(modal.hidden, true)
  assert.equal(document.querySelectorAll('.node').length, 7)
})

test('修图菜单区分本地免费工具与待接入项，分镜抽屉显示缺素材自检', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const node = document.querySelector('.node[data-id="shot-1"]') as HTMLElement
  mouse(harness.window, node, 'mousedown', { button: 0 })
  const retouchBtn = node.querySelector('button[aria-label="AI 修图"]') as HTMLButtonElement
  mouse(harness.window, retouchBtn, 'click', { button: 0 })
  const menuText = document.getElementById('menu')?.textContent || ''
  assert.match(menuText, /本地修图/)
  assert.match(menuText, /2×2 宫格切分/)
  assert.match(menuText, /消除笔/)

  mouse(harness.window, document.getElementById('toggleDrawer') as HTMLElement, 'click', { button: 0 })
  const summary = document.getElementById('storyboardSummary') as HTMLElement
  assert.equal(summary.hidden, false)
  assert.match(summary.textContent || '', /镜头 3 个/)
  assert.match(summary.textContent || '', /缺素材 1 个/)
})

test('异步导出成片显示常驻进度条并支持取消导出', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const viewport = document.getElementById('viewport') as HTMLElement
  mouse(harness.window, viewport, 'contextmenu', { button: 2, clientX: 20, clientY: 20 })
  mouse(harness.window, buttonByText(document.getElementById('menu') as HTMLElement, '导出成片（mp4）'), 'click', { button: 0 })
  assert.equal((document.getElementById('renderModal') as HTMLElement).hidden, false)
  mouse(harness.window, document.getElementById('renderStart') as HTMLElement, 'click', { button: 0 })

  const progress = document.getElementById('renderProgress') as HTMLElement
  await harness.waitFor(
    () => !progress.hidden && /1\/3/.test(document.getElementById('renderProgressText')?.textContent || ''),
  )

  mouse(harness.window, document.getElementById('renderCancelBtn') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => harness.requests.some((req) => req.path === '/canvas-api/render/cancel'))
  assert.equal(JSON.parse(harness.requests.find((req) => req.path === '/canvas-api/render/cancel')?.body || '{}').taskId, 'rt-1')
})

test('连线对齐端口圆心并带箭头，顶栏可直达导出成片，小地图实时绘制节点', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document
  const edge = document.querySelector('#links path.edge') as SVGPathElement
  assert.ok(edge, '应渲染参考连线')
  assert.match(edge.getAttribute('marker-end') || '', /url\(#arrowHead/)
  assert.match(edge.getAttribute('d') || '', /^M 380 172 C /, '连线起点应精确落在 source.x+280, source.y+72')
  assert.match(edge.getAttribute('d') || '', / 400 172$/, '连线终点应精确落在 target.x, target.y+72')

  const minimapRects = document.querySelectorAll('#minimap rect')
  assert.equal(minimapRects.length, 4, '小地图应渲染 3 个节点块 + 1 个视口框')

  mouse(harness.window, document.getElementById('exportFilmBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('renderModal') as HTMLElement).hidden, false)
})

test('Prompt Pills 追加快捷风格词、多选浮条串联连线、属性检查器与连贯预演可用', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  // Prompt Pill 追加并保存
  const node1 = document.querySelector('.node[data-id="shot-1"]') as HTMLElement
  mouse(harness.window, node1, 'mousedown', { button: 0 })
  const pill = buttonByText(node1, '+ 电影感')
  mouse(harness.window, pill, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path.includes('/canvas-api/shots/update') && req.body.includes('电影感')),
  )

  // 属性检查器 Tab
  const inspectBtn = node1.querySelector('.cap-inspect') as HTMLButtonElement
  mouse(harness.window, inspectBtn, 'click', { button: 0 })
  assert.equal((document.getElementById('drawer') as HTMLElement).hidden, false)
  assert.equal((document.getElementById('inspectorPane') as HTMLElement).hidden, false)
  assert.match(document.getElementById('inspectorBody')?.textContent || '', /画面提示词/)

  // 多选浮条与一键串联连线
  key(harness.window, document.body, 'a')
  mouse(harness.window, node1, 'mousedown', { button: 0 })
  const node3 = document.querySelector('.node[data-id="shot-3"]') as HTMLElement
  mouse(harness.window, node3, 'mousedown', { button: 0, shiftKey: true })
  assert.equal((document.getElementById('multiBar') as HTMLElement).hidden, false)
  mouse(harness.window, document.getElementById('multiChain') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path.includes('/canvas-api/shots/update') && req.body.includes('"refShotId":"shot-1"')),
  )

  // 缩放预设菜单与连贯预演播放器
  mouse(harness.window, document.getElementById('zoomLabel') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('zoomMenu') as HTMLElement).hidden, false)
  mouse(harness.window, document.getElementById('animaticBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('animaticModal') as HTMLElement).hidden, false)
  assert.match(document.getElementById('animaticCounter')?.textContent || '', /^1 \/ 3$/)
  mouse(harness.window, document.getElementById('animaticClose') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('animaticModal') as HTMLElement).hidden, true)
})

test('多轨时间线、导演台、导出前自检、分镜搜索与本地修图全项菜单可用', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  // 时间线弹窗与调整时长
  mouse(harness.window, document.getElementById('timelineBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('timelineModal') as HTMLElement).hidden, false)
  assert.match(document.getElementById('timelineSummary')?.textContent || '', /画面 3 镜/)
  const plusSec = buttonByText(document.getElementById('timelineTracks') as HTMLElement, '+1s')
  mouse(harness.window, plusSec, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path.includes('/canvas-api/shots/update') && req.body.includes('"duration":4')),
  )
  mouse(harness.window, document.getElementById('timelineClose') as HTMLElement, 'click', { button: 0 })

  // 导演台可视化编排并创建视频节点
  mouse(harness.window, document.getElementById('directorBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('directorModal') as HTMLElement).hidden, false)
  mouse(harness.window, buttonByText(document.getElementById('directorGrid') as HTMLElement, '特写'), 'click', { button: 0 })
  assert.match((document.getElementById('directorPreview') as HTMLTextAreaElement).value, /特写/)
  mouse(harness.window, document.getElementById('directorCreateVideo') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path === '/canvas-api/shots' && req.body.includes('"type":"video"')),
  )

  // 导出前自检摘要
  mouse(harness.window, document.getElementById('exportFilmBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('renderPreflight') as HTMLElement).hidden, false)
  assert.match(document.getElementById('renderPreflight')?.textContent || '', /导出自检：有效画面 2 镜/)
  mouse(harness.window, document.getElementById('renderClose') as HTMLElement, 'click', { button: 0 })

  // 分镜抽屉搜索过滤
  mouse(harness.window, document.getElementById('toggleDrawer') as HTMLElement, 'click', { button: 0 })
  const searchInput = document.getElementById('storyboardSearch') as HTMLInputElement
  searchInput.value = '便利店'
  searchInput.dispatchEvent(new harness.window.Event('input', { bubbles: true }))
  assert.equal(document.querySelectorAll('.strip-card').length, 1)

  // 本地修图菜单含新增的智能多尺寸与封面文字标注
  const node1 = document.querySelector('.node[data-id="shot-1"]') as HTMLElement
  mouse(harness.window, node1, 'mousedown', { button: 0 })
  mouse(harness.window, node1.querySelector('button[aria-label="AI 修图"]') as HTMLButtonElement, 'click', { button: 0 })
  const retouchMenu = document.getElementById('menu')?.textContent || ''
  assert.match(retouchMenu, /智能多尺寸（4 比例）/)
  assert.match(retouchMenu, /封面文字标注/)

  // 导出项目备份 JSON 触发下载 Blob
  mouse(harness.window, document.getElementById('projectMenuBtn') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.getElementById('exportProjectJson') as HTMLElement, 'click', { button: 0 })
  assert.ok(harness.blobs.length >= 1, '导出项目 JSON 应生成下载 Blob')
})

test('全局风格锁批量追加、导出 SRT 字幕、任务一键重试失败与 AI 分镜可编辑草稿', async (t) => {
  const harness = boot(t, [
    { ...SHOTS[0], id: 'shot-fail', seq: 4, prompt: '失误镜头', text: '这是测试旁白', status: 'failed', error: '超时' },
  ])
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 4)
  const document = harness.dom.window.document

  // 全局风格锁保存并批量追加
  mouse(harness.window, document.getElementById('projectMenuBtn') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.getElementById('styleLockBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('styleLockModal') as HTMLElement).hidden, false)
  mouse(harness.window, buttonByText(document.getElementById('stylePresetChips') as HTMLElement, '电影感写实'), 'click', { button: 0 })
  mouse(harness.window, document.getElementById('styleApplyAllBtn') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path.includes('/canvas-api/shots/update') && req.body.includes('电影感胶片质感')),
  )

  // 导出 SRT 字幕
  const blobsBefore = harness.blobs.length
  mouse(harness.window, document.getElementById('projectMenuBtn') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.getElementById('exportSrtBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal(harness.blobs.length, blobsBefore + 1, '应导出 .srt 字幕文件 Blob')

  // 任务面板一键重试全部失败节点
  mouse(harness.window, document.getElementById('toggleDrawer') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.querySelectorAll('#drawerTabs button')[1] as HTMLElement, 'click', { button: 0 })
  const retryAll = document.getElementById('taskRetryAll') as HTMLButtonElement
  assert.equal(retryAll.hidden, false)
  mouse(harness.window, retryAll, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path === '/canvas-api/shots/generate' && req.body.includes('shot-fail')),
  )

  // AI 分镜草稿支持手动新增一镜与切换图/视类型
  mouse(harness.window, document.getElementById('aiPlan') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.getElementById('planAddRow') as HTMLElement, 'click', { button: 0 })
  const typeBtn = document.querySelector('.plan-type-btn') as HTMLButtonElement
  assert.equal(typeBtn.textContent, '图片')
  mouse(harness.window, typeBtn, 'click', { button: 0 })
  assert.equal((document.querySelector('.plan-type-btn') as HTMLButtonElement).textContent, '视频')
})

test('视频节点抽尾帧接力与导出弹窗默认开启运镜/响度均衡/人声闪避', async (t) => {
  const harness = boot(t)
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 3)
  const document = harness.dom.window.document

  const videoNode = document.querySelector('.node[data-id="shot-3"]') as HTMLElement
  mouse(harness.window, videoNode, 'mousedown', { button: 0 })
  const chainBtn = videoNode.querySelector('button[aria-label="抽尾帧接力"]') as HTMLButtonElement
  assert.ok(chainBtn, '有素材的视频节点应显示抽尾帧接力按钮')
  mouse(harness.window, chainBtn, 'click', { button: 0 })
  await harness.waitFor(() => harness.requests.some((req) => req.path === '/canvas-api/shots/chain-last-frame'))

  mouse(harness.window, document.getElementById('exportFilmBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('renderKenBurns') as HTMLInputElement).checked, true)
  assert.equal((document.getElementById('renderLoudnorm') as HTMLInputElement).checked, true)
  assert.equal((document.getElementById('renderDuckBgm') as HTMLInputElement).checked, true)
})

test('角色参考包管理、ASS 字幕预设透传与省 Token 统计入口', async (t) => {
  const harness = boot(t, [
    {
      ...SHOTS[0],
      id: 'shot-subject',
      seq: 4,
      type: 'subject',
      text: '小满',
      prompt: '红色风衣，利落短发',
      assetIds: [],
      refAssetIds: ['ref-a1'],
    },
    {
      ...SHOTS[1],
      id: 'shot-child',
      seq: 5,
      prompt: '霓虹雨夜回头',
      refShotId: 'shot-subject',
      refAssetIds: [],
    },
  ])
  await harness.waitFor(() => harness.dom.window.document.querySelectorAll('.node').length === 5)
  const document = harness.dom.window.document

  // 角色参考包 UI 显示已上传定妆图并支持一键同步到下游镜头
  const subjectNode = document.querySelector('.node[data-id="shot-subject"]') as HTMLElement
  mouse(harness.window, subjectNode, 'mousedown', { button: 0 })
  assert.match(subjectNode.textContent || '', /角色参考包（1\/3 张定妆图）/)
  const applyDownstreamBtn = buttonByText(subjectNode, '应用到下游镜头')
  mouse(harness.window, applyDownstreamBtn, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some(
      (req) =>
        req.path === '/canvas-api/shots/update' &&
        req.body.includes('shot-child') &&
        req.body.includes('红色风衣') &&
        req.body.includes('ref-a1'),
    ),
  )

  // 查看省 Token 战绩按钮发起 GET /canvas-api/token-stats
  mouse(harness.window, document.getElementById('moreMenuBtn') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.getElementById('tokenStatsBtn') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() => harness.requests.some((req) => req.path === '/canvas-api/token-stats'))

  // 导出弹窗含 ASS 字幕预设并在启动导出时透传 subtitleStyle
  mouse(harness.window, document.getElementById('exportFilmBtn') as HTMLElement, 'click', { button: 0 })
  const styleSelect = document.getElementById('renderSubtitleStyle') as HTMLSelectElement
  assert.equal(styleSelect.value, 'clean')
  styleSelect.value = 'vertical'
  mouse(harness.window, document.getElementById('renderSubtitles') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.getElementById('renderStart') as HTMLElement, 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path === '/canvas-api/render' && req.body.includes('"subtitleStyle":"vertical"')),
  )

  // 存入跨项目角色库与打开角色库弹窗
  mouse(harness.window, buttonByText(subjectNode, '存入角色库'), 'click', { button: 0 })
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path === '/canvas-api/subjects' && req.method === 'POST' && req.body.includes('小满')),
  )
  mouse(harness.window, document.getElementById('projectMenuBtn') as HTMLElement, 'click', { button: 0 })
  mouse(harness.window, document.getElementById('subjectLibraryBtn') as HTMLElement, 'click', { button: 0 })
  assert.equal((document.getElementById('subjectLibraryModal') as HTMLElement).hidden, false)
  await harness.waitFor(() =>
    harness.requests.some((req) => req.path === '/canvas-api/subjects' && req.method === 'GET'),
  )
})
