/* ---------- 数据操作 ---------- */

async function refreshProjects() {
  try {
    var payload = await api('/canvas-api/projects')
    state.projects = payload.items || []
    renderProjectSelect()
  } catch (error) {
    toast(error.message, true)
  }
}

async function openProject(id) {
  try {
    var bundle = await api('/canvas-api/project?id=' + encodeURIComponent(id))
    var prevId = state.project && state.project.id
    state.project = bundle.project
    state.pipelineActive = Boolean(bundle.pipelineActive)
    if (prevId !== bundle.project.id) {
      state.history.past = []
      state.history.future = []
      if (typeof closeEventStream === 'function') closeEventStream()
    }
    state.shots = bundle.shots.map(normalizeShot)
    state.capability = bundle.capability
    state.selected = state.selected.filter(function (selectedId) {
      return state.shots.some(function (shot) { return shot.id === selectedId })
    })
    renderCapability()
    renderProjectSelect()
    renderNodes()
    renderEmpty()
    renderComposer()
    autoFit(bundle.project.id)
    schedulePolling()
  } catch (error) {
    toast(error.message, true)
  }
}

function autoFit(projectId) {
  if (state.fitted[projectId] || !state.shots.length) return
  state.fitted[projectId] = true
  fitView()
}

function renderEmpty() {
  var empty = q('emptyState')
  if (state.project && state.shots.length > 0) {
    empty.hidden = true
    return
  }
  empty.hidden = false
  empty.textContent = ''
  var card = el('div', 'empty-card')
  if (!state.project) {
    card.appendChild(el('h3', '', '开始你的第一个视频项目'))
    card.appendChild(el('p', '', '新建项目后，你可以一键铺开工作流模板、用 AI 生成分镜，或自由拼装多模态节点。'))
    var row0 = el('div', 'empty-actions')
    var createBtn = el('button', 'primary', '新建项目')
    createBtn.type = 'button'
    createBtn.addEventListener('click', createProject)
    row0.appendChild(createBtn)
    card.appendChild(row0)
  } else {
    card.appendChild(el('h3', '', '这张画布还是空的'))
    card.appendChild(el('p', '', '推荐先套用一套工作流模板，或用一句话让 AI 帮你拆出分镜草稿。'))
    var row1 = el('div', 'empty-actions')
    var tplBtn = el('button', 'primary', '从工作流模板开始')
    tplBtn.type = 'button'
    tplBtn.addEventListener('click', openTemplateModal)
    var planBtn = el('button', '', 'AI 一句话分镜')
    planBtn.type = 'button'
    planBtn.addEventListener('click', openPlan)
    var addBtn = el('button', 'ghost', '新建图片节点')
    addBtn.type = 'button'
    addBtn.addEventListener('click', addShotAtRight)
    row1.appendChild(tplBtn)
    row1.appendChild(planBtn)
    row1.appendChild(addBtn)
    card.appendChild(row1)
  }
  empty.appendChild(card)
}

async function askTitle(title, value) {
  return new Promise(function (resolve) {
    var modal = q('titleModal')
    var input = q('titleInput')
    q('titleModalTitle').textContent = title
    input.value = value || ''
    modal.hidden = false
    input.focus()
    input.select()
    function finish(result) {
      modal.hidden = true
      q('titleOk').removeEventListener('click', accept)
      q('titleCancel').removeEventListener('click', cancel)
      input.removeEventListener('keydown', key)
      resolve(result)
    }
    function accept() { finish(input.value.trim() || null) }
    function cancel() { finish(null) }
    function key(event) {
      if (event.key === 'Enter') {
        event.preventDefault()
        accept()
      } else if (event.key === 'Escape') {
        cancel()
      }
    }
    q('titleOk').addEventListener('click', accept)
    q('titleCancel').addEventListener('click', cancel)
    input.addEventListener('keydown', key)
  })
}

async function createProject() {
  var title = await askTitle('新建项目名称', '新视频项目')
  if (title === null) return
  try {
    var payload = await api('/canvas-api/projects', { method: 'POST', body: JSON.stringify({ title: title }) })
    await refreshProjects()
    await openProject(payload.project.id)
    toast('项目已创建，双击空白或点「＋ 新建节点」开始')
  } catch (error) {
    toast(error.message, true)
  }
}

function firstSizeId() {
  var sizes = capabilitySizes()
  return sizes.length ? sizes[0].id : ''
}

