/* ---------- 画布渲染 ---------- */

function renderProjectSelect() {
  var select = q('projectSelect')
  select.textContent = ''
  if (!state.projects.length) {
    var empty = el('option', '', '暂无项目')
    empty.value = ''
    select.appendChild(empty)
    select.disabled = true
    return
  }
  select.disabled = false
  state.projects.forEach(function (project) {
    var option = el('option', '', project.title + '（' + project.stats.ready + '/' + project.stats.total + '）')
    option.value = project.id
    select.appendChild(option)
  })
  if (state.project) select.value = state.project.id
}

function renderCapability() {
  var capability = state.capability
  var line = q('capabilityLine')
  if (!capability || !capability.configured) {
    line.textContent = '未配置图片模型 · 请先在「系统设置 → 模型」中添加'
    return
  }
  var video = videoCapability()
  line.textContent =
    '图片 ' +
    capability.model +
    (capability.supportsReference ? ' · 支持参考图' : '') +
    ' ｜ 视频 ' +
    (video.configured ? video.model : '未配置')
}

function renderNodes() {
  var host = q('nodes')
  host.textContent = ''
  state.shots.forEach(function (shot) { host.appendChild(buildNode(shot)) })
  measureNodes()
  renderLinks()
  renderSelection()
  renderDrawer()
}

/** 界面用到的线性图标：统一 24 格视图，颜色跟随文字。 */
var ICONS = {
  image: ['M3 5h18v14H3z', 'M3.5 16.5 8.5 11.5l4 4 3-3 5 5'],
  video: ['M3 6h13v12H3z', 'M16 10.5 21 7.5v9l-5-3'],
  audio: ['M4 10v4h3l4 4V6L7 10H4z'],
  text: ['M5 6h14', 'M5 12h14', 'M5 18h9'],
  note: ['M6 3h9l4 4v14H6z'],
  table: ['M3 5h18v14H3z', 'M3 10h18', 'M9 10v9', 'M15 10v9'],
  subject: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4 21c0-4 3.6-6 8-6s8 2 8 6'],
  eye: ['M2 12s3.7-6.5 10-6.5S22 12 22 12s-3.7 6.5-10 6.5S2 12 2 12Z', 'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z'],
  download: ['M12 3v11', 'M8 10.2 12 14.2l4-4', 'M4 20h16'],
  layers: ['M12 3.2 3 8l9 4.8L21 8l-9-4.8Z', 'M3 12.4 12 17.2l9-4.8'],
  wand: ['M15 3.4l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1 1-2.6Z', 'M3.4 20.6 12 12'],
  spark: ['M12 3.2l1.9 5.1 5.1 1.9-5.1 1.9L12 17.2l-1.9-5.1L5 10.2l5.1-1.9L12 3.2Z'],
  copy: ['M9 9h11v11H9z', 'M4 15H3V4h11v1'],
  trash: ['M4 7h16', 'M10 7V4h4v3', 'M6.6 7 7.5 20h9l.9-13']
}

/** 生成一个图标节点；名字不存在时给空图标，不抛错打断渲染。 */
function svgIcon(name) {
  var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.7')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  ;(ICONS[name] || []).forEach(function (d) {
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', d)
    svg.appendChild(path)
  })
  return svg
}

/** 媒体占位：图标加一句说明，避免出现一张空白方块。 */
function mediaPlaceholder(media, iconName, text) {
  var box = el('div', 'media-empty')
  box.appendChild(svgIcon(iconName))
  box.appendChild(el('span', '', text))
  media.appendChild(box)
}

function buildNode(shot) {
  var type = typeOf(shot)
  var node = el('div', 'node type-' + type + (isSelected(shot.id) ? ' selected' : ' collapsed'))
  node.dataset.id = shot.id
  node.dataset.type = type
  node.dataset.status = shot.status
  var ratioVal = paramsOf(shot).ratio || ''
  if (ratioVal && ratioVal !== 'auto') node.dataset.ratio = ratioVal
  node.style.left = shot.x + 'px'
  node.style.top = shot.y + 'px'

  var inDot = el('div', 'dot in')
  inDot.title = '参考入口'
  node.appendChild(inDot)

  var outDot = el('div', 'dot out')
  outDot.title = '拖到另一节点，把它设为参考'
  outDot.addEventListener('mousedown', function (event) {
    event.stopPropagation()
    event.preventDefault()
    state.linking = { from: shot.id }
  })
  node.appendChild(outDot)

  node.appendChild(buildPlus(shot, 'left'))
  node.appendChild(buildPlus(shot, 'right'))

  var cap = el('div', 'node-cap')
  cap.appendChild(el('span', 'type-chip ' + type, TYPE_INFO[type].short))
  cap.appendChild(el('strong', '', nodeName(shot)))
  cap.appendChild(el('span', 'badge ' + STATUS_CLASS[shot.status], STATUS_TEXT[shot.status] || shot.status))
  var inspectBtn = el('button', 'cap-inspect', '⚙')
  inspectBtn.type = 'button'
  inspectBtn.title = '在右侧宽屏属性检查器中编辑'
  inspectBtn.addEventListener('mousedown', function (event) { event.stopPropagation() })
  inspectBtn.addEventListener('click', function (event) {
    event.stopPropagation()
    selectOnly(shot.id)
    setDrawer(true)
    setDrawerPane('inspector')
  })
  cap.appendChild(inspectBtn)
  node.appendChild(cap)

  var card = el('div', 'node-card')
  var mediaEl = buildMedia(shot, type)
  card.appendChild(mediaEl)
  card.appendChild(buildBody(shot, type))
  node.appendChild(card)
  node.appendChild(buildTools(shot, type))

  node.addEventListener('mousedown', function (event) {
    if (event.button !== 0) return
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      toggleSelection(shot.id)
      return
    }
    if (!isSelected(shot.id)) selectOnly(shot.id)
  })
  node.addEventListener('contextmenu', function (event) {
    event.preventDefault()
    var rect = q('viewport').getBoundingClientRect()
    if (!isSelected(shot.id)) selectOnly(shot.id)
    openMenu(event.clientX - rect.left, event.clientY - rect.top, shot)
  })
  cap.addEventListener('mousedown', function (event) { startDrag(event, shot) })
  // 画面主体区域也支持直接拖拽移动节点，避免用户必须瞄准顶部细标题栏。
  mediaEl.addEventListener('mousedown', function (event) {
    if (event.button !== 0 || state.spacePan || event.shiftKey || event.metaKey || event.ctrlKey) return
    var tag = event.target && event.target.tagName
    if (tag === 'BUTTON' || tag === 'VIDEO' || tag === 'AUDIO' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
    if (!isSelected(shot.id)) selectOnly(shot.id)
    startDrag(event, shot)
  })
  return node
}

