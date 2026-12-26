/* ---------- 轮询：生成中节点的结果回流（指数退避） ---------- */

function queueNextPoll(delayMs) {
  window.clearTimeout(state.pollTimer)
  state.pollTimer = window.setTimeout(function () {
    state.pollTimer = 0
    if (!document.hidden) pollProject()
    else queueNextPoll(delayMs)
  }, delayMs)
}

function schedulePolling() {
  var generating = state.shots.some(function (shot) { return shot.status === 'generating' })
  if (generating && !state.pollTimer) {
    state.pollFails = 0
    queueNextPoll(1800)
  }
  if (!generating && state.pollTimer) {
    window.clearTimeout(state.pollTimer)
    state.pollTimer = 0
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
    state.pollFails = 0
    state.shots = bundle.shots.map(normalizeShot)
    if (bundle.capability) {
      state.capability = bundle.capability
      renderCapability()
    }
    var editing = document.activeElement
    var typing = editing && (editing.tagName === 'TEXTAREA' || editing.tagName === 'INPUT')
    if (typing) syncNodes()
    else renderNodes()
    if (!bundle.shots.some(function (shot) { return shot.status === 'generating' })) {
      window.clearTimeout(state.pollTimer)
      state.pollTimer = 0
      refreshProjects()
    } else {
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
  state.drawerPane = pane === 'tasks' ? 'tasks' : 'storyboard'
  q('storyboardPane').hidden = state.drawerPane !== 'storyboard'
  q('tasksPane').hidden = state.drawerPane !== 'tasks'
  Array.prototype.forEach.call(q('drawerTabs').querySelectorAll('button'), function (button) {
    button.classList.toggle('on', button.dataset.pane === state.drawerPane)
  })
  renderDrawer()
}

function renderDrawer() {
  if (q('drawer').hidden) return
  if (state.drawerPane === 'tasks') renderTasks()
  else renderStoryboard()
}

/** 按 seq 排列镜头卡：顶部给出成片自检概览，点击定位，上下箭头或拖拽调整顺序。 */
function renderStoryboard() {
  var host = q('storyboardStrip')
  var summary = q('storyboardSummary')
  host.textContent = ''
  var items = orderedShots()
  if (!items.length) {
    if (summary) summary.hidden = true
    host.appendChild(el('div', 'empty-note', '还没有镜头。在画布上双击或点「＋ 新建节点」开始第一个镜头。'))
    return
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
  items.forEach(function (shot, index) {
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
      image.src = assetUrl(assetId)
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
  if (index < 0 || next < 0 || next >= items.length) return
  var moved = items.splice(index, 1)[0]
  items.splice(next, 0, moved)
  commitOrder(items)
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

/* ---------- 绑定 ---------- */

function bind() {
  q('projectSelect').addEventListener('change', function (event) {
    if (event.target.value) openProject(event.target.value)
  })
  q('newProject').addEventListener('click', createProject)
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
  q('autoLayout').addEventListener('click', autoLayout)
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

  document.addEventListener('mousedown', function (event) {
    if (q('menu').hidden && q('newMenu').hidden) return
    var target = event.target
    if (q('menu').contains(target) || q('newMenu').contains(target)) return
    closeMenu()
  })

  window.addEventListener('keydown', function (event) {
    var editing = document.activeElement
    if (editing && (editing.tagName === 'TEXTAREA' || editing.tagName === 'INPUT')) return
    if (!q('titleModal').hidden || !q('pickerModal').hidden || !q('previewModal').hidden) return
    if (event.key === 'Escape') {
      closeMenu()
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
    if (event.key === 'f' || event.key === 'F') {
      fitView()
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
    if ((event.ctrlKey || event.metaKey) && (event.key === 'a' || event.key === 'A')) {
      event.preventDefault()
      state.selected = state.shots.map(function (row) { return row.id })
      renderSelection()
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