/** 各类型节点的初始参数；与服务端默认值保持一致。 */
function initialParams(type, overrides) {
  var base = {
    ratio: type === 'image' ? 'auto' : '16:9',
    resolution: type === 'image' ? '' : '1080P',
    count: 1,
    modelId: '',
    videoModelId: '',
    mentions: [],
  }
  return Object.assign(base, overrides || {})
}

/**
 * 新建节点并落到画布上。
 * @param type - 节点类型。
 * @param x - 世界坐标横坐标。
 * @param y - 世界坐标纵坐标。
 * @param options - 初始提示词、文本、参数与参考关系。
 * @returns 新节点；失败时为 null。
 */
async function createNodeAt(type, x, y, options) {
  if (!state.project) {
    toast('请先新建项目', true)
    return null
  }
  var opts = options || {}
  try {
    var payload = await api('/canvas-api/shots', {
      method: 'POST',
      body: JSON.stringify({
        projectId: state.project.id,
        type: type,
        x: Math.round(x),
        y: Math.round(y),
        prompt: opts.prompt || '',
        text: opts.text || '',
        size: type === 'image' ? firstSizeId() : '',
        duration: opts.duration || (type === 'video' ? 6 : type === 'audio' ? 5 : 3),
        params: initialParams(type, opts.params),
        refShotId: opts.refShotId || '',
        refAssetIds: opts.refAssetIds || [],
      }),
    })
    var shot = normalizeShot(payload.shot)
    state.shots.push(shot)
    state.selected = [shot.id]
    if (opts.linkUpstream) await patchShot(opts.linkUpstream, { refShotId: shot.id })
    renderNodes()
    renderEmpty()
    renderComposer()
    refreshProjects()
    return shot
  } catch (error) {
    toast(error.message, true)
    return null
  }
}

function addShotAtRight() {
  var rect = q('viewport').getBoundingClientRect()
  openNewMenu(rect.width / 2 - 90, 76, null, '')
}

async function generateShot(id, force) {
  try {
    var body = force ? { id: id, force: true } : { id: id }
    var payload = await api('/canvas-api/shots/generate', { method: 'POST', body: JSON.stringify(body) })
    var shot = shotById(id)
    if (shot) Object.assign(shot, payload.shot)
    renderNodes()
    schedulePolling()
    if (payload.cacheHit) toast('命中参数缓存，已秒级复用已有素材（0 额度消耗）')
    return true
  } catch (error) {
    toast(error.message, true)
    return false
  }
}

async function generateSelected() {
  var ids = state.selected.length ? state.selected.slice() : state.shots.map(function (row) { return row.id })
  var queued = 0
  for (var index = 0; index < ids.length; index += 1) {
    var shot = shotById(ids[index])
    if (!shot || !isGenerative(shot) || !shot.prompt.trim() || shot.status === 'generating') continue
    if (await generateShot(shot.id)) queued += 1
  }
  toast(queued ? '已排队 ' + queued + ' 个图片或视频节点' : '没有可生成的节点（缺提示词、不是图片或视频节点，或正在生成中）')
}

async function chainLastFrameShot(id) {
  toast('正在抽取视频尾帧并创建接力节点…')
  try {
    var payload = await api('/canvas-api/shots/chain-last-frame', {
      method: 'POST',
      body: JSON.stringify({ id: id }),
    })
    var created = normalizeShot(payload.shot)
    state.shots.push(created)
    renderNodes()
    selectOnly(created.id)
    toast('已抽取尾帧并接出下游视频节点')
  } catch (error) {
    toast('尾帧接力失败：' + error.message, true)
  }
}

async function generateAll() {
  if (!state.project) return
  try {
    var estPayload = null
    try {
      estPayload = await api('/canvas-api/projects/estimate?id=' + encodeURIComponent(state.project.id))
    } catch (error) {
      estPayload = null
    }
    var est = estPayload && estPayload.estimate
    if (est && (est.newImages > 0 || est.newVideoSeconds > 0 || est.newAudioChars > 0)) {
      var parts = []
      if (est.newImages > 0) parts.push('图片 ' + est.newImages + ' 张')
      if (est.newVideoSeconds > 0) parts.push('视频约 ' + est.newVideoSeconds + ' 秒')
      if (est.newAudioChars > 0) parts.push('配音 ' + est.newAudioChars + ' 字')
      var tip = '即将新生成：' + parts.join(' / ')
      if (est.cacheHits > 0) tip += '\n（另有 ' + est.cacheHits + ' 个镜头命中缓存将 0 额度复用）'
      if (est.deferred > 0) tip += '\n（' + est.deferred + ' 个依赖上游镜头的节点将顺延）'
      tip += '\n\n确认继续排队？'
      if (!window.confirm(tip)) return
    }
    var payload = await api('/canvas-api/projects/generate', {
      method: 'POST',
      body: JSON.stringify({ id: state.project.id, autoChain: true }),
    })
    var extra = payload.result.deferred
      ? (payload.result.pipelineActive
        ? '（' + payload.result.deferred + ' 个下游节点将在上游完成后自动接力）'
        : '（含 ' + payload.result.deferred + ' 个等待参考镜头完成）')
      : ''
    var cacheNote = payload.result.cacheHits ? '，缓存复用 ' + payload.result.cacheHits + ' 个' : ''
    toast('已排队 ' + payload.result.queued + ' 个节点' + cacheNote + '，跳过 ' + payload.result.skipped + ' 个' + extra)
    await openProject(state.project.id)
  } catch (error) {
    toast(error.message, true)
  }
}