/** 节点两侧的接续按钮：点开后在对应方向新建节点并自动连线。 */
function buildPlus(shot, side) {
  var button = el('button', 'plus ' + side, '＋')
  button.type = 'button'
  button.title = side === 'left' ? '在左侧新建上游节点' : '在右侧新建下游节点'
  button.addEventListener('mousedown', function (event) { event.stopPropagation() })
  button.addEventListener('click', function (event) {
    event.stopPropagation()
    var rect = q('viewport').getBoundingClientRect()
    openNewMenu(event.clientX - rect.left, event.clientY - rect.top, shot, side)
  })
  return button
}

/* ---------- 节点媒体区 ---------- */

function buildMedia(shot, type) {
  var media = el('div', 'node-media')
  if (type === 'image') buildImageMedia(media, shot)
  else if (type === 'video') buildVideoMedia(media, shot)
  else if (type === 'audio') buildAudioMedia(media, shot)
  else if (type === 'table') buildTableMedia(media, shot)
  else if (type === 'subject') buildSubjectMedia(media, shot)
  else buildPlainMedia(media, shot)
  if (shot.status === 'generating') media.appendChild(buildProgress(shot))
  return media
}

/**
 * 选中节点后浮在画面上的操作条；未选中时由 CSS 隐藏，平时只看图。
 * @param shot - 所属节点。
 * @param type - 节点类型。
 */
function buildTools(shot, type) {
  var tools = el('div', 'node-tools')
  var assetId = mediaAsset(shot)
  var previewKind = type === 'video' ? 'video' : type === 'audio' ? 'audio' : 'image'
  if (assetId) {
    tools.appendChild(toolButton('预览', 'eye', function () { openPreview(assetId, nodeName(shot), previewKind) }))
    tools.appendChild(toolButton('下载', 'download', function () { downloadAsset(assetId, nodeName(shot)) }))
  }
  if (type === 'image') {
    tools.appendChild(toolButton('变体', 'layers', function () { variantShot(shot) }))
    tools.appendChild(toolButton('转视频', 'video', function () { videoFromShot(shot) }))
  }
  if (type === 'video' && assetId) {
    tools.appendChild(toolButton('抽尾帧接力', 'layers', function () { chainLastFrameShot(shot.id) }))
  }
  if (type === 'image' || type === 'video') {
    tools.appendChild(toolButton('AI 修图', 'wand', function (event) { openRetouchMenu(event, shot) }))
    tools.appendChild(toolButton('评审', 'spark', function () { openCritique(shot.id) }))
  }
  tools.appendChild(toolButton('复制', 'copy', function () { duplicateShot(shot.id) }))
  tools.appendChild(toolButton('删除', 'trash', function () { deleteShots([shot.id]) }, 'danger'))
  return tools
}

/**
 * 画面上的小图标按钮：只显示图标，名称放在 title 与 aria-label 上。
 * @param label - 按钮名称，用于悬停提示与可访问名称。
 * @param iconName - ICONS 里的图标名。
 * @param onClick - 点击回调。
 * @param extra - 额外样式类。
 */
function toolButton(label, iconName, onClick, extra) {
  var button = el('button', 'tool' + (extra ? ' ' + extra : ''))
  button.type = 'button'
  button.title = label
  button.setAttribute('aria-label', label)
  button.appendChild(svgIcon(iconName))
  button.addEventListener('mousedown', function (event) { event.stopPropagation() })
  button.addEventListener('click', function (event) {
    event.stopPropagation()
    onClick(event)
  })
  return button
}

function buildImageMedia(media, shot) {
  var assetId = mediaAsset(shot)
  if (!assetId) {
    mediaPlaceholder(
      media,
      'image',
      shot.status === 'generating' ? '正在生成画面…' : '还没有画面 · 选中后填提示词生成',
    )
    return
  }
  var image = el('img')
  image.src = thumbUrl(assetId)
  image.alt = nodeName(shot)
  image.loading = 'lazy'
  image.draggable = false
  image.addEventListener('dblclick', function (event) {
    event.stopPropagation()
    openPreview(assetId, nodeName(shot))
  })
  media.appendChild(image)
  if (shot.assetIds.length > 1) media.appendChild(buildMediaNav(shot, assetId))
}

