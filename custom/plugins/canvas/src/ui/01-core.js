/** 右侧分镜抽屉宽度，与样式表里的 .drawer 保持一致。 */
var DRAWER_WIDTH = 320
/** 节点左右端口圆心纵坐标，与 CSS `.dot { top: 66px; height: 12px }` 严格对齐。 */
var PORT_Y = 72
var state = {
  projects: [],
  project: null,
  shots: [],
  capability: null,
  selected: [],
  anchor: '',
  zoom: 1,
  panX: 80,
  panY: 60,
  pollTimer: 0,
  eventSource: null,
  pipelineActive: false,
  history: { past: [], future: [], busy: false },
  pollFails: 0,
  dragging: false,
  spacePan: false,
  toastTimer: 0,
  fitted: {},
  linking: null,
  mediaIndex: {},
  nodeSizes: {},
  composer: { type: 'image', ratio: 'auto', count: 1, mentions: [] },
  pickerKind: 'image',
  drawerPane: 'storyboard',
  dragShotId: '',
  rendering: false,
  renderTaskId: '',
  retouch: null,
  hoveredEdgeTargetId: '',
  clipboard: [],
  storyboardQuery: '',
  animatic: { items: [], index: 0, playing: false, muted: false, timer: 0 },
  plan: { count: 5, shots: [], loading: false }
}

function q(id) { return document.getElementById(id) }
function el(tag, cls, text) {
  var node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined && text !== null) node.textContent = text
  return node
}

async function api(path, options) {
  var response = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {}))
  var payload = null
  try { payload = await response.json() } catch (error) { payload = null }
  if (!response.ok) throw new Error((payload && payload.error) || ('请求失败（' + response.status + '）'))
  return payload
}

function toast(message, isError) {
  var box = q('toast')
  box.textContent = message
  box.className = 'toast' + (isError ? ' error' : '')
  box.hidden = false
  window.clearTimeout(state.toastTimer)
  state.toastTimer = window.setTimeout(function () { box.hidden = true }, 4200)
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light')
}

function initTheme() {
  var params = new URLSearchParams(location.search)
  var fromUrl = params.get('theme')
  if (fromUrl === 'dark' || fromUrl === 'light') return applyTheme(fromUrl)
  var media = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)')
  applyTheme(media && media.matches ? 'dark' : 'light')
}

window.addEventListener('message', function (event) {
  if (event.origin !== location.origin) return
  var type = event.data && event.data.type
  if ((type === 'dsh-canvas-theme' || type === 'dsh-kb-theme') && event.data.theme) applyTheme(event.data.theme)
})

/* ---------- 视图变换 ---------- */

function applyTransform() {
  q('world').style.transform = 'translate(' + state.panX + 'px,' + state.panY + 'px) scale(' + state.zoom + ')'
  q('zoomLabel').textContent = Math.round(state.zoom * 100) + '%'
  if (typeof renderMinimap === 'function') renderMinimap()
}

function toWorld(clientX, clientY) {
  var rect = q('viewport').getBoundingClientRect()
  return {
    x: (clientX - rect.left - state.panX) / state.zoom,
    y: (clientY - rect.top - state.panY) / state.zoom,
  }
}

function zoomAt(clientX, clientY, factor) {
  var rect = q('viewport').getBoundingClientRect()
  var mx = clientX - rect.left
  var my = clientY - rect.top
  var world = toWorld(clientX, clientY)
  state.zoom = Math.min(Math.max(state.zoom * factor, 0.2), 2)
  state.panX = mx - world.x * state.zoom
  state.panY = my - world.y * state.zoom
  applyTransform()
}

var IMAGE_PROMPT_PILLS = ['电影感', '柔光', '浅景深', '广角构图', '特写镜头', '自然光']
var VIDEO_PROMPT_PILLS = ['缓慢推近', '环绕运镜', '固定机位', '跟随拍摄', '平滑摇镜', '慢动作']

/** 将快捷风格/运镜词无重复追加到提示词末尾。 */
function appendPromptPill(shot, pill, targetTextarea) {
  var current = String(shot.prompt || '').trim()
  if (current.indexOf(pill) >= 0) return
  var next = current ? current + '，' + pill : pill
  if (targetTextarea) targetTextarea.value = next
  shot.prompt = next
  patchShot(shot.id, { prompt: next }).then(function () {
    if (typeof renderInspector === 'function' && state.drawerPane === 'inspector') renderInspector()
  })
}