async function cancelShot(id) {
  try {
    var payload = await api('/canvas-api/shots/cancel', { method: 'POST', body: JSON.stringify({ id: id }) })
    var shot = shotById(id)
    if (shot) Object.assign(shot, payload.shot)
    renderNodes()
    schedulePolling()
    toast('已取消本次生成')
  } catch (error) {
    toast(error.message, true)
  }
}

async function duplicateShot(id) {
  try {
    var payload = await api('/canvas-api/shots/duplicate', { method: 'POST', body: JSON.stringify({ id: id }) })
    state.shots.push(normalizeShot(payload.shot))
    state.selected = [payload.shot.id]
    renderNodes()
    renderEmpty()
    refreshProjects()
  } catch (error) {
    toast(error.message, true)
  }
}

async function deleteShots(ids) {
  if (!ids.length) return
  if (!window.confirm('删除选中的 ' + ids.length + ' 个节点？')) return
  var snapshots = ids.map(shotById).filter(Boolean).map(function (shot) {
    return {
      id: shot.id,
      type: shot.type,
      x: shot.x,
      y: shot.y,
      prompt: shot.prompt || '',
      text: shot.text || '',
      size: shot.size || '',
      duration: shot.duration,
      params: shot.params ? JSON.parse(JSON.stringify(shot.params)) : {},
      refShotId: shot.refShotId || '',
      refAssetIds: Array.isArray(shot.refAssetIds) ? shot.refAssetIds.slice() : [],
    }
  })
  try {
    for (var index = 0; index < ids.length; index += 1) {
      await api('/canvas-api/shots?id=' + encodeURIComponent(ids[index]), { method: 'DELETE' })
    }
    if (snapshots.length) pushHistory({ kind: 'delete', snapshots: snapshots })
    state.shots = state.shots.filter(function (shot) { return ids.indexOf(shot.id) < 0 })
    state.selected = []
    renderNodes()
    renderEmpty()
    renderComposer()
    refreshProjects()
  } catch (error) {
    toast(error.message, true)
  }
}

async function autoLayout() {
  if (!state.shots.length) return
  var perRow = 4
  var rows = Math.ceil(state.shots.length / perRow)
  var rowTops = []
  var cursor = 60
  for (var row = 0; row < rows; row += 1) {
    rowTops.push(cursor)
    var tallest = 0
    for (var index = row * perRow; index < Math.min((row + 1) * perRow, state.shots.length); index += 1) {
      tallest = Math.max(tallest, nodeHeight(state.shots[index]))
    }
    cursor += tallest + 48
  }
  var before = state.shots.map(function (shot) { return { id: shot.id, x: shot.x, y: shot.y } })
  var items = state.shots.map(function (shot, position) {
    var rowIndex = Math.floor(position / perRow)
    var col = position % perRow
    var order = rowIndex % 2 === 0 ? col : perRow - 1 - col
    return { id: shot.id, x: 60 + order * (NODE_WIDTH + 48), y: rowTops[rowIndex] }
  })
  try {
    var payload = await api('/canvas-api/shots/positions', { method: 'POST', body: JSON.stringify({ items: items }) })
    pushHistory({ kind: 'positions', before: before, after: items })
    var byId = {}
    payload.shots.forEach(function (shot) { byId[shot.id] = shot })
    state.shots = state.shots.map(function (shot) { return byId[shot.id] || shot })
    renderNodes()
    fitView()
  } catch (error) {
    toast(error.message, true)
  }
}

var ALIGN_LABEL = {
  left: '左对齐',
  centerX: '水平居中',
  right: '右对齐',
  top: '顶对齐',
  centerY: '垂直居中',
  bottom: '底对齐',
  spreadX: '水平等距',
  spreadY: '垂直等距',
}