function buildVideoMedia(media, shot) {
  var assetId = mediaAsset(shot)
  if (!assetId) {
    mediaPlaceholder(
      media,
      'video',
      shot.status === 'generating' ? '正在生成视频…' : '还没有视频 · 选中后填提示词生成',
    )
    return
  }
  var video = el('video')
  video.src = assetUrl(assetId)
  video.controls = true
  video.preload = 'metadata'
  video.addEventListener('dblclick', function (event) {
    event.stopPropagation()
    openPreview(assetId, nodeName(shot), 'video')
  })
  media.appendChild(video)
}

function buildAudioMedia(media, shot) {
  var assetId = mediaAsset(shot)
  if (!assetId) {
    mediaPlaceholder(media, 'audio', '还没有配音 · 在正文写台词后生成，或上传本地音频')
    return
  }
  var audio = el('audio')
  audio.src = assetUrl(assetId)
  audio.controls = true
  audio.preload = 'metadata'
  media.appendChild(audio)
}

function buildPlainMedia(media, shot) {
  media.classList.add('plain')
  var text = el('div', 'note-text', shot.text || '（空）双击下方输入框开始写')
  media.appendChild(text)
}

function buildTableMedia(media, shot) {
  media.classList.add('plain')
  var rows = parseTable(shot.text)
  if (!rows.length) {
    media.appendChild(el('div', 'note-text', '还没有表格内容，按「列1 | 列2」每行一条填写'))
    return
  }
  var table = el('table')
  rows.forEach(function (cells, rowIndex) {
    var tr = el('tr')
    cells.forEach(function (cell) {
      tr.appendChild(el(rowIndex === 0 ? 'th' : 'td', '', cell))
    })
    table.appendChild(tr)
  })
  media.appendChild(table)
}

function buildSubjectMedia(media, shot) {
  var card = el('div', 'subject-card')
  var avatar = el('div', 'subject-avatar')
  var assetId = (shot.refAssetIds && shot.refAssetIds[0]) || shot.assetIds[0] || ''
  if (assetId) {
    var image = el('img')
    image.src = thumbUrl(assetId)
    image.alt = shot.text || '主体'
    avatar.appendChild(image)
  } else {
    avatar.textContent = '无图'
  }
  card.appendChild(avatar)
  var info = el('div', 'subject-info')
  info.appendChild(el('strong', '', shot.text || '未命名主体'))
  info.appendChild(el('span', '', shot.prompt || '在下方填写主体外观设定'))
  card.appendChild(info)
  media.appendChild(card)
}

function buildMediaNav(shot, assetId) {
  var nav = el('div', 'media-nav')
  var current = shot.assetIds.indexOf(assetId) + 1
  var prev = el('button', '', '‹ ' + current + '/' + shot.assetIds.length)
  prev.type = 'button'
  prev.addEventListener('click', function (event) {
    event.stopPropagation()
    var index = state.mediaIndex[shot.id] || 0
    state.mediaIndex[shot.id] = (index + shot.assetIds.length - 1) % shot.assetIds.length
    renderNodes()
  })
  var next = el('button', '', '›')
  next.type = 'button'
  next.addEventListener('click', function (event) {
    event.stopPropagation()
    var index = state.mediaIndex[shot.id] || 0
    state.mediaIndex[shot.id] = (index + 1) % shot.assetIds.length
    renderNodes()
  })
  nav.appendChild(prev)
  nav.appendChild(next)
  return nav
}

function buildProgress(shot) {
  var overlay = el('div', 'node-progress')
  overlay.appendChild(el('div', '', '正在生成…'))
  var bar = el('div', 'bar')
  bar.appendChild(el('i'))
  overlay.appendChild(bar)
  var cancel = el('button', '', '取消')
  cancel.type = 'button'
  cancel.addEventListener('click', function (event) {
    event.stopPropagation()
    cancelShot(shot.id)
  })
  overlay.appendChild(cancel)
  return overlay
}

/** 把「列1 | 列2」文本解析为二维数组；空行忽略。 */
function parseTable(text) {
  var rows = []
  String(text || '').split(/\r?\n/).forEach(function (line) {
    if (!line.trim()) return
    rows.push(line.split('|').map(function (cell) { return cell.trim() }))
  })
  return rows
}
/* ---------- 节点正文：字段、参数与操作 ---------- */

