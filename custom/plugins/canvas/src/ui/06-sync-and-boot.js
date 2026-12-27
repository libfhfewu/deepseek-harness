/* ---------- 轮询与 SSE 实时推送：生成中节点的结果回流 ---------- */

function closeEventStream() {
  if (state.eventSource) {
    try { state.eventSource.close() } catch (error) { /* 忽略重复关闭 */ }
    state.eventSource = null
  }
}

function applyPolledBundle(bundle) {
  if (!bundle || !Array.isArray(bundle.shots)) return
  state.pollFails = 0
  state.pipelineActive = Boolean(bundle.pipelineActive)
  state.shots = bundle.shots.map(normalizeShot)
  if (bundle.capability) {
    state.capability = bundle.capability
    renderCapability()
  }
  var editing = document.activeElement
  var typing = editing && (editing.tagName === 'TEXTAREA' || editing.tagName === 'INPUT')
  if (typing) syncNodes()
  else renderNodes()
  if (!bundle.pipelineActive && !bundle.shots.some(function (shot) { return shot.status === 'generating' })) {
    window.clearTimeout(state.pollTimer)
    state.pollTimer = 0
    closeEventStream()
    refreshProjects()
  }
}

function queueNextPoll(delayMs) {
  window.clearTimeout(state.pollTimer)
  state.pollTimer = window.setTimeout(function () {
    state.pollTimer = 0
    if (!document.hidden) pollProject()
    else queueNextPoll(delayMs)
  }, delayMs)
}

function schedulePolling() {
  var generating = state.pipelineActive || state.shots.some(function (shot) { return shot.status === 'generating' })
  if (!generating) {
    window.clearTimeout(state.pollTimer)
    state.pollTimer = 0
    closeEventStream()
    return
  }
  // 浏览器支持 EventSource 时优先使用 SSE 实时推送，出错时自动回退轮询。
  if (typeof window.EventSource === 'function' && state.project && !state.eventSource) {
    try {
      var es = new window.EventSource('/canvas-api/events?projectId=' + encodeURIComponent(state.project.id))
      state.eventSource = es
      es.addEventListener('update', function (event) {
        if (state.dragging) return
        try {
          applyPolledBundle(JSON.parse(event.data))
        } catch (error) { /* 忽略非法帧 */ }
      })
      es.onerror = function () {
        closeEventStream()
        if (!state.pollTimer && state.shots.some(function (shot) { return shot.status === 'generating' })) {
          queueNextPoll(1800)
        }
      }
      return
    } catch (error) {
      closeEventStream()
    }
  }
  if (!state.pollTimer && !state.eventSource) {
    state.pollFails = 0
    queueNextPoll(1800)
  }
}

document.addEventListener('visibilitychange', function () {
  if (!document.hidden && state.pollTimer) pollProject()
})

async function pollProject() {
  if (!state.project) return
  // 拖动中的坐标还没提交，此时套用服务端坐标会把节点弹回原位。
  if (state.dragging) {
    queueNextPoll(1800)
    return
  }
  try {
    var bundle = await api('/canvas-api/project?id=' + encodeURIComponent(state.project.id) + '&lite=1')
    applyPolledBundle(bundle)
    if (bundle.shots.some(function (shot) { return shot.status === 'generating' }) && !state.eventSource) {
      queueNextPoll(1800)
    }
  } catch (error) {
    // 单次失败使用指数退避重试，避免网络波动时疯狂刷请求。
    state.pollFails = (state.pollFails || 0) + 1
    if (state.pollFails >= 4) {
      window.clearTimeout(state.pollTimer)
      state.pollTimer = 0
      toast('刷新生成状态失败：' + error.message, true)
    } else {
      var backoff = Math.min(15000, 1800 * Math.pow(2, state.pollFails))
      queueNextPoll(backoff)
    }
  }
}

/**
 * 原地同步一个节点的渲染结果，保留用户正在输入的焦点。
 *
 * 状态变化时重建媒体区（进度遮罩、翻页、成品图）、错误文案与操作区，
 * 状态未变时只补迟到的成品图，避免视频反复重载。
 * @param shot - 最新的节点数据。
 */
function syncNode(shot) {
  var node = document.querySelector('.node[data-id="' + shot.id + '"]')
  if (!node) return
  var type = typeOf(shot)
  var badge = node.querySelector('.badge')
  if (badge) {
    badge.className = 'badge ' + STATUS_CLASS[shot.status]
    badge.textContent = STATUS_TEXT[shot.status] || shot.status
  }
  if (node.dataset.status !== shot.status) {
    node.dataset.status = shot.status
    var media = node.querySelector('.node-media')
    if (media && media.parentNode) media.parentNode.replaceChild(buildMedia(shot, type), media)
    var actions = node.querySelector('.node-actions')
    if (actions) actions.parentNode.replaceChild(buildActions(shot, type), actions)
    var error = node.querySelector('.node-error')
    var body = node.querySelector('.node-body')
    if (shot.error) {
      if (error) error.textContent = shot.error
      else if (body) {
        // 操作区刚被替换过，这里必须重新查询，否则 insertBefore 找不到参考节点。
        var anchor = body.querySelector('.node-actions')
        var box = el('div', 'node-error', shot.error)
        if (anchor) body.insertBefore(box, anchor)
        else body.appendChild(box)
      }
    } else if (error) {
      error.parentNode.removeChild(error)
    }
    return
  }
  var media = node.querySelector('.node-media')
  var assetId = mediaAsset(shot)
  if (media && assetId && !media.querySelector('img') && !media.querySelector('video')) {
    media.textContent = ''
    var image = el('img')
    image.src = assetUrl(assetId)
    image.addEventListener('dblclick', function () { openPreview(assetId, nodeName(shot)) })
    media.appendChild(image)
  }
}

function syncNodes() {
  state.shots.forEach(syncNode)
  measureNodes()
  renderLinks()
  renderDrawer()
}

/* ---------- 分镜条与任务面板 ---------- */

/** 按镜头序号排序的镜头副本，序号相同时保持创建顺序。 */
function orderedShots() {
  return state.shots.slice().sort(function (left, right) {
    if (left.seq !== right.seq) return left.seq - right.seq
    return left.createdAt - right.createdAt
  })
}

/** 分镜卡上的一句话说明：优先台词，其次提示词。 */
function shotLine(shot) {
  var line = String(shot.text || shot.prompt || '').split('\n')[0].trim()
  return line || '未填写内容'
}

function setDrawer(open) {
  q('drawer').hidden = !open
  q('toggleDrawer').classList.toggle('on', open)
  if (open) renderDrawer()
}

function setDrawerPane(pane) {
  state.drawerPane = pane === 'tasks' ? 'tasks' : pane === 'inspector' ? 'inspector' : 'storyboard'
  q('storyboardPane').hidden = state.drawerPane !== 'storyboard'
  if (q('inspectorPane')) q('inspectorPane').hidden = state.drawerPane !== 'inspector'
  q('tasksPane').hidden = state.drawerPane !== 'tasks'
  Array.prototype.forEach.call(q('drawerTabs').querySelectorAll('button'), function (button) {
    button.classList.toggle('on', button.dataset.pane === state.drawerPane)
  })
  renderDrawer()
}

function renderDrawer() {
  if (q('drawer').hidden) return
  if (state.drawerPane === 'tasks') renderTasks()
  else if (state.drawerPane === 'inspector') renderInspector()
  else renderStoryboard()
}