/**
 * 把选中的多个节点按边或中心对齐，或把它们等距分布。
 * @param mode - left / centerX / right / top / centerY / bottom / spreadX / spreadY。
 */
async function alignSelection(mode) {
  var rows = state.selected.map(shotById).filter(Boolean)
  if (rows.length < 2) return
  var minX = Math.min.apply(null, rows.map(function (row) { return row.x }))
  var maxX = Math.max.apply(null, rows.map(function (row) { return row.x + NODE_WIDTH }))
  var minY = Math.min.apply(null, rows.map(function (row) { return row.y }))
  var maxY = Math.max.apply(null, rows.map(function (row) { return row.y + nodeHeight(row) }))
  var before = rows.map(function (row) { return { id: row.id, x: row.x, y: row.y } })
  var items = rows.map(function (row) {
    var x = row.x
    var y = row.y
    if (mode === 'left') x = minX
    else if (mode === 'centerX') x = (minX + maxX) / 2 - NODE_WIDTH / 2
    else if (mode === 'right') x = maxX - NODE_WIDTH
    else if (mode === 'top') y = minY
    else if (mode === 'centerY') y = (minY + maxY) / 2 - nodeHeight(row) / 2
    else if (mode === 'bottom') y = maxY - nodeHeight(row)
    return { id: row.id, x: Math.round(x), y: Math.round(y) }
  })
  if (mode === 'spreadX' || mode === 'spreadY') spreadItems(items, mode)
  try {
    var payload = await api('/canvas-api/shots/positions', { method: 'POST', body: JSON.stringify({ items: items }) })
    pushHistory({ kind: 'positions', before: before, after: items })
    var byId = {}
    payload.shots.forEach(function (row) { byId[row.id] = row })
    state.shots = state.shots.map(function (row) { return byId[row.id] || row })
    renderNodes()
    toast('已按「' + ALIGN_LABEL[mode] + '」调整 ' + items.length + ' 个节点')
  } catch (error) {
    toast(error.message, true)
  }
}

/**
 * 等距分布：首尾节点保持不动，中间节点平均分配剩余间隙。
 * @param items - 待调整的坐标项，函数直接原地改写。
 * @param mode - spreadX 按横轴、spreadY 按纵轴分布。
 */
function spreadItems(items, mode) {
  var horizontal = mode === 'spreadX'
  var order = items.slice().sort(function (a, b) { return horizontal ? a.x - b.x : a.y - b.y })
  var first = order[0]
  var last = order[order.length - 1]
  var span = horizontal
    ? last.x + NODE_WIDTH - first.x
    : last.y + nodeHeight(shotById(last.id)) - first.y
  var used = 0
  order.forEach(function (item) {
    used += horizontal ? NODE_WIDTH : nodeHeight(shotById(item.id))
  })
  var gap = (span - used) / (order.length - 1)
  var cursor = horizontal ? first.x : first.y
  order.forEach(function (item) {
    if (horizontal) {
      item.x = Math.round(cursor)
      cursor += NODE_WIDTH + gap
    } else {
      item.y = Math.round(cursor)
      cursor += nodeHeight(shotById(item.id)) + gap
    }
  })
}

/* ---------- 分镜导出 ---------- */

/** 把当前画布按序号导出为 Markdown 分镜表并下载。 */
function exportStoryboard() {
  if (!state.project || !state.shots.length) {
    toast('这张画布还没有节点', true)
    return
  }
  var lines = [
    '# ' + state.project.title,
    '',
    '| # | 类型 | 提示词 | 台词 / 正文 | 时长 | 参考 | 素材 | 状态 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  state.shots.slice().sort(function (a, b) { return a.seq - b.seq }).forEach(function (shot) {
    var refs = []
    if (shot.refShotId) {
      var source = shotById(shot.refShotId)
      refs.push('参考 ' + (source ? nodeName(source) : '已删除节点'))
    }
    if (shot.refAssetId) refs.push('以本图为参考')
    if (shot.refAssetIds && shot.refAssetIds.length) refs.push('@ 素材 ' + shot.refAssetIds.length + ' 个')
    var timed = typeOf(shot) === 'video' || typeOf(shot) === 'audio'
    lines.push('| ' + [
      shot.seq,
      TYPE_INFO[typeOf(shot)].label,
      markdownCell(shot.prompt),
      markdownCell(shot.text),
      timed ? shot.duration + 's' : '-',
      markdownCell(refs.join('、')),
      shot.assetIds.length,
      STATUS_TEXT[shot.status] || shot.status,
    ].join(' | ') + ' |')
  })
  downloadText(lines.join('\n'), safeFileName(state.project.title) + '-分镜.md')
}