function buildBody(shot, type) {
  var body = el('div', 'node-body')
  if (type === 'image') {
    promptField(body, shot, '画面提示词', '这一镜要看到的画面')
    textField(body, shot, '台词 / 旁白', '这一镜要说的话')
    imageParams(body, shot)
  } else if (type === 'video') {
    promptField(body, shot, '画面提示词', '这一镜的画面与动作')
    textField(body, shot, '台词 / 字幕', '这一镜要说的话')
    videoParams(body, shot)
    if (!videoCapability().configured) {
      body.appendChild(
        el('div', 'node-warn', '还没有配置视频模型：到「系统设置 → 模型 → 视频生成」添加后就能在这里生成'),
      )
    }
  } else if (type === 'audio') {
    promptField(body, shot, '音色描述', '例如：低沉男声，语速偏慢')
    textField(body, shot, '台词 / 字幕', '要说的话')
    audioParams(body, shot)
    var speechCap = state.capability && state.capability.speech
    if (!(speechCap && speechCap.configured)) {
      body.appendChild(
        el('div', 'node-warn', '还没有配置语音合成模型：到「系统设置 → 模型 → 语音合成」添加后就能在这里生成'),
      )
    }
  } else if (type === 'text') {
    textAreaField(body, shot, '文案', '写文案、分镜说明或给其他节点引用的文字', 5)
  } else if (type === 'note') {
    textAreaField(body, shot, '便签', '随手记的内容', 5)
  } else if (type === 'table') {
    textAreaField(body, shot, '表格（列1 | 列2）', '镜头 | 时长 | 备注\n1 | 3s | 开场', 5)
  } else if (type === 'subject') {
    textField(body, shot, '主体名称', '例如：主角小满')
    promptField(body, shot, '外观设定', '服装、发型、材质等设定')
    buildSubjectRefKit(body, shot)
  }
  buildRefs(body, shot)
  if (shot.error) body.appendChild(el('div', 'node-error', shot.error))
  body.appendChild(buildActions(shot, type))
  return body
}

/** 角色参考包（Master Reference Kit）：最多 3 张定妆参考图与一键应用到下游引用节点。 */
function buildSubjectRefKit(parent, shot) {
  var refs = Array.isArray(shot.refAssetIds) ? shot.refAssetIds.slice(0, 3) : []
  var box = el('div', 'subject-refs')
  box.appendChild(el('label', '', '角色参考包（' + refs.length + '/3 张定妆图）'))
  var grid = el('div', 'subject-ref-grid')
  refs.forEach(function (assetId, idx) {
    var tile = el('div', 'subject-ref-thumb')
    var img = el('img')
    img.src = thumbUrl(assetId)
    img.alt = (shot.text || '主体') + ' 参考图 ' + (idx + 1)
    img.loading = 'lazy'
    tile.appendChild(img)
    var del = el('button', 'subject-ref-del', '×')
    del.type = 'button'
    del.title = '移除这张参考图'
    del.setAttribute('aria-label', '移除参考图 ' + (idx + 1))
    del.addEventListener('mousedown', function (event) { event.stopPropagation() })
    del.addEventListener('click', function (event) {
      event.stopPropagation()
      var next = refs.filter(function (id) { return id !== assetId })
      patchShot(shot.id, { refAssetIds: next }).then(function () {
        renderNodes()
        toast('已移除参考图')
      })
    })
    tile.appendChild(del)
    grid.appendChild(tile)
  })
  if (refs.length < 3) {
    var fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'image/*'
    fileInput.hidden = true
    fileInput.addEventListener('click', function (event) { event.stopPropagation() })
    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0]
      if (!file) return
      uploadSubjectRef(shot, file)
      fileInput.value = ''
    })
    var addBtn = el('button', 'subject-ref-add', '＋ 传图')
    addBtn.type = 'button'
    addBtn.title = '上传定妆参考图（最多 3 张）'
    addBtn.addEventListener('mousedown', function (event) { event.stopPropagation() })
    addBtn.addEventListener('click', function (event) {
      event.stopPropagation()
      fileInput.click()
    })
    grid.appendChild(addBtn)
    box.appendChild(fileInput)
  }
  box.appendChild(grid)

  var actions = el('div', 'subject-ref-actions')
  var applyBtn = el('button', 'ghost', '应用到下游镜头')
  applyBtn.type = 'button'
  applyBtn.addEventListener('mousedown', function (event) { event.stopPropagation() })
  applyBtn.addEventListener('click', function (event) {
    event.stopPropagation()
    applySubjectToDownstream(shot)
  })
  actions.appendChild(applyBtn)
  var saveLibBtn = el('button', 'ghost', '存入角色库')
  saveLibBtn.type = 'button'
  saveLibBtn.addEventListener('mousedown', function (event) { event.stopPropagation() })
  saveLibBtn.addEventListener('click', function (event) {
    event.stopPropagation()
    if (typeof saveSubjectToLibrary === 'function') saveSubjectToLibrary(shot)
  })
  actions.appendChild(saveLibBtn)
  box.appendChild(actions)
  parent.appendChild(box)
}

/** 上传角色定妆图到素材库并追加到主体节点的 refAssetIds（上限 3 张）。 */
async function uploadSubjectRef(shot, file) {
  var current = Array.isArray(shot.refAssetIds) ? shot.refAssetIds.slice(0, 3) : []
  if (current.length >= 3) {
    toast('角色参考包最多支持 3 张定妆图', true)
    return
  }
  try {
    var dataUrl = await new Promise(function (resolve, reject) {
      var reader = new FileReader()
      reader.onload = function () { resolve(String(reader.result || '')) }
      reader.onerror = function () { reject(new Error('读取图片失败')) }
      reader.readAsDataURL(file)
    })
    var comma = dataUrl.indexOf(',')
    var base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
    var res = await api('/studio-api/assets/upload', {
      method: 'POST',
      body: JSON.stringify({ filename: file.name || 'subject-ref.png', contentBase64: base64 }),
    })
    if (!res || !res.asset || !res.asset.id) throw new Error('上传未返回素材 ID')
    var next = current.concat([res.asset.id]).slice(0, 3)
    await patchShot(shot.id, { refAssetIds: next })
    renderNodes()
    toast('已添加定妆参考图（' + next.length + '/3）')
  } catch (error) {
    toast('上传参考图失败：' + error.message, true)
  }
}