/** 右侧宽屏属性检查器（Inspector）：聚焦编辑当前选中节点，避免画布上表单遮挡邻近节点。 */
function renderInspector() {
  var host = q('inspectorBody')
  if (!host) return
  host.textContent = ''
  if (!state.selected.length) {
    host.appendChild(el('div', 'empty-note', '点击画布上的任意节点，可在这里宽屏编辑提示词、快捷风格词、台词与参考关系。'))
    return
  }
  var shot = shotById(state.selected[state.selected.length - 1])
  if (!shot) return
  var type = typeOf(shot)

  var head = el('div', 'inspector-section')
  head.appendChild(el('h4', '', nodeName(shot) + ' · ' + TYPE_INFO[type].label))
  head.appendChild(el('div', 'strip-sub', '状态：' + (STATUS_TEXT[shot.status] || shot.status) + ' · 序号 #' + shot.seq))
  host.appendChild(head)

  if (type === 'image' || type === 'video' || type === 'audio' || type === 'subject') {
    var sec = el('div', 'inspector-section')
    sec.appendChild(el('h4', '', type === 'audio' ? '音色描述' : '画面提示词'))
    var area = el('textarea')
    area.value = shot.prompt || ''
    area.placeholder = '输入更完整的画面描述、光影与运镜…'
    area.addEventListener('change', function () {
      patchShot(shot.id, { prompt: area.value }).then(function () { renderNodes() })
    })
    sec.appendChild(area)
    if (type === 'image' || type === 'video') {
      var pills = el('div', 'prompt-pills')
      var words = type === 'video' ? VIDEO_PROMPT_PILLS : IMAGE_PROMPT_PILLS
      words.forEach(function (word) {
        var btn = el('button', 'pill-tag', '+ ' + word)
        btn.type = 'button'
        btn.addEventListener('click', function () { appendPromptPill(shot, word, area) })
        pills.appendChild(btn)
      })
      sec.appendChild(pills)
    }
    host.appendChild(sec)
  }

  var textSec = el('div', 'inspector-section')
  textSec.appendChild(el('h4', '', type === 'text' ? '文案正文' : type === 'note' ? '便签内容' : '台词 / 字幕'))
  var textArea = el('textarea')
  textArea.value = shot.text || ''
  textArea.placeholder = '用于字幕烧录或旁白配音的台词'
  textArea.addEventListener('change', function () {
    patchShot(shot.id, { text: textArea.value }).then(function () { renderNodes() })
  })
  textSec.appendChild(textArea)
  if (type === 'image') {
    textSec.appendChild(el('label', '', '反向提示词（规避内容）'))
    var neg = document.createElement('input')
    neg.value = shot.negativePrompt || ''
    neg.placeholder = '例如：模糊、多余手指、水印、畸形'
    neg.addEventListener('change', function () {
      patchShot(shot.id, { negativePrompt: neg.value })
    })
    textSec.appendChild(neg)
  }
  host.appendChild(textSec)

  var refSec = el('div', 'inspector-section')
  refSec.appendChild(el('h4', '', '参考关系、参数与时长'))
  var refLabel = el('label', '', '上游参考节点')
  var refSelect = document.createElement('select')
  var emptyRef = el('option', '', '无上游参考')
  emptyRef.value = ''
  refSelect.appendChild(emptyRef)
  state.shots.forEach(function (other) {
    if (other.id === shot.id) return
    var opt = el('option', '', nodeName(other) + ' · ' + shotLine(other).slice(0, 14))
    opt.value = other.id
    if (shot.refShotId === other.id) opt.selected = true
    refSelect.appendChild(opt)
  })
  refSelect.addEventListener('change', function () {
    patchShot(shot.id, { refShotId: refSelect.value, refAssetId: '' }).then(function () {
      renderNodes()
      renderInspector()
    })
  })
  refSec.appendChild(refLabel)
  refSec.appendChild(refSelect)

  if (type === 'image') {
    var ratioSelLabel = el('label', '', '画幅比例')
    var ratioSel = document.createElement('select')
    capabilityRatios(shot).forEach(function (item) {
      var opt = el('option', '', item.label)
      opt.value = item.value
      if ((paramsOf(shot).ratio || 'auto') === item.value) opt.selected = true
      ratioSel.appendChild(opt)
    })
    ratioSel.addEventListener('change', function () {
      patchParams(shot, { ratio: ratioSel.value }).then(function () { renderNodes() })
    })
    refSec.appendChild(ratioSelLabel)
    refSec.appendChild(ratioSel)
  }

  var durLabel = el('label', '', '时长（秒）')
  var durInput = document.createElement('input')
  durInput.type = 'number'
  durInput.min = '1'
  durInput.max = '60'
  durInput.value = String(shot.duration || (type === 'video' ? 6 : 3))
  durInput.addEventListener('change', function () {
    patchShot(shot.id, { duration: Math.min(Math.max(Number(durInput.value) || 3, 1), 60) }).then(function () {
      renderDrawer()
    })
  })
  refSec.appendChild(durLabel)
  refSec.appendChild(durInput)
  host.appendChild(refSec)

  var quickBox = el('div', 'inspector-section')
  quickBox.appendChild(el('h4', '', '快捷操作'))
  var actGrid = el('div', 'inspector-actions')
  if (type === 'image' && mediaAsset(shot)) {
    var retouchBtn = el('button', '', '本地修图')
    retouchBtn.type = 'button'
    retouchBtn.addEventListener('click', function () { openRetouchModal(shot, 'crop') })
    actGrid.appendChild(retouchBtn)
    var multiBtn = el('button', '', '4 尺寸导出')
    multiBtn.type = 'button'
    multiBtn.addEventListener('click', function () { openRetouchModal(shot, 'multiSize') })
    actGrid.appendChild(multiBtn)
  }
  if (type === 'image' || type === 'video') {
    var critBtn = el('button', '', 'AI 评审')
    critBtn.type = 'button'
    critBtn.addEventListener('click', function () { openCritique(shot.id) })
    actGrid.appendChild(critBtn)
  }
  var dupBtn = el('button', '', '复制节点')
  dupBtn.type = 'button'
  dupBtn.addEventListener('click', function () { duplicateShot(shot.id) })
  actGrid.appendChild(dupBtn)
  var delBtn = el('button', 'danger', '删除节点')
  delBtn.type = 'button'
  delBtn.addEventListener('click', function () { deleteShots([shot.id]) })
  actGrid.appendChild(delBtn)
  quickBox.appendChild(actGrid)
  host.appendChild(quickBox)

  if (isGenerative(shot)) {
    var genBtn = el('button', 'primary', type === 'audio' ? '生成配音' : type === 'video' ? '生成视频' : '生成画面')
    genBtn.type = 'button'
    genBtn.style.width = '100%'
    genBtn.addEventListener('click', function () { generateShot(shot.id) })
    host.appendChild(genBtn)
  }
}

/** 更新顶部多选上下文浮条显隐。 */
function updateMultiBar() {
  var bar = q('multiBar')
  if (!bar) return
  var count = state.selected.length
  bar.hidden = count < 2
  if (count >= 2 && q('multiCount')) q('multiCount').textContent = '已选 ' + count + ' 个'
}