/** 缩放到当前选中节点（Shift+2）。 */
function zoomToSelection() {
  var picked = state.shots.filter(function (shot) { return isSelected(shot.id) })
  if (!picked.length) return fitView()
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  picked.forEach(function (shot) {
    minX = Math.min(minX, shot.x)
    minY = Math.min(minY, shot.y)
    maxX = Math.max(maxX, shot.x + NODE_WIDTH)
    maxY = Math.max(maxY, shot.y + nodeHeight(shot))
  })
  var rect = q('viewport').getBoundingClientRect()
  var scale = Math.min(rect.width / (maxX - minX + 160), rect.height / (maxY - minY + 180), 1.5)
  state.zoom = Math.max(scale, 0.25)
  state.panX = (rect.width - (maxX - minX) * state.zoom) / 2 - minX * state.zoom
  state.panY = (rect.height - (maxY - minY) * state.zoom) / 2 - minY * state.zoom
  applyTransform()
}

function fitView() {
  if (!state.shots.length) {
    state.zoom = 1
    state.panX = 80
    state.panY = 60
    return applyTransform()
  }
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  state.shots.forEach(function (shot) {
    minX = Math.min(minX, shot.x)
    minY = Math.min(minY, shot.y)
    maxX = Math.max(maxX, shot.x + NODE_WIDTH)
    maxY = Math.max(maxY, shot.y + nodeHeight(shot))
  })
  var rect = q('viewport').getBoundingClientRect()
  var scale = Math.min(rect.width / (maxX - minX + 160), rect.height / (maxY - minY + 200), 1)
  state.zoom = Math.max(scale, 0.2)
  state.panX = (rect.width - (maxX - minX) * state.zoom) / 2 - minX * state.zoom
  state.panY = (rect.height - (maxY - minY) * state.zoom) / 2 - minY * state.zoom
  applyTransform()
}
/* ---------- 节点类型与状态 ---------- */

var TYPE_INFO = {
  image: { label: '图片', short: '图' },
  video: { label: '视频', short: '视' },
  audio: { label: '音频', short: '音' },
  text: { label: '文本', short: '文' },
  note: { label: '便签', short: '签' },
  table: { label: '表格', short: '表' },
  subject: { label: '主体', short: '主' }
}

var STATUS_TEXT = { draft: '未生成', generating: '生成中', ready: '已就绪', failed: '失败' }
var STATUS_CLASS = { draft: 'idle', generating: 'generating', ready: 'ready', failed: 'failed' }

/* 新建节点菜单：generative/content 可创建，模板/导演台/时间线已真落地，pending 仅保留需重型引擎的能力。 */
var NEW_MENU = [
  { title: '生成', items: ['image', 'video', 'audio'] },
  { title: '内容', items: ['text', 'note', 'table', 'subject'] },
  { title: '工具', action: 'templates', label: '工作流模板（一键铺图）' },
  { title: '编排', action: 'director', label: '导演台（景别/运镜/光影）' },
  { title: '编排', action: 'timeline', label: '多轨时间线编排' },
  {
    title: '待接入',
    pending: [
      ['3D 模型', '3D 场景查看与摆放需 WebGL 引擎支持'],
      ['图层编辑', 'PSD 多图层级编辑尚未接入']
    ]
  }
]

function shotById(id) {
  for (var index = 0; index < state.shots.length; index += 1) {
    if (state.shots[index].id === id) return state.shots[index]
  }
  return null
}

/** 补齐旧数据缺失的字段，避免历史项目打开后渲染出错。 */
function normalizeShot(shot) {
  if (!shot) return shot
  if (!TYPE_INFO[shot.type]) shot.type = 'image'
  if (!shot.params || typeof shot.params !== 'object') shot.params = {}
  if (typeof shot.params.videoModelId !== 'string') shot.params.videoModelId = ''
  if (!Array.isArray(shot.assetIds)) shot.assetIds = []
  if (!Array.isArray(shot.refAssetIds)) shot.refAssetIds = []
  return shot
}

function isSelected(id) { return state.selected.indexOf(id) >= 0 }

function typeOf(shot) {
  return shot && TYPE_INFO[shot.type] ? shot.type : 'image'
}

/** 会排队到创作中心生成的节点类型：图片与视频。 */
function isGenerative(shot) {
  var type = typeOf(shot)
  return type === 'image' || type === 'video'
}

function nodeName(shot) {
  return TYPE_INFO[typeOf(shot)].label + shot.seq
}

function paramsOf(shot) {
  return (shot && shot.params) || {}
}