/** 将主体外观设定与定妆参考图一键同步到所有直接连线引用该主体的图片/视频下游节点。 */
async function applySubjectToDownstream(subjectShot) {
  var targets = state.shots.filter(function (row) {
    var t = typeOf(row)
    return row.refShotId === subjectShot.id && (t === 'image' || t === 'video')
  })
  if (!targets.length) {
    toast('还没有下游图片/视频节点连接到这个主体', true)
    return
  }
  var roleName = String(subjectShot.text || '').trim()
  var appearance = String(subjectShot.prompt || '').trim()
  var refs = Array.isArray(subjectShot.refAssetIds) ? subjectShot.refAssetIds.slice(0, 3) : []
  var updated = 0
  for (var i = 0; i < targets.length; i += 1) {
    var target = targets[i]
    var base = String(target.prompt || '').trim()
    var prefixParts = []
    if (roleName && base.indexOf(roleName) < 0) prefixParts.push('主角「' + roleName + '」')
    if (appearance && base.indexOf(appearance) < 0) prefixParts.push(appearance)
    var nextPrompt = prefixParts.concat(base ? [base] : []).join('，')
    var mergedRefs = Array.isArray(target.refAssetIds) ? target.refAssetIds.slice() : []
    refs.forEach(function (id) {
      if (mergedRefs.indexOf(id) < 0) mergedRefs.push(id)
    })
    var patch = {}
    if (nextPrompt && nextPrompt !== base) patch.prompt = nextPrompt
    if (mergedRefs.length !== (target.refAssetIds || []).length) patch.refAssetIds = mergedRefs.slice(0, 24)
    if (Object.keys(patch).length) {
      await patchShot(target.id, patch)
      updated += 1
    }
  }
  renderNodes()
  toast(updated ? '已将主体设定与参考图同步到 ' + updated + ' 个下游节点' : '下游节点已包含最新主体设定')
}

function promptField(parent, shot, label, placeholder) {
  parent.appendChild(el('label', '', label))
  var area = el('textarea')
  area.rows = 3
  area.value = shot.prompt
  area.placeholder = placeholder
  area.addEventListener('change', function () { patchShot(shot.id, { prompt: area.value }) })
  parent.appendChild(area)
  var type = typeOf(shot)
  if (type === 'image' || type === 'video') {
    var pills = el('div', 'prompt-pills')
    var words = type === 'video' ? VIDEO_PROMPT_PILLS : IMAGE_PROMPT_PILLS
    words.forEach(function (word) {
      var btn = el('button', 'pill-tag', '+ ' + word)
      btn.type = 'button'
      btn.addEventListener('mousedown', function (event) { event.stopPropagation() })
      btn.addEventListener('click', function (event) {
        event.stopPropagation()
        appendPromptPill(shot, word, area)
      })
      pills.appendChild(btn)
    })
    parent.appendChild(pills)
  }
}

function textField(parent, shot, label, placeholder) {
  parent.appendChild(el('label', '', label))
  var input = el('input')
  input.value = shot.text
  input.placeholder = placeholder
  input.addEventListener('change', function () { patchShot(shot.id, { text: input.value }) })
  parent.appendChild(input)
}

function textAreaField(parent, shot, label, placeholder, rows) {
  parent.appendChild(el('label', '', label))
  var area = el('textarea')
  area.rows = rows
  area.value = shot.text
  area.placeholder = placeholder
  area.addEventListener('change', function () { patchShot(shot.id, { text: area.value }) })
  parent.appendChild(area)
}

/**
 * 一排可选值，点选后写入节点参数；当前值高亮。
 * @param field - 参数名，写入 data-field 供原地刷新定位；省略则只展示不参与同步。
 */
function chipsField(parent, label, values, current, onPick, field) {
  var box = el('div')
  box.appendChild(el('label', '', label))
  var row = el('div', 'chips')
  if (field) row.dataset.field = field
  fillChips(row, values, current, onPick)
  box.appendChild(row)
  parent.appendChild(box)
}

/** 重建一排 chips，带上取值与当前高亮。 */
function fillChips(row, values, current, onPick) {
  row.textContent = ''
  values.forEach(function (item) {
    var chip = el('button', 'chip' + (item.value === current ? ' on' : ''), item.label)
    chip.type = 'button'
    chip.dataset.value = item.value
    chip.addEventListener('mousedown', function (event) { event.stopPropagation() })
    chip.addEventListener('click', function (event) {
      event.stopPropagation()
      onPick(item.value)
    })
    row.appendChild(chip)
  })
}

/** 按节点当前模型重建数量选项，超出上限的历史数值夹到上限。 */
function fillCountOptions(select, shot) {
  select.textContent = ''
  var max = capabilityMaxCount(shot)
  var current = Math.min(Math.max(Number(paramsOf(shot).count || 1), 1), max)
  for (var count = 1; count <= max; count += 1) {
    var option = el('option', '', count + ' 张')
    option.value = String(count)
    if (current === count) option.selected = true
    select.appendChild(option)
  }
}