/** 按序号顺序把当前选中的节点依次串成参考链（1 → 2 → 3）。 */
async function chainSelectedShots() {
  var picked = state.shots
    .filter(function (shot) { return isSelected(shot.id) })
    .sort(function (a, b) { return a.seq - b.seq || a.x - b.x })
  if (picked.length < 2) return
  try {
    for (var i = 1; i < picked.length; i += 1) {
      await patchShot(picked[i].id, { refShotId: picked[i - 1].id, refAssetId: '' })
    }
    renderNodes()
    toast('已按顺序串联 ' + picked.length + ' 个节点')
  } catch (error) {
    toast('串联连线失败：' + error.message, true)
  }
}

/** 按 seq 排列镜头卡：顶部给出成片自检概览，点击定位，上下箭头或拖拽调整顺序。 */
function renderStoryboard() {
  var host = q('storyboardStrip')
  var summary = q('storyboardSummary')
  host.textContent = ''
  var items = orderedShots()
  var query = String(state.storyboardQuery || '').trim().toLowerCase()
  if (!items.length) {
    if (summary) summary.hidden = true
    host.appendChild(el('div', 'empty-note', '还没有镜头。在画布上双击或点「＋ 新建节点」开始第一个镜头。'))
    return
  }
  var filtered = query
    ? items.filter(function (s) {
        return (
          nodeName(s).toLowerCase().indexOf(query) >= 0 ||
          String(s.prompt || '').toLowerCase().indexOf(query) >= 0 ||
          String(s.text || '').toLowerCase().indexOf(query) >= 0
        )
      })
    : items
  if (!filtered.length) {
    host.appendChild(el('div', 'empty-note', '没有匹配「' + query + '」的镜头。'))
  }
  var visualTotalSec = 0
  var missingCount = 0
  var linkedAudioMap = {}
  items.forEach(function (shot) {
    if (typeOf(shot) === 'audio' && shot.refShotId) {
      linkedAudioMap[shot.refShotId] = (linkedAudioMap[shot.refShotId] || 0) + Number(shot.duration || 3)
    }
  })
  items.forEach(function (shot) {
    var t = typeOf(shot)
    if (t === 'image' || t === 'video') {
      visualTotalSec += Number(shot.duration || (t === 'video' ? 6 : 3))
      if (!mediaAsset(shot)) missingCount += 1
    }
  })
  if (summary) {
    summary.hidden = false
    summary.textContent =
      '镜头 ' + items.length + ' 个 · 画面总时长约 ' + visualTotalSec + 's' +
      (missingCount ? ' · 缺素材 ' + missingCount + ' 个' : ' · 素材已齐备')
    summary.className = 'story-summary' + (missingCount ? ' has-warn' : '')
  }
  filtered.forEach(function (shot, index) {
    var type = typeOf(shot)
    var info = TYPE_INFO[type] || TYPE_INFO.image
    var card = el('div', 'strip-card' + (isSelected(shot.id) ? ' on' : ''))
    card.dataset.id = shot.id
    card.draggable = true
    card.appendChild(el('span', 'strip-seq', ('0' + (index + 1)).slice(-2)))
    var thumb = el('div', 'strip-thumb')
    var assetId = mediaAsset(shot)
    if (assetId && type !== 'audio') {
      var image = el('img')
      image.src = thumbUrl(assetId)
      image.alt = shotLine(shot)
      image.loading = 'lazy'
      thumb.appendChild(image)
    } else {
      thumb.appendChild(el('span', 'type-chip ' + type, info.short))
    }
    card.appendChild(thumb)
    var main = el('div', 'strip-main')
    main.appendChild(el('div', 'strip-title', shotLine(shot)))
    var bits = [info.label]
    if (type === 'image' || type === 'video' || type === 'audio') {
      bits.push((shot.duration || (type === 'video' ? 6 : 3)) + 's')
    }
    bits.push(STATUS_TEXT[shot.status] || shot.status)
    main.appendChild(el('div', 'strip-sub', bits.join(' · ')))
    var warns = []
    if ((type === 'image' || type === 'video') && !assetId) warns.push('缺素材')
    var audioDur = linkedAudioMap[shot.id] || 0
    var visualDur = Number(shot.duration || (type === 'video' ? 6 : 3))
    if ((type === 'image' || type === 'video') && audioDur > visualDur) {
      warns.push('旁白偏长 +' + (audioDur - visualDur) + 's')
    }
    if (warns.length) {
      main.appendChild(el('div', 'story-warn', warns.join(' · ')))
    }
    card.appendChild(main)
    var actions = el('div', 'strip-actions')
    actions.appendChild(orderButton(shot.id, index, items.length, -1, '↑', '上移'))
    actions.appendChild(orderButton(shot.id, index, items.length, 1, '↓', '下移'))
    card.appendChild(actions)
    card.addEventListener('click', function () {
      selectOnly(shot.id)
      renderDrawer()
    })
    card.addEventListener('dragstart', function (event) {
      state.dragShotId = shot.id
      card.classList.add('dragging')
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', shot.id)
      }
    })
    card.addEventListener('dragend', function () {
      state.dragShotId = ''
      card.classList.remove('dragging')
    })
    card.addEventListener('dragover', function (event) {
      if (!state.dragShotId || state.dragShotId === shot.id) return
      event.preventDefault()
      card.classList.add('drop')
    })
    card.addEventListener('dragleave', function () { card.classList.remove('drop') })
    card.addEventListener('drop', function (event) {
      event.preventDefault()
      card.classList.remove('drop')
      moveShotBefore(state.dragShotId, shot.id)
    })
    host.appendChild(card)
  })
}

function orderButton(id, index, total, delta, label, title) {
  var button = el('button', '', label)
  button.type = 'button'
  button.title = title
  button.disabled = delta < 0 ? index === 0 : index === total - 1
  button.addEventListener('click', function (event) {
    event.stopPropagation()
    moveShotBy(id, delta)
  })
  return button
}

/** 把 movedId 插到 targetId 之前，再提交新的镜头顺序。 */
function moveShotBefore(movedId, targetId) {
  if (!movedId || movedId === targetId) return
  var items = orderedShots()
  var from = -1
  var to = -1
  items.forEach(function (shot, index) {
    if (shot.id === movedId) from = index
    if (shot.id === targetId) to = index
  })
  if (from < 0 || to < 0) return
  var moved = items.splice(from, 1)[0]
  items.splice(to, 0, moved)
  commitOrder(items)
}

function moveShotBy(id, delta) {
  var items = orderedShots()
  var index = -1
  items.forEach(function (shot, position) { if (shot.id === id) index = position })
  var next = index + delta
  if (index < 0 || next < 0 || next >= items.length) return Promise.resolve()
  var moved = items.splice(index, 1)[0]
  items.splice(next, 0, moved)
  return commitOrder(items)
}

/**
 * 本地先按新顺序改写 seq 并重绘，再逐个提交；失败时重新拉取服务端顺序。
 * @param items - 已按目标顺序排好的镜头。
 */
async function commitOrder(items) {
  items.forEach(function (shot, index) { shot.seq = index + 1 })
  renderDrawer()
  try {
    for (var index = 0; index < items.length; index += 1) {
      await api('/canvas-api/shots/update', {
        method: 'POST',
        body: JSON.stringify({ id: items[index].id, seq: items[index].seq }),
      })
    }
    toast('已更新镜头顺序')
  } catch (error) {
    toast(error.message, true)
    if (state.project) await openProject(state.project.id)
  }
}