/** 节点实际占位高度：优先用渲染后量到的值，量不到时退回估算常量。 */
function nodeHeight(shot) {
  var measured = state.nodeSizes[shot.id]
  return measured > 0 ? measured : NODE_HEIGHT
}

/** 渲染后重新测量各节点高度，供框选、自动整理与适应视图使用。 */
function measureNodes() {
  var sizes = {}
  Array.prototype.forEach.call(document.querySelectorAll('.node'), function (node) {
    var height = node.offsetHeight
    if (height > 0) sizes[node.dataset.id] = height
  })
  state.nodeSizes = sizes
}

function capabilityProfiles() {
  return (state.capability && state.capability.profiles) || []
}

/** 节点使用的图片模型：节点上选过就用它，否则用第一套配置。 */
function profileOf(shot) {
  var profiles = capabilityProfiles()
  var wanted = shot ? paramsOf(shot).modelId : ''
  for (var index = 0; index < profiles.length; index += 1) {
    if (profiles[index].id === wanted) return profiles[index]
  }
  return profiles.length ? profiles[0] : null
}

function capabilitySizes(shot) {
  var profile = profileOf(shot)
  if (profile) return profile.sizes || []
  return (state.capability && state.capability.sizes) || []
}

function capabilityRatios(shot) {
  var seen = {}
  var values = [{ value: 'auto', label: '自适应' }]
  capabilitySizes(shot).forEach(function (size) {
    if (!size.ratio || seen[size.ratio]) return
    seen[size.ratio] = true
    values.push({ value: size.ratio, label: size.ratio })
  })
  return values
}

function capabilityMaxCount(shot) {
  var profile = profileOf(shot)
  var max = profile ? profile.maxCount : state.capability && state.capability.maxCount
  return Math.min(Math.max(Number(max || 1), 1), 4)
}

/** 视频能力，来自系统设置里的「视频生成」模型配置。 */
function videoCapability() {
  var video = state.capability && state.capability.video
  return video || { configured: false, profiles: [], durations: [], resolutions: [] }
}

function videoProfiles() {
  return videoCapability().profiles || []
}

/** 节点使用的视频模型：节点上选过就用它，否则用第一套配置。 */
function videoProfileOf(shot) {
  var profiles = videoProfiles()
  var wanted = shot ? paramsOf(shot).videoModelId : ''
  for (var index = 0; index < profiles.length; index += 1) {
    if (profiles[index].id === wanted) return profiles[index]
  }
  return profiles.length ? profiles[0] : null
}

/** 当前视频模型支持的时长档位。 */
function videoDurations(shot) {
  var profile = videoProfileOf(shot)
  return profile && profile.durations && profile.durations.length ? profile.durations : [6, 10]
}

/** 当前视频模型支持的清晰度档位。 */
function videoResolutions(shot) {
  var profile = videoProfileOf(shot)
  return profile && profile.resolutions && profile.resolutions.length ? profile.resolutions : ['768P', '1080P']
}

/** 当前节点选中的语音合成模型配置，缺省取第一套配置。 */
function speechProfileOf(shot) {
  var speech = state.capability && state.capability.speech
  var profiles = speech && speech.profiles ? speech.profiles : []
  var wanted = shot ? paramsOf(shot).speechModelId : ''
  for (var index = 0; index < profiles.length; index += 1) {
    if (profiles[index].id === wanted) return profiles[index]
  }
  return profiles.length ? profiles[0] : null
}

/** 按当前语音合成模型协议返回可选音色列表。 */
function speechVoiceOptions(shot) {
  var profile = speechProfileOf(shot)
  var label = profile ? String(profile.providerLabel || '') + ' ' + String(profile.model || '') : ''
  var isMiniMax = !profile || /minimax/i.test(label)
  return isMiniMax
    ? [
        ['', '默认音色'],
        ['male-qn-qingse', '青涩男声 (MiniMax)'],
        ['female-shaonv', '少女音色 (MiniMax)'],
        ['female-yujie', '御姐音色 (MiniMax)'],
        ['presenter_male', '男播音 (MiniMax)'],
        ['presenter_female', '女播音 (MiniMax)']
      ]
    : [
        ['', '默认音色'],
        ['alloy', 'Alloy (OpenAI)'],
        ['nova', 'Nova (OpenAI)'],
        ['echo', 'Echo (OpenAI)']
      ]
}