function countField(parent, shot) {
  var box = el('div')
  box.appendChild(el('label', '', '生成数量'))
  var select = el('select')
  select.dataset.field = 'count'
  fillCountOptions(select, shot)
  select.addEventListener('change', function () {
    patchParams(shot, { count: Number(select.value) })
  })
  box.appendChild(select)
  parent.appendChild(box)
}

function resolutionField(parent, shot) {
  chipsField(parent, '清晰度', resolutionValues(shot), paramsOf(shot).resolution || '', function (value) {
    patchParams(shot, { resolution: value })
  }, 'resolution')
}

/** 清晰度档位：来自当前视频模型，图片节点不用。 */
function resolutionValues(shot) {
  return videoResolutions(shot).map(function (level) {
    return { value: level, label: level }
  })
}

/** 时长档位：来自当前视频模型，界面显示成秒数。 */
function durationValues(shot) {
  return videoDurations(shot).map(function (seconds) {
    return { value: String(seconds), label: seconds + 's' }
  })
}

function ratioField(parent, shot, values) {
  chipsField(parent, '画面比例', values, paramsOf(shot).ratio || 'auto', function (value) {
    patchParams(shot, { ratio: value })
  }, 'ratio')
}

/** 生成时长：档位来自当前视频模型，与镜头自身的时长字段共用一份数据。 */
function durationField(parent, shot) {
  var box = el('div')
  box.appendChild(el('label', '', '时长'))
  var row = el('div', 'chips')
  row.dataset.role = 'duration'
  fillChips(row, durationValues(shot), String(shot.duration), function (value) {
    patchShot(shot.id, { duration: Number(value) }).then(function () { refreshNodeParams(shot) })
  })
  box.appendChild(row)
  parent.appendChild(box)
}

function imageParams(parent, shot) {
  ratioField(parent, shot, capabilityRatios(shot))
  imageModelField(parent, shot)
  countField(parent, shot)
  var hint = el('div', 'node-ref', sizesLabel(shot))
  hint.dataset.role = 'sizes'
  parent.appendChild(hint)
}

/** 图片节点的生成模型下拉：列出创作中心里的每一套图片模型配置。 */
function imageModelField(parent, shot) {
  parent.appendChild(el('label', '', '生成模型'))
  var select = el('select')
  select.dataset.field = 'modelId'
  var profiles = capabilityProfiles()
  if (!profiles.length) {
    select.disabled = true
    select.appendChild(el('option', '', '未配置模型'))
    parent.appendChild(select)
    return
  }
  var chosen = paramsOf(shot).modelId || profiles[0].id
  profiles.forEach(function (profile) {
    var option = el('option', '', profile.model + (profile.presetLabel ? ' · ' + profile.presetLabel : ''))
    option.value = profile.id
    if (profile.id === chosen) option.selected = true
    select.appendChild(option)
  })
  select.addEventListener('mousedown', function (event) { event.stopPropagation() })
  select.addEventListener('change', function () {
    // 换模型后尺寸表不同，比例回到自适应，由服务端按新模型的尺寸表解析。
    patchParams(shot, { modelId: select.value, ratio: '' }).then(function () {
      refreshModelOptions(shot)
      refreshNodeParams(shot)
    })
  })
  parent.appendChild(select)
}

function videoParams(parent, shot) {
  videoModelField(parent, shot)
  var row = el('div', 'node-row')
  var durationBox = el('div')
  durationField(durationBox, shot)
  row.appendChild(durationBox)
  var resolutionBox = el('div')
  resolutionField(resolutionBox, shot)
  row.appendChild(resolutionBox)
  parent.appendChild(row)
  parent.appendChild(el('div', 'node-hint', videoHint(shot)))
}

/** 视频参数摘要：服务商、时长与清晰度；没配模型时说明下一步。 */
function videoHint(shot) {
  var profile = videoProfileOf(shot)
  if (!profile) return '未配置视频模型，参数会先保存'
  var resolution = paramsOf(shot).resolution || videoResolutions(shot)[0]
  return profile.providerLabel + ' · ' + shot.duration + 's · ' + resolution
}

/** 视频节点的生成模型下拉：列出系统设置里的每一套视频模型配置。 */
function videoModelField(parent, shot) {
  parent.appendChild(el('label', '', '视频模型'))
  var select = el('select')
  select.dataset.field = 'videoModelId'
  var profiles = videoProfiles()
  if (!profiles.length) {
    select.disabled = true
    select.appendChild(el('option', '', '未配置视频模型'))
    parent.appendChild(select)
    return
  }
  var chosen = paramsOf(shot).videoModelId || profiles[0].id
  profiles.forEach(function (profile) {
    var option = el('option', '', profile.model + (profile.providerLabel ? ' · ' + profile.providerLabel : ''))
    option.value = profile.id
    if (profile.id === chosen) option.selected = true
    select.appendChild(option)
  })
  select.addEventListener('mousedown', function (event) { event.stopPropagation() })
  select.addEventListener('change', function () {
    patchParams(shot, { videoModelId: select.value }).then(function () {
      refreshVideoOptions(shot)
      refreshNodeParams(shot)
    })
  })
  parent.appendChild(select)
}