/** 表格单元格文本：竖线转义、换行转 br 标签，避免破坏 Markdown 表格。 */
function markdownCell(text) {
  return String(text || '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
}

/** 去掉文件名里不能落盘或不该出现的字符。 */
function safeFileName(title) {
  return String(title || '未命名项目').replace(/[\\/:*?"<>|]/g, '-').trim() || '未命名项目'
}

/**
 * 用 Blob 下载文本文件。
 * @param text - 文件内容。
 * @param filename - 下载后的文件名。
 */
function downloadText(text, filename) {
  var blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  var url = URL.createObjectURL(blob)
  var link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
  toast('已导出 ' + filename)
}

/* ---------- 素材库、本地上传与预览 ---------- */

function openPicker(kind) {
  if (!state.project) {
    toast('请先新建项目', true)
    return
  }
  state.pickerKind = kind || 'image'
  renderPickerTabs()
  q('pickerModal').hidden = false
  q('pickerHint').textContent = ''
  loadPicker('')
}

function renderPickerTabs() {
  var buttons = q('pickerTabs').querySelectorAll('button')
  Array.prototype.forEach.call(buttons, function (button) {
    button.classList.toggle('on', button.dataset.kind === state.pickerKind)
  })
}

async function loadPicker(keyword) {
  var grid = q('pickerGrid')
  grid.textContent = ''
  try {
    var params = new URLSearchParams({ kind: state.pickerKind, limit: '60' })
    if (keyword) params.set('query', keyword)
    var payload = await api('/studio-api/assets?' + params.toString())
    var items = payload.items || []
    if (!items.length) {
      q('pickerHint').textContent = '素材库里还没有' + (state.pickerKind === 'image' ? '图片' : state.pickerKind === 'video' ? '视频' : '音频') + '，先用「本地上传」放一个进来'
      return
    }
    items.forEach(function (asset) {
      var card = el('div', 'card')
      if (state.pickerKind === 'image') {
        var image = el('img')
        image.src = asset.url
        image.alt = asset.title || '素材'
        image.loading = 'lazy'
        card.appendChild(image)
      } else {
        card.appendChild(el('div', 'kind', state.pickerKind === 'video' ? '视频' : '音频'))
      }
      card.appendChild(el('span', '', asset.prompt || asset.title || '未命名'))
      card.addEventListener('click', function () { insertAsset(asset.id) })
      grid.appendChild(card)
    })
  } catch (error) {
    q('pickerHint').textContent = error.message
  }
}

async function insertAsset(assetId) {
  var rect = q('viewport').getBoundingClientRect()
  var point = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
  try {
    var payload = await api('/canvas-api/shots/from-asset', {
      method: 'POST',
      body: JSON.stringify({
        projectId: state.project.id,
        assetId: assetId,
        x: Math.round(point.x - NODE_WIDTH / 2),
        y: Math.round(point.y - 80),
      }),
    })
    state.shots.push(normalizeShot(payload.shot))
    state.selected = [payload.shot.id]
    q('pickerModal').hidden = true
    renderNodes()
    renderEmpty()
    refreshProjects()
  } catch (error) {
    toast(error.message, true)
  }
}

function pickFile() {
  if (!state.project) {
    toast('请先新建项目', true)
    return
  }
  q('fileInput').value = ''
  q('fileInput').click()
}

function readBase64(file) {
  return new Promise(function (resolve, reject) {
    var reader = new FileReader()
    reader.onload = function () {
      var result = String(reader.result || '')
      var mark = result.indexOf(',')
      resolve(mark >= 0 ? result.slice(mark + 1) : result)
    }
    reader.onerror = function () { reject(new Error('读取本地文件失败')) }
    reader.readAsDataURL(file)
  })
}

async function uploadFile(file) {
  var rect = q('viewport').getBoundingClientRect()
  var point = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
  try {
    var contentBase64 = await readBase64(file)
    var payload = await api('/canvas-api/shots/upload', {
      method: 'POST',
      body: JSON.stringify({
        projectId: state.project.id,
        filename: file.name,
        contentBase64: contentBase64,
        x: Math.round(point.x - NODE_WIDTH / 2),
        y: Math.round(point.y - 80),
      }),
    })
    state.shots.push(normalizeShot(payload.shot))
    state.selected = [payload.shot.id]
    renderNodes()
    renderEmpty()
    renderComposer()
    refreshProjects()
    toast('已上传「' + file.name + '」')
  } catch (error) {
    toast(error.message, true)
  }
}