/** 任务面板只列进行中与失败的任务，其他状态留在节点上看。 */
function renderTasks() {
  var host = q('taskList')
  host.textContent = ''
  var generating = state.shots.filter(function (shot) { return shot.status === 'generating' })
  var failed = state.shots.filter(function (shot) { return shot.status === 'failed' })
  if (q('taskRetryAll')) q('taskRetryAll').hidden = failed.length === 0
  q('taskSummary').textContent = generating.length || failed.length
    ? generating.length + ' 个生成中 · ' + failed.length + ' 个失败'
    : '当前没有进行中的生成任务'
  var items = generating.concat(failed).sort(function (left, right) { return left.seq - right.seq })
  if (!items.length) {
    host.appendChild(el('div', 'empty-note', '生成任务会出现在这里，可以取消或重试。'))
    return
  }
  items.forEach(function (shot) {
    var row = el('div', 'task-row')
    row.dataset.id = shot.id
    row.appendChild(el('span', 'dot ' + shot.status))
    var main = el('div', 'strip-main')
    main.appendChild(el('div', 'strip-title', nodeName(shot) + ' · ' + shotLine(shot)))
    main.appendChild(el('div', 'strip-sub' + (shot.error ? ' errored' : ''), shot.error || (STATUS_TEXT[shot.status] || shot.status)))
    row.appendChild(main)
    var actions = el('div', 'strip-actions')
    var locate = el('button', '', '定位')
    locate.type = 'button'
    locate.addEventListener('click', function () {
      selectOnly(shot.id)
      renderDrawer()
    })
    actions.appendChild(locate)
    if (shot.status === 'generating') {
      var cancel = el('button', '', '取消')
      cancel.type = 'button'
      cancel.addEventListener('click', function () { cancelShot(shot.id) })
      actions.appendChild(cancel)
    } else {
      var retry = el('button', '', '重试')
      retry.type = 'button'
      retry.addEventListener('click', function () { generateShot(shot.id) })
      actions.appendChild(retry)
    }
    row.appendChild(actions)
    host.appendChild(row)
  })
}

/* ---------- 底部提示词条 ---------- */

function composerSummary() {
  var type = state.composer.type
  var ratio = state.composer.ratio === 'auto' ? '自适应' : state.composer.ratio
  if (type === 'image') return ratio + ' · ' + state.composer.count + ' 张'
  if (type === 'video') {
    var durations = videoDurations(null)
    var resolutions = videoResolutions(null)
    var profile = videoProfileOf(null)
    return (profile ? profile.model + ' · ' : '') + (resolutions[resolutions.length - 1] || '1080P') + ' · ' + (durations[0] || 6) + 's'
  }
  if (type === 'audio') {
    var speechCap = state.capability && state.capability.speech
    if (speechCap && speechCap.configured) {
      var sp = speechProfileOf(null)
      return (sp ? sp.model + ' · ' : '') + '语音配音'
    }
    return '未配置语音模型'
  }
  return '文本节点'
}

function renderComposer() {
  var chips = q('composerChips')
  chips.textContent = ''
  state.composer.mentions.forEach(function (id) {
    var shot = shotById(id)
    var chip = el('button', 'chip on', shot ? '@' + nodeName(shot) : '@已删除节点')
    chip.type = 'button'
    chip.title = '点击移除引用'
    chip.addEventListener('click', function (event) {
      event.stopPropagation()
      dropMention(id)
    })
    chips.appendChild(chip)
  })
  var upload = el('button', 'chip', '＋ 上传素材')
  upload.type = 'button'
  upload.addEventListener('click', pickFile)
  chips.appendChild(upload)
  q('composerSummary').textContent = composerSummary()
  q('composerType').value = state.composer.type
  q('composerRatio').value = state.composer.ratio
  q('composerCount').value = String(state.composer.count)
}

/**
 * 按节点显示名解析提示词里的 @ 引用，例如「@图片1 的动作」。
 * @param text - 提示词原文。
 * @returns 按出现顺序去重的节点 id；认不出的名字忽略。
 */
function parseMentions(text) {
  var found = []
  var pattern = /@([^@\s]+)/g
  var match = pattern.exec(String(text || ''))
  while (match) {
    var name = match[1]
    for (var index = 0; index < state.shots.length; index += 1) {
      var shot = state.shots[index]
      if (nodeName(shot) !== name) continue
      if (found.indexOf(shot.id) < 0) found.push(shot.id)
      break
    }
    match = pattern.exec(text)
  }
  return found
}

/** 让引用 chip 与输入框里的 @ 文本保持一致：删词即取消引用，手打 @图片1 也算引用。 */
function syncComposerMentions() {
  var next = parseMentions(q('composerInput').value)
  var current = state.composer.mentions
  var same = next.length === current.length && next.every(function (id, index) { return id === current[index] })
  if (same) return
  state.composer.mentions = next
  renderComposer()
}

/**
 * 移除一条引用，并删掉提示词里对应的 @ 名字。
 * @param id - 要取消引用的节点标识。
 */
function dropMention(id) {
  var shot = shotById(id)
  state.composer.mentions = state.composer.mentions.filter(function (row) { return row !== id })
  if (shot) {
    var input = q('composerInput')
    var token = new RegExp('@' + nodeName(shot) + '\\s?', 'g')
    input.value = input.value.replace(token, '')
  }
  renderComposer()
}

/** @ 引用菜单：列出可以引用的节点，点选后写入提示词。 */
function openMentionMenu() {
  var menu = q('menu')
  menu.textContent = ''
  var candidates = state.shots.filter(function (shot) {
    return shot.type !== 'note' && shot.type !== 'table'
  })
  if (!candidates.length) {
    menuItem(menu, '画布还没有可引用的节点', function () {
      toast('先在画布上建一个图片、视频或文本节点')
    }, { tail: '空', pending: true })
  }
  candidates.forEach(function (shot) {
    menuItem(menu, nodeName(shot), function () { insertMention(shot) })
  })
  var composer = q('composer').getBoundingClientRect()
  var viewRect = q('viewport').getBoundingClientRect()
  placeMenu(menu, composer.left - viewRect.left + 12, Math.max(composer.top - viewRect.top - 240, 8))
}

function insertMention(shot) {
  var input = q('composerInput')
  var prefix = input.value && !/\s$/.test(input.value) ? ' ' : ''
  input.value = input.value + prefix + '@' + nodeName(shot) + ' '
  syncComposerMentions()
  input.focus()
}

async function sendComposer() {
  var input = q('composerInput')
  var text = input.value.trim()
  if (!text) {
    toast('先写点提示词', true)
    return
  }
  if (!state.project) {
    toast('请先新建项目', true)
    return
  }
  var type = state.composer.type
  var rect = q('viewport').getBoundingClientRect()
  var point = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 3)
  var refAssetIds = []
  var mentionIds = parseMentions(text)
  mentionIds.forEach(function (id) {
    var shot = shotById(id)
    if (!shot) return
    var assetId = shot.assetIds[shot.assetIds.length - 1] || shot.refAssetIds[0]
    if (assetId) refAssetIds.push(assetId)
  })
  var shot = await createNodeAt(type, point.x - NODE_WIDTH / 2, point.y, {
    prompt: type === 'text' ? '' : text,
    text: type === 'text' ? text : '',
    params: {
      ratio: state.composer.ratio,
      count: state.composer.count,
      resolution: type === 'image' ? '' : '1080P',
      mentions: mentionIds,
    },
    refAssetIds: refAssetIds,
    refShotId: mentionIds.length === 1 ? mentionIds[0] : '',
  })
  if (!shot) return
  input.value = ''
  state.composer.mentions = []
  renderComposer()
  if (isGenerative(shot)) {
    await generateShot(shot.id)
  } else {
    toast('已创建' + TYPE_INFO[type].label + '节点')
  }
}