function audioParams(parent, shot) {
  var box = el('div')
  box.appendChild(el('label', '', '时长（秒）'))
  var input = el('input')
  input.type = 'number'
  input.min = '1'
  input.max = '60'
  input.value = String(shot.duration || 3)
  input.addEventListener('change', function () {
    patchShot(shot.id, { duration: Math.min(Math.max(Number(input.value) || 3, 1), 60) })
  })
  box.appendChild(input)
  parent.appendChild(box)
  var modelBox = el('div')
  modelBox.appendChild(el('label', '', '音色模型'))
  var model = el('select')
  model.setAttribute('data-field', 'speechModelId')
  var speech = state.capability && state.capability.speech
  var rows = speech && speech.profiles ? speech.profiles : []
  rows.forEach(function (row) {
    var option = el('option', '', row.providerLabel + ' · ' + row.model)
    option.value = row.id
    if ((shot.params.speechModelId || '') === row.id) option.selected = true
    model.appendChild(option)
  })
  if (!rows.length) {
    model.disabled = true
    model.appendChild(el('option', '', '未配置语音合成模型'))
  } else {
    model.addEventListener('change', function () {
      patchParams(shot, { speechModelId: model.value }).then(function () {
        var voiceSel = modelBox.parentNode && modelBox.parentNode.querySelector('select[data-field="voice"]')
        if (voiceSel) fillVoiceOptions(voiceSel, shot)
        refreshNodeParams(shot)
      })
    })
  }
  modelBox.appendChild(model)
  parent.appendChild(modelBox)
  var voiceBox = el('div')
  voiceBox.appendChild(el('label', '', '音色'))
  var voice = el('select')
  voice.setAttribute('data-field', 'voice')
  fillVoiceOptions(voice, shot)
  voice.addEventListener('change', function () {
    patchParams(shot, { voice: voice.value })
  })
  voiceBox.appendChild(voice)
  parent.appendChild(voiceBox)
  var speedBox = el('div')
  speedBox.appendChild(el('label', '', '语速'))
  var speed = el('select')
  speed.setAttribute('data-field', 'speed')
  ;[
    [0.5, '0.5x 极慢'],
    [0.75, '0.75x 较慢'],
    [1, '1.0x 正常'],
    [1.25, '1.25x 较快'],
    [1.5, '1.5x 快速'],
    [2, '2.0x 倍速'],
  ].forEach(function (item) {
    var opt = el('option', '', item[1])
    opt.value = String(item[0])
    if (Number(shot.params.speed || 1) === item[0]) opt.selected = true
    speed.appendChild(opt)
  })
  speed.addEventListener('change', function () {
    patchParams(shot, { speed: Number(speed.value) || 1 })
  })
  speedBox.appendChild(speed)
  parent.appendChild(speedBox)
  parent.appendChild(el('p', 'node-hint', '台词写在节点正文，点「生成配音」朗读；导出成片时会一起混音。'))
}

function fillVoiceOptions(voice, shot) {
  var current = shot.params.voice || ''
  var options = speechVoiceOptions(shot)
  voice.textContent = ''
  var matched = false
  options.forEach(function (item) {
    var opt = el('option', '', item[1])
    opt.value = item[0]
    if (current === item[0]) {
      opt.selected = true
      matched = true
    }
    voice.appendChild(opt)
  })
  if (current && !matched) {
    var custom = el('option', '', '当前：' + current)
    custom.value = current
    custom.selected = true
    voice.appendChild(custom)
  }
}

/** 展示参考关系与 @ 引用素材；没有参考时不占位。 */
function buildRefs(body, shot) {
  var row = el('div', 'chips')
  if (shot.refShotId) {
    var source = shotById(shot.refShotId)
    row.appendChild(el('span', 'chip plain', '参考：' + (source ? nodeName(source) : '节点已删除')))
  }
  if (shot.refAssetId) row.appendChild(el('span', 'chip plain', '以本图为参考'))
  var ids = shot.refAssetIds || []
  var nameByAsset = {}
  ids.forEach(function (assetId) {
    var owner = null
    state.shots.forEach(function (row) {
      if (row.assetIds.indexOf(assetId) >= 0) owner = row
    })
    nameByAsset[assetId] = owner ? '@' + nodeName(owner) : '@素材'
  })
  var pushed = {}
  ids.forEach(function (assetId) {
    var label = nameByAsset[assetId]
    if (pushed[label]) return
    pushed[label] = true
    row.appendChild(el('span', 'chip plain', label))
  })
  if (!row.childNodes.length) return
  body.appendChild(row)
}

function buildActions(shot, type) {
  var actions = el('div', 'node-actions')
  var generating = shot.status === 'generating'
  if (type === 'image') {
    var generate = el('button', 'primary', shot.assetIds.length ? '再生成一张' : '生成画面')
    generate.type = 'button'
    generate.disabled = generating
    generate.addEventListener('click', function (event) {
      event.stopPropagation()
      generateShot(shot.id, shot.assetIds.length > 0)
    })
    actions.appendChild(generate)
  } else if (type === 'video') {
    var makeVideo = el('button', 'primary', shot.assetIds.length ? '再生成一条' : '生成视频')
    makeVideo.type = 'button'
    makeVideo.disabled = generating
    makeVideo.addEventListener('click', function (event) {
      event.stopPropagation()
      generateShot(shot.id, shot.assetIds.length > 0)
    })
    actions.appendChild(makeVideo)
  } else if (type === 'audio') {
    var speak = el('button', 'primary', shot.assetIds.length ? '重新配音' : '生成配音')
    speak.type = 'button'
    speak.disabled = generating
    speak.addEventListener('click', function (event) {
      event.stopPropagation()
      generateShot(shot.id, shot.assetIds.length > 0)
    })
    actions.appendChild(speak)
  }
  var more = el('button', 'ghost', '更多')
  more.type = 'button'
  more.addEventListener('click', function (event) {
    event.stopPropagation()
    var rect = q('viewport').getBoundingClientRect()
    openMenu(event.clientX - rect.left, event.clientY - rect.top, shot)
  })
  actions.appendChild(more)
  return actions
}
/* ---------- 连线与选择 ---------- */