function sizesLabel(shot) {
  var sizes = capabilitySizes(shot)
  return sizes.length ? '该模型提供 ' + sizes.length + ' 档尺寸' : '未配置模型尺寸'
}

function mediaAsset(shot) {
  var index = state.mediaIndex[shot.id] || 0
  if (index >= shot.assetIds.length) index = Math.max(shot.assetIds.length - 1, 0)
  return shot.assetIds[index] || ''
}

function assetUrl(assetId) {
  return '/studio-api/asset?id=' + encodeURIComponent(assetId)
}

/** 画布与分镜条展示用轻量缩略图地址（原图预览/下载/修图仍用 assetUrl）。 */
function thumbUrl(assetId) {
  return '/studio-api/asset?id=' + encodeURIComponent(assetId) + '&thumb=1'
}

async function patchShot(id, patch) {
  try {
    var payload = await api('/canvas-api/shots/update', {
      method: 'POST',
      body: JSON.stringify(Object.assign({ id: id }, patch)),
    })
    var shot = shotById(id)
    if (shot) Object.assign(shot, payload.shot)
    return payload.shot
  } catch (error) {
    toast(error.message, true)
    return null
  }
}

async function patchParams(shot, patch) {
  var result = await patchShot(shot.id, { params: patch })
  if (result) refreshNodeParams(shot)
  return result
}

/**
 * 原地刷新一个节点的参数控件，不重建 DOM。
 *
 * 重建会让正在输入的提示词框失焦，所以改参数只同步高亮、下拉值与尺寸提示。
 * @param shot - 参数已更新的节点。
 */
function refreshNodeParams(shot) {
  var node = document.querySelector('.node[data-id="' + shot.id + '"]')
  if (!node) return
  var params = paramsOf(shot)
  var fallback = { ratio: 'auto', resolution: '1080P' }
  Array.prototype.forEach.call(node.querySelectorAll('[data-field]'), function (control) {
    var field = control.dataset.field
    if (control.classList.contains('chips')) {
      var value = params[field] || fallback[field] || ''
      Array.prototype.forEach.call(control.querySelectorAll('.chip'), function (chip) {
        chip.classList.toggle('on', chip.dataset.value === value)
      })
      return
    }
    if (control.tagName === 'SELECT') {
      if (params[field] !== undefined) control.value = String(params[field])
      return
    }
    if (control.type === 'checkbox') control.checked = params[field] === true
  })
  // 时长存在镜头上而不是参数里，单独同步高亮。
  var durationRow = node.querySelector('.chips[data-role="duration"]')
  if (durationRow) {
    Array.prototype.forEach.call(durationRow.querySelectorAll('.chip'), function (chip) {
      chip.classList.toggle('on', Number(chip.dataset.value) === Number(shot.duration))
    })
  }
  var hint = node.querySelector('[data-role="sizes"]')
  if (hint) hint.textContent = sizesLabel(shot)
  var videoHintBox = node.querySelector('.node-hint')
  if (videoHintBox && typeOf(shot) === 'video') videoHintBox.textContent = videoHint(shot)
}

/**
 * 换模型后尺寸表与数量上限都会变化：重建比例 chips、数量选项与尺寸提示。
 * @param shot - 换了生成模型的节点。
 */
function refreshModelOptions(shot) {
  var node = document.querySelector('.node[data-id="' + shot.id + '"]')
  if (!node) return
  var chips = node.querySelector('.chips[data-field="ratio"]')
  if (chips) {
    fillChips(chips, capabilityRatios(shot), paramsOf(shot).ratio || 'auto', function (value) {
      patchParams(shot, { ratio: value })
    })
  }
  var count = node.querySelector('select[data-field="count"]')
  if (count) fillCountOptions(count, shot)
}

/**
 * 换视频模型后时长与清晰度档位都可能不同：重建两组 chips。
 * @param shot - 换了视频模型的节点。
 */
function refreshVideoOptions(shot) {
  var node = document.querySelector('.node[data-id="' + shot.id + '"]')
  if (!node) return
  var duration = node.querySelector('.chips[data-role="duration"]')
  if (duration) {
    fillChips(duration, durationValues(shot), String(shot.duration), function (value) {
      patchShot(shot.id, { duration: Number(value) }).then(function () { refreshNodeParams(shot) })
    })
  }
  var resolution = node.querySelector('.chips[data-field="resolution"]')
  if (resolution) {
    fillChips(resolution, resolutionValues(shot), paramsOf(shot).resolution || '', function (value) {
      patchParams(shot, { resolution: value })
    })
  }
}