/* ---------- 顶栏菜单与小地图 ---------- */

function closeHeaderMenus() {
  if (q('projectMenu')) q('projectMenu').hidden = true
  if (q('moreMenu')) q('moreMenu').hidden = true
  if (q('projectMenuBtn')) q('projectMenuBtn').setAttribute('aria-expanded', 'false')
  if (q('moreMenuBtn')) q('moreMenuBtn').setAttribute('aria-expanded', 'false')
}

function toggleHeaderMenu(btnId, menuId) {
  var menu = q(menuId)
  var btn = q(btnId)
  if (!menu || !btn) return
  var opening = menu.hidden
  closeHeaderMenus()
  menu.hidden = !opening
  btn.setAttribute('aria-expanded', opening ? 'true' : 'false')
}

function minimapBounds() {
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  state.shots.forEach(function (shot) {
    minX = Math.min(minX, shot.x)
    minY = Math.min(minY, shot.y)
    maxX = Math.max(maxX, shot.x + NODE_WIDTH)
    maxY = Math.max(maxY, shot.y + nodeHeight(shot))
  })
  if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 1200, maxY: 800, scale: 0.1 }
  var pad = 260
  minX -= pad; minY -= pad; maxX += pad; maxY += pad
  var w = Math.max(maxX - minX, 400)
  var h = Math.max(maxY - minY, 260)
  var scale = Math.min(144 / w, 90 / h)
  return { minX: minX, minY: minY, maxX: maxX, maxY: maxY, scale: scale }
}

function renderMinimap() {
  var svg = q('minimap')
  if (!svg) return
  var cw = 144
  var ch = 90
  svg.textContent = ''
  var b = minimapBounds()
  var isLight = document.documentElement.getAttribute('data-theme') === 'light'
  var offX = (cw - (b.maxX - b.minX) * b.scale) / 2
  var offY = (ch - (b.maxY - b.minY) * b.scale) / 2
  var ns = 'http://www.w3.org/2000/svg'
  state.shots.forEach(function (shot) {
    var box = document.createElementNS(ns, 'rect')
    box.setAttribute('x', String(offX + (shot.x - b.minX) * b.scale))
    box.setAttribute('y', String(offY + (shot.y - b.minY) * b.scale))
    box.setAttribute('width', String(Math.max(4, NODE_WIDTH * b.scale)))
    box.setAttribute('height', String(Math.max(3, nodeHeight(shot) * b.scale)))
    box.setAttribute('rx', '1.5')
    var fill = isLight ? 'rgba(28,25,23,0.28)' : 'rgba(242,240,236,0.28)'
    if (isSelected(shot.id)) fill = isLight ? '#1f4e46' : '#7eb5a6'
    else if (shot.status === 'ready') fill = isLight ? '#25604d' : '#65a888'
    else if (shot.status === 'generating') fill = '#d49a3a'
    else if (shot.status === 'failed') fill = '#c95c5c'
    box.setAttribute('fill', fill)
    svg.appendChild(box)
  })
  var rect = q('viewport').getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) {
    var vp = document.createElementNS(ns, 'rect')
    vp.setAttribute('x', String(offX + (-state.panX / state.zoom - b.minX) * b.scale))
    vp.setAttribute('y', String(offY + (-state.panY / state.zoom - b.minY) * b.scale))
    vp.setAttribute('width', String((rect.width / state.zoom) * b.scale))
    vp.setAttribute('height', String((rect.height / state.zoom) * b.scale))
    vp.setAttribute('fill', isLight ? 'rgba(31,78,70,0.08)' : 'rgba(126,181,166,0.09)')
    vp.setAttribute('stroke', isLight ? '#1f4e46' : '#7eb5a6')
    vp.setAttribute('stroke-width', '1.2')
    svg.appendChild(vp)
  }
}

async function retryAllFailedShots() {
  var failed = state.shots.filter(function (s) { return s.status === 'failed' && isGenerative(s) })
  if (!failed.length) {
    toast('当前没有失败的生成节点')
    return
  }
  var queued = 0
  for (var i = 0; i < failed.length; i += 1) {
    if (await generateShot(failed[i].id)) queued += 1
  }
  toast('已重新排队 ' + queued + ' 个失败节点')
}

/* ---------- 项目 JSON 完整备份导出 / 导入 ---------- */

function exportProjectJsonBackup() {
  if (!state.project) {
    toast('请先打开一个项目', true)
    return
  }
  var payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    project: { title: state.project.title, ratio: state.project.ratio || '16:9' },
    shots: orderedShots().map(function (s) {
      return {
        oldId: s.id,
        seq: s.seq,
        type: s.type,
        x: s.x,
        y: s.y,
        prompt: s.prompt || '',
        negativePrompt: s.negativePrompt || '',
        text: s.text || '',
        duration: s.duration,
        size: s.size || '',
        params: s.params || {},
        refOldId: s.refShotId || '',
      }
    }),
  }
  downloadText(JSON.stringify(payload, null, 2), safeFileName(state.project.title) + '-backup.json')
  toast('已导出项目备份 JSON')
}

async function importProjectJsonFile(file) {
  if (!file) return
  try {
    var text = await file.text()
    var data = JSON.parse(text)
    if (!data || !Array.isArray(data.shots)) throw new Error('无效的项目备份 JSON')
    var title = (data.project && data.project.title ? data.project.title : '导入项目') + '（导入）'
    var created = await api('/canvas-api/projects', { method: 'POST', body: JSON.stringify({ title: title }) })
    var projectId = created.project.id
    var idMap = {}
    for (var i = 0; i < data.shots.length; i += 1) {
      var spec = data.shots[i]
      var shotRes = await api('/canvas-api/shots', {
        method: 'POST',
        body: JSON.stringify({
          projectId: projectId,
          type: spec.type || 'image',
          x: Number(spec.x) || 100 + i * 320,
          y: Number(spec.y) || 100,
          prompt: spec.prompt || '',
          text: spec.text || '',
          size: spec.size || '',
          params: spec.params || {},
        }),
      })
      var newShot = shotRes.shot
      idMap[spec.oldId] = newShot.id
      var extra = {}
      if (spec.duration) extra.duration = spec.duration
      if (spec.negativePrompt) extra.negativePrompt = spec.negativePrompt
      if (spec.seq) extra.seq = spec.seq
      if (Object.keys(extra).length) await patchShot(newShot.id, extra)
    }
    for (var j = 0; j < data.shots.length; j += 1) {
      var row = data.shots[j]
      if (row.refOldId && idMap[row.oldId] && idMap[row.refOldId]) {
        await api('/canvas-api/shots/update', {
          method: 'POST',
          body: JSON.stringify({ id: idMap[row.oldId], refShotId: idMap[row.refOldId] }),
        })
      }
    }
    await refreshProjects()
    await openProject(projectId)
    toast('已导入项目（' + data.shots.length + ' 个节点）')
  } catch (error) {
    toast('导入失败：' + error.message, true)
  } finally {
    if (q('importJsonInput')) q('importJsonInput').value = ''
  }
}

/* ---------- 绑定 ---------- */