function hideEdgeDelete() {
  var btn = q('edgeDeleteBtn')
  if (btn) btn.hidden = true
  state.hoveredEdgeTargetId = ''
}

function showEdgeDeleteFor(source, shot) {
  var btn = q('edgeDeleteBtn')
  if (!btn) return
  var midWorldX = (source.x + NODE_WIDTH + shot.x) / 2
  var midWorldY = (source.y + PORT_Y + shot.y + PORT_Y) / 2
  var sx = midWorldX * state.zoom + state.panX
  var sy = midWorldY * state.zoom + state.panY
  btn.style.left = sx + 'px'
  btn.style.top = sy + 'px'
  btn.hidden = false
  state.hoveredEdgeTargetId = shot.id
}

function renderLinks() {
  var svg = q('links')
  var temp = q('tempLink')
  Array.prototype.slice.call(svg.querySelectorAll('path.edge, path.edge-hit')).forEach(function (edge) {
    svg.removeChild(edge)
  })
  hideEdgeDelete()
  state.shots.forEach(function (shot) {
    var source = shot.refShotId ? shotById(shot.refShotId) : null
    if (!source) return
    var active = isSelected(shot.id) || isSelected(source.id)
    var d = curve(source.x + NODE_WIDTH, source.y + PORT_Y, shot.x, shot.y + PORT_Y)
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('class', 'edge' + (active ? ' active' : ''))
    path.setAttribute('marker-end', active ? 'url(#arrowHeadActive)' : 'url(#arrowHead)')
    path.setAttribute('d', d)
    svg.insertBefore(path, temp)

    var hit = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    hit.setAttribute('class', 'edge-hit')
    hit.setAttribute('d', d)
    hit.addEventListener('mouseenter', function () {
      path.classList.add('active')
      path.setAttribute('marker-end', 'url(#arrowHeadActive)')
      showEdgeDeleteFor(source, shot)
    })
    hit.addEventListener('mouseleave', function (event) {
      if (event.relatedTarget === q('edgeDeleteBtn')) return
      if (!active) {
        path.classList.remove('active')
        path.setAttribute('marker-end', 'url(#arrowHead)')
      }
      hideEdgeDelete()
    })
    svg.insertBefore(hit, temp)
  })
  if (typeof renderMinimap === 'function') renderMinimap()
}

function curve(x1, y1, x2, y2) {
  var bend = Math.max(Math.abs(x2 - x1) * 0.5, 40)
  return 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + bend) + ' ' + y1 + ', ' + (x2 - bend) + ' ' + y2 + ', ' + x2 + ' ' + y2
}

function renderSelection() {
  document.querySelectorAll('.node').forEach(function (node) {
    var selected = isSelected(node.dataset.id)
    node.classList.toggle('selected', selected)
    node.classList.toggle('collapsed', !selected)
  })
  measureNodes()
  renderLinks()
  if (typeof updateMultiBar === 'function') updateMultiBar()
  if (typeof renderInspector === 'function' && !q('drawer').hidden && state.drawerPane === 'inspector') {
    renderInspector()
  }
}

function selectOnly(id) {
  state.selected = [id]
  state.anchor = id
  renderSelection()
  ensureNodeVisible(id)
}

/**
 * 选中节点后把它从底部提示词条与顶栏下面挪出来，避免展开的参数被盖住。
 * 节点比视口还高时不做位移，否则只会换来另一个方向被裁掉。
 * @param id - 刚选中的节点标识。
 */
function ensureNodeVisible(id) {
  var node = document.querySelector('.node[data-id="' + id + '"]')
  if (!node) return
  var viewRect = q('viewport').getBoundingClientRect()
  var rect = node.getBoundingClientRect()
  var safeRight = viewRect.right - (q('drawer').hidden ? 0 : DRAWER_WIDTH) - 24
  if (rect.right > safeRight) {
    state.panX -= rect.right - safeRight
    applyTransform()
    rect = node.getBoundingClientRect()
  }
  if (rect.height >= viewRect.height) return
  var safeTop = viewRect.top + 56
  var safeBottom = viewRect.bottom - 160
  var shift = 0
  if (rect.bottom > safeBottom) shift = safeBottom - rect.bottom
  else if (rect.top < safeTop) shift = safeTop - rect.top
  if (shift === 0) return
  state.panY += shift
  applyTransform()
}

function toggleSelection(id) {
  var index = state.selected.indexOf(id)
  if (index >= 0) state.selected.splice(index, 1)
  else state.selected.push(id)
  renderSelection()
}

function clearSelection() {
  state.selected = []
  state.anchor = ''
  renderSelection()
}