function bind() {
  if (q('projectMenuBtn')) {
    q('projectMenuBtn').addEventListener('click', function (event) {
      event.stopPropagation()
      toggleHeaderMenu('projectMenuBtn', 'projectMenu')
    })
  }
  if (q('moreMenuBtn')) {
    q('moreMenuBtn').addEventListener('click', function (event) {
      event.stopPropagation()
      toggleHeaderMenu('moreMenuBtn', 'moreMenu')
    })
  }
  if (q('styleLockBtn')) q('styleLockBtn').addEventListener('click', function () {
    closeHeaderMenus()
    openStyleLockModal()
  })
  if (q('subjectLibraryBtn')) q('subjectLibraryBtn').addEventListener('click', function () {
    closeHeaderMenus()
    openSubjectLibrary()
  })
  if (q('subjectLibraryClose')) q('subjectLibraryClose').addEventListener('click', function () {
    q('subjectLibraryModal').hidden = true
  })
  if (q('styleCloseBtn')) q('styleCloseBtn').addEventListener('click', function () { q('styleLockModal').hidden = true })
  if (q('styleClearBtn')) q('styleClearBtn').addEventListener('click', function () {
    q('stylePrefixInput').value = ''
    q('styleNegInput').value = ''
    saveStyleLock({ prefix: '', negative: '' })
    toast('已清空项目风格锁')
  })
  if (q('styleSaveBtn')) q('styleSaveBtn').addEventListener('click', function () {
    saveStyleLock({ prefix: q('stylePrefixInput').value.trim(), negative: q('styleNegInput').value.trim() })
    q('styleLockModal').hidden = true
    toast('已保存项目风格锁')
  })
  if (q('styleApplyAllBtn')) q('styleApplyAllBtn').addEventListener('click', applyStyleLockToAll)
  if (q('exportSrtBtn')) q('exportSrtBtn').addEventListener('click', function () {
    closeHeaderMenus()
    exportSrtSubtitles()
  })
  if (q('syncKbBtn')) q('syncKbBtn').addEventListener('click', async function () {
    closeHeaderMenus()
    if (!state.project) return toast('请先打开一个项目', true)
    try {
      var res = await api('/canvas-api/projects/sync-kb', {
        method: 'POST',
        body: JSON.stringify({ id: state.project.id }),
      })
      toast((res.replaced ? '已更新' : '已沉淀') + '知识库文档「' + (res.title || '分镜归档') + '」')
    } catch (error) {
      toast('沉淀到知识库失败：' + error.message, true)
    }
  })
  if (q('timelineSrt')) q('timelineSrt').addEventListener('click', exportSrtSubtitles)
  if (q('timelineGenAudio')) q('timelineGenAudio').addEventListener('click', generateAllAudios)
  if (q('retryAllFailed')) q('retryAllFailed').addEventListener('click', function () {
    closeHeaderMenus()
    retryAllFailedShots()
  })
  if (q('taskRetryAll')) q('taskRetryAll').addEventListener('click', retryAllFailedShots)
  if (q('planAddRow')) q('planAddRow').addEventListener('click', function () {
    state.plan.shots.push({ type: 'image', prompt: '', duration: 3, narration: '', ref: 0 })
    renderPlan()
  })
  if (q('exportProjectJson')) q('exportProjectJson').addEventListener('click', function () {
    closeHeaderMenus()
    exportProjectJsonBackup()
  })
  if (q('importProjectJson')) q('importProjectJson').addEventListener('click', function () {
    closeHeaderMenus()
    if (q('importJsonInput')) q('importJsonInput').click()
  })
  if (q('importJsonInput')) q('importJsonInput').addEventListener('change', function (event) {
    var file = event.target.files && event.target.files[0]
    if (file) importProjectJsonFile(file)
  })
  if (q('timelineBtn')) q('timelineBtn').addEventListener('click', openTimelineModal)
  if (q('timelineClose')) q('timelineClose').addEventListener('click', function () { q('timelineModal').hidden = true })
  if (q('timelineAnimatic')) q('timelineAnimatic').addEventListener('click', function () {
    q('timelineModal').hidden = true
    openAnimatic()
  })
  if (q('timelineExport')) q('timelineExport').addEventListener('click', function () {
    q('timelineModal').hidden = true
    exportFilm()
  })
  if (q('directorBtn')) q('directorBtn').addEventListener('click', openDirectorModal)
  if (q('directorClose')) q('directorClose').addEventListener('click', function () { q('directorModal').hidden = true })
  if (q('directorSubject')) q('directorSubject').addEventListener('input', updateDirectorPreview)
  if (q('directorApplySelected')) q('directorApplySelected').addEventListener('click', applyDirectorToSelected)
  if (q('directorCreateImage')) q('directorCreateImage').addEventListener('click', function () { createNodeFromDirector('image') })
  if (q('directorCreateVideo')) q('directorCreateVideo').addEventListener('click', function () { createNodeFromDirector('video') })
  if (q('animaticMute')) q('animaticMute').addEventListener('click', function () {
    state.animatic.muted = !state.animatic.muted
    renderAnimaticFrame()
  })
  if (q('multiCollage')) q('multiCollage').addEventListener('click', collageSelectedShots)
  if (q('storyboardSearch')) q('storyboardSearch').addEventListener('input', function (event) {
    state.storyboardQuery = event.target.value || ''
    renderStoryboard()
  })
  if (q('exportFilmBtn')) q('exportFilmBtn').addEventListener('click', exportFilm)
  if (q('animaticBtn')) q('animaticBtn').addEventListener('click', openAnimatic)
  if (q('animaticClose')) q('animaticClose').addEventListener('click', closeAnimatic)
  if (q('animaticPrev')) q('animaticPrev').addEventListener('click', function () {
    state.animatic.index = Math.max(0, state.animatic.index - 1)
    renderAnimaticFrame()
  })
  if (q('animaticNext')) q('animaticNext').addEventListener('click', function () {
    state.animatic.index = Math.min(state.animatic.items.length - 1, state.animatic.index + 1)
    renderAnimaticFrame()
  })
  if (q('animaticToggle')) q('animaticToggle').addEventListener('click', function () {
    if (!state.animatic.playing && state.animatic.index + 1 >= state.animatic.items.length) {
      state.animatic.index = 0
    }
    state.animatic.playing = !state.animatic.playing
    renderAnimaticFrame()
  })
  if (q('animaticExport')) q('animaticExport').addEventListener('click', function () {
    closeAnimatic()
    exportFilm()
  })
  if (q('edgeDeleteBtn')) {
    q('edgeDeleteBtn').addEventListener('click', function (event) {
      event.stopPropagation()
      var targetId = state.hoveredEdgeTargetId
      if (!targetId) return
      hideEdgeDelete()
      patchShot(targetId, { refShotId: '' }).then(function () {
        renderNodes()
        toast('已断开参考连线')
      })
    })
    q('edgeDeleteBtn').addEventListener('mouseleave', hideEdgeDelete)
  }
  if (q('multiChain')) q('multiChain').addEventListener('click', chainSelectedShots)
  if (q('multiAlignLeft')) q('multiAlignLeft').addEventListener('click', function () { alignSelection('left') })
  if (q('multiAlignTop')) q('multiAlignTop').addEventListener('click', function () { alignSelection('top') })
  if (q('multiSpreadX')) q('multiSpreadX').addEventListener('click', function () { alignSelection('spreadX') })
  if (q('multiGenerate')) q('multiGenerate').addEventListener('click', generateSelected)
  if (q('multiDelete')) q('multiDelete').addEventListener('click', function () { deleteShots(state.selected.slice()) })
  if (q('zoomLabel')) {
    q('zoomLabel').addEventListener('click', function (event) {
      event.stopPropagation()
      if (q('zoomMenu')) q('zoomMenu').hidden = !q('zoomMenu').hidden
    })
  }
  if (q('zoomMenu')) {
    Array.prototype.forEach.call(q('zoomMenu').querySelectorAll('button'), function (btn) {
      btn.addEventListener('click', function () {
        var val = btn.getAttribute('data-zoom')
        q('zoomMenu').hidden = true
        if (val === 'fit') return fitView()
        if (val === 'selection') return zoomToSelection()
        var targetZoom = Number(val)
        if (!targetZoom) return
        var rect = q('viewport').getBoundingClientRect()
        zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, targetZoom / state.zoom)
      })
    })
  }
  if (q('minimap')) {
    var panFromMap = function (clientX, clientY) {
      var rect = q('minimap').getBoundingClientRect()
      var b = minimapBounds()
      var offX = (144 - (b.maxX - b.minX) * b.scale) / 2
      var offY = (90 - (b.maxY - b.minY) * b.scale) / 2
      var wx = (clientX - rect.left - offX) / b.scale + b.minX
      var wy = (clientY - rect.top - offY) / b.scale + b.minY
      var view = q('viewport').getBoundingClientRect()
      state.panX = view.width / 2 - wx * state.zoom
      state.panY = view.height / 2 - wy * state.zoom
      applyTransform()
    }
    q('minimap').addEventListener('mousedown', function (event) {
      event.stopPropagation()
      panFromMap(event.clientX, event.clientY)
      function move(moveEvent) { panFromMap(moveEvent.clientX, moveEvent.clientY) }
      function up() {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    })
  }
  q('projectSelect').addEventListener('change', function (event) {
    if (event.target.value) openProject(event.target.value)
  })
  q('newProject').addEventListener('click', function () { closeHeaderMenus(); createProject() })
  q('renameProject').addEventListener('click', async function () {
    if (!state.project) return
    var title = await askTitle('重命名项目', state.project.title)
    if (title === null) return
    try {
      var payload = await api('/canvas-api/projects/rename', {
        method: 'POST',
        body: JSON.stringify({ id: state.project.id, title: title }),
      })
      state.project = payload.project
      await refreshProjects()
    } catch (error) {
      toast(error.message, true)
    }
  })
  q('deleteProject').addEventListener('click', async function () {
    if (!state.project) return
    if (!window.confirm('删除项目「' + state.project.title + '」及其全部节点？')) return
    try {
      await api('/canvas-api/projects?id=' + encodeURIComponent(state.project.id), { method: 'DELETE' })
      state.project = null
      state.shots = []
      state.selected = []
      await refreshProjects()
      if (state.projects.length) await openProject(state.projects[0].id)
      else {
        renderNodes()
        renderEmpty()
      }
    } catch (error) {
      toast(error.message, true)
    }
  })
  q('addShot').addEventListener('click', addShotAtRight)
  if (q('openTemplates')) q('openTemplates').addEventListener('click', openTemplateModal)
  if (q('templateClose')) q('templateClose').addEventListener('click', function () { q('templateModal').hidden = true })
  if (q('retouchCancel')) q('retouchCancel').addEventListener('click', closeRetouchModal)
  if (q('retouchApply')) q('retouchApply').addEventListener('click', applyRetouch)
  if (q('renderCancelBtn')) q('renderCancelBtn').addEventListener('click', cancelExportFilm)
  q('insertAsset').addEventListener('click', function () { openPicker(state.pickerKind) })
  q('generateSelected').addEventListener('click', generateSelected)
  q('generateAll').addEventListener('click', generateAll)
  if (q('autoLayout')) q('autoLayout').addEventListener('click', autoLayout)
  if (q('tokenStatsBtn')) q('tokenStatsBtn').addEventListener('click', async function () {
    closeHeaderMenus()
    try {
      var res = await api('/canvas-api/token-stats')
      var st = (res && res.stats) || {}
      toast(
        '省 Token 战绩：压缩 ' + (st.compressedChars || 0) + ' 字符（约 ' + (st.savedPromptTokens || 0) +
        ' tokens）· 语义缓存命中 ' + (st.llmCacheHits || 0) + ' 次 · 生成缓存命中 ' + (st.genCacheHits || 0) + ' 次',
      )
    } catch (error) {
      toast('读取省 Token 统计失败：' + error.message, true)
    }
  })
  q('refreshStatus').addEventListener('click', function () {
    pollProject()
    toast('已重新拉取生成状态')
  })
  q('deleteSelected').addEventListener('click', function () { deleteShots(state.selected.slice()) })
  q('fitView').addEventListener('click', fitView)
  q('toggleDrawer').addEventListener('click', function () { setDrawer(q('drawer').hidden) })
  q('aiPlan').addEventListener('click', openPlan)
  q('planClose').addEventListener('click', closePlan)
  q('planRun').addEventListener('click', runPlan)
  q('planCreate').addEventListener('click', createPlanShots)
  q('critiqueClose').addEventListener('click', closeCritique)
  q('critiqueApply').addEventListener('click', applyCritique)
  Array.prototype.forEach.call(q('planCount').querySelectorAll('button'), function (button) {
    button.addEventListener('click', function () {
      state.plan.count = Number(button.getAttribute('data-count')) || 5
      Array.prototype.forEach.call(q('planCount').querySelectorAll('button'), function (other) {
        other.classList.toggle('on', other === button)
      })
    })
  })
  q('drawerClose').addEventListener('click', function () { setDrawer(false) })
  Array.prototype.forEach.call(q('drawerTabs').querySelectorAll('button'), function (button) {
    button.addEventListener('click', function () { setDrawerPane(button.dataset.pane) })
  })
  q('zoomIn').addEventListener('click', function () {
    var rect = q('viewport').getBoundingClientRect()
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1.15)
  })
  q('zoomOut').addEventListener('click', function () {
    var rect = q('viewport').getBoundingClientRect()
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1 / 1.15)
  })

  q('pickerClose').addEventListener('click', function () { q('pickerModal').hidden = true })
  q('previewClose').addEventListener('click', function () { q('previewModal').hidden = true })
  var pickerTimer = 0
  q('pickerSearch').addEventListener('input', function (event) {
    var keyword = event.target.value.trim()
    window.clearTimeout(pickerTimer)
    pickerTimer = window.setTimeout(function () { loadPicker(keyword) }, 300)
  })
  Array.prototype.forEach.call(q('pickerTabs').querySelectorAll('button'), function (button) {
    button.addEventListener('click', function () {
      state.pickerKind = button.dataset.kind
      renderPickerTabs()
      loadPicker(q('pickerSearch').value.trim())
    })
  })
  q('previewModal').addEventListener('click', function (event) {
    if (event.target === q('previewModal')) q('previewModal').hidden = true
  })

  q('composerType').addEventListener('change', function (event) {
    state.composer.type = event.target.value
    renderComposer()
  })
  q('composerRatio').addEventListener('change', function (event) {
    state.composer.ratio = event.target.value
    renderComposer()
  })
  q('composerCount').addEventListener('change', function (event) {
    state.composer.count = Number(event.target.value)
    renderComposer()
  })
  q('composerSend').addEventListener('click', sendComposer)
  q('composerRef').addEventListener('click', openMentionMenu)
  q('renderClose').addEventListener('click', function () { q('renderModal').hidden = true })
  q('renderStart').addEventListener('click', startExportFilm)
  q('renderBgmVolume').addEventListener('input', function () {
    q('renderBgmVolText').textContent = String(q('renderBgmVolume').value || 20) + '%'
  })
  q('composerUpload').addEventListener('click', pickFile)
  q('composerInput').addEventListener('keydown', function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      sendComposer()
    }
  })
  q('composerInput').addEventListener('input', function (event) {
    syncComposerMentions()
    if (event.target.value.slice(-1) === '@') openMentionMenu()
  })
  q('fileInput').addEventListener('change', function (event) {
    var file = event.target.files && event.target.files[0]
    if (file) uploadFile(file)
  })

  var composerBox = q('composer')
  var composerInput = q('composerInput')
  function expandComposer() {
    if (!composerBox) return
    composerBox.classList.remove('compact')
    if (composerInput) composerInput.rows = 2
  }
  function maybeCollapseComposer() {
    if (!composerBox || !composerInput) return
    if (composerInput.value.trim() || state.composer.mentions.length) return
    composerBox.classList.add('compact')
    composerInput.rows = 1
  }
  if (composerInput) {
    composerInput.addEventListener('focus', expandComposer)
    composerInput.addEventListener('blur', function () {
      window.setTimeout(function () {
        if (composerBox && !composerBox.contains(document.activeElement)) maybeCollapseComposer()
      }, 120)
    })
  }
  if (composerBox) {
    composerBox.addEventListener('mousedown', expandComposer)
  }

  document.addEventListener('mousedown', function (event) {
    var target = event.target
    if (q('projectMenu') && !q('projectMenu').hidden && !q('projectMenu').contains(target) && target !== q('projectMenuBtn')) {
      closeHeaderMenus()
    }
    if (q('moreMenu') && !q('moreMenu').hidden && !q('moreMenu').contains(target) && target !== q('moreMenuBtn')) {
      closeHeaderMenus()
    }
    if (q('zoomMenu') && !q('zoomMenu').hidden && !q('zoomMenu').contains(target) && target !== q('zoomLabel')) {
      q('zoomMenu').hidden = true
    }
    if (q('menu').hidden && q('newMenu').hidden) return
    if (q('menu').contains(target) || q('newMenu').contains(target)) return
    closeMenu()
  })

  window.addEventListener('keydown', function (event) {
    var editing = document.activeElement
    if (editing && (editing.tagName === 'TEXTAREA' || editing.tagName === 'INPUT')) return
    if (event.code === 'Space' && !event.repeat) {
      state.spacePan = true
      q('viewport').classList.add('panning')
      return
    }
    if (!q('titleModal').hidden || !q('pickerModal').hidden || !q('previewModal').hidden) return
    if (event.key === 'Escape') {
      closeHeaderMenus()
      if (q('zoomMenu')) q('zoomMenu').hidden = true
      closeMenu()
      if (q('styleLockModal') && !q('styleLockModal').hidden) {
        q('styleLockModal').hidden = true
        return
      }
      if (q('subjectLibraryModal') && !q('subjectLibraryModal').hidden) {
        q('subjectLibraryModal').hidden = true
        return
      }
      if (q('timelineModal') && !q('timelineModal').hidden) {
        q('timelineModal').hidden = true
        return
      }
      if (q('directorModal') && !q('directorModal').hidden) {
        q('directorModal').hidden = true
        return
      }
      if (q('animaticModal') && !q('animaticModal').hidden) {
        closeAnimatic()
        return
      }
      if (q('retouchModal') && !q('retouchModal').hidden) {
        closeRetouchModal()
        return
      }
      if (q('templateModal') && !q('templateModal').hidden) {
        q('templateModal').hidden = true
        return
      }
      if (!q('renderModal').hidden) {
        q('renderModal').hidden = true
        return
      }
      if (!q('critiqueModal').hidden) {
        closeCritique()
        return
      }
      if (!q('planModal').hidden) {
        closePlan()
        return
      }
      if (!q('drawer').hidden) {
        setDrawer(false)
        return
      }
      clearSelection()
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && state.selected.length) {
      event.preventDefault()
      deleteShots(state.selected.slice())
      return
    }
    if (event.shiftKey && (event.key === '@' || event.key === '2')) {
      event.preventDefault()
      zoomToSelection()
      return
    }
    if (event.key === 'f' || event.key === 'F') {
      fitView()
      return
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === 'c' || event.key === 'C') && state.selected.length) {
      state.clipboard = state.selected.map(shotById).filter(Boolean).map(function (s) {
        return {
          type: s.type, x: s.x, y: s.y, prompt: s.prompt || '', text: s.text || '',
          negativePrompt: s.negativePrompt || '', size: s.size || '', duration: s.duration,
          params: s.params ? JSON.parse(JSON.stringify(s.params)) : {},
        }
      })
      toast('已复制 ' + state.clipboard.length + ' 个节点')
      return
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === 'v' || event.key === 'V') && state.clipboard && state.clipboard.length) {
      if (!state.project) return
      event.preventDefault()
      ;(async function () {
        var ids = []
        for (var k = 0; k < state.clipboard.length; k += 1) {
          var item = state.clipboard[k]
          var created = await createNodeAt(item.type, item.x + 48, item.y + 48, {
            prompt: item.prompt, text: item.text, params: item.params,
          })
          if (created) {
            if (item.duration || item.negativePrompt) {
              await patchShot(created.id, { duration: item.duration, negativePrompt: item.negativePrompt })
            }
            ids.push(created.id)
          }
        }
        state.selected = ids
        renderNodes()
        toast('已粘贴 ' + ids.length + ' 个节点')
      })()
      return
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === 'd' || event.key === 'D')) {
      event.preventDefault()
      state.selected.slice().forEach(function (id) { duplicateShot(id) })
      return
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'z' || event.key === 'Z')) {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
      return
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'y' || event.key === 'Y')) {
      event.preventDefault()
      redo()
      return
    }
    if (
      state.selected.length &&
      (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      event.preventDefault()
      var step = event.shiftKey ? 1 : 10
      var dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
      var dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
      var movedItems = []
      state.selected.forEach(function (id) {
        var row = shotById(id)
        var node = document.querySelector('.node[data-id="' + id + '"]')
        if (!row || !node) return
        row.x += dx
        row.y += dy
        node.style.left = row.x + 'px'
        node.style.top = row.y + 'px'
        movedItems.push({ id: row.id, x: row.x, y: row.y })
      })
      renderLinks()
      window.clearTimeout(state.nudgeTimer)
      state.nudgeTimer = window.setTimeout(function () {
        if (movedItems.length) {
          api('/canvas-api/shots/positions', { method: 'POST', body: JSON.stringify({ items: movedItems }) }).catch(function () {})
        }
      }, 250)
      return
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === 'a' || event.key === 'A')) {
      event.preventDefault()
      state.selected = state.shots.map(function (row) { return row.id })
      renderSelection()
    }
  })
  window.addEventListener('keyup', function (event) {
    if (event.code === 'Space') {
      state.spacePan = false
      q('viewport').classList.remove('panning')
    }
  })
}

async function boot() {
  initTheme()
  bind()
  bindViewport()
  applyTransform()
  renderComposer()
  await refreshProjects()
  if (state.projects.length) await openProject(state.projects[0].id)
  else renderEmpty()
}

boot()
