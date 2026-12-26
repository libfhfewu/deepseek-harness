/* ---------- 拖拽：节点 / 框选 / 连线 ---------- */

/** 拖动时与其他节点对齐的判定阈值（世界坐标像素）。 */
var SNAP_GAP = 6

/**
 * 找出一组自身边缘与目标边缘中最近的一对吸附点。
 * @param own - 拖动中的节点自身的三条对齐线。
 * @param targets - 其它节点的对齐线。
 * @returns 需要施加的位移与参考线位置；没有可吸附对象时为 null。
 */
function nearestSnap(own, targets) {
  var best = null
  own.forEach(function (value) {
    targets.forEach(function (target) {
      var diff = target - value
      if (Math.abs(diff) > SNAP_GAP) return
      if (best && Math.abs(best.diff) <= Math.abs(diff)) return
      best = { diff: diff, line: target }
    })
  })
  return best
}

/** 显示对齐参考线：竖直落在世界横坐标上，水平落在世界纵坐标上。 */
function renderGuides(guides) {
  var host = q('guides')
  host.textContent = ''
  if (!guides) return
  if (guides.x !== null) {
    var vertical = el('div', 'guide-v')
    vertical.style.left = guides.x + 'px'
    host.appendChild(vertical)
  }
  if (guides.y !== null) {
    var horizontal = el('div', 'guide-h')
    horizontal.style.top = guides.y + 'px'
    host.appendChild(horizontal)
  }
}

/**
 * 把拖动位移吸附到其它节点的左中右与上中下对齐位置。
 * @param shot - 拖动中的主节点。
 * @param origin - 主节点按下时的坐标，避免用位移后的值反复累加。
 * @param dx - 本轮未吸附的横向位移。
 * @param dy - 本轮未吸附的纵向位移。
 * @param ids - 本次一起移动的节点；它们不参与吸附目标。
 * @returns 吸附后的位移与命中的参考线。
 */
function snapDrag(shot, origin, dx, dy, ids) {
  var xs = []
  var ys = []
  state.shots.forEach(function (other) {
    if (ids.indexOf(other.id) >= 0) return
    var height = nodeHeight(other)
    xs.push(other.x, other.x + NODE_WIDTH / 2, other.x + NODE_WIDTH)
    ys.push(other.y, other.y + height / 2, other.y + height)
  })
  var height = nodeHeight(shot)
  var ownX = [origin.x + dx, origin.x + dx + NODE_WIDTH / 2, origin.x + dx + NODE_WIDTH]
  var ownY = [origin.y + dy, origin.y + dy + height / 2, origin.y + dy + height]
  var hitX = nearestSnap(ownX, xs)
  var hitY = nearestSnap(ownY, ys)
  return {
    dx: dx + (hitX ? hitX.diff : 0),
    dy: dy + (hitY ? hitY.diff : 0),
    x: hitX ? hitX.line : null,
    y: hitY ? hitY.line : null,
  }
}

function startDrag(event, shot) {
  if (event.button !== 0) return
  event.stopPropagation()
  var start = toWorld(event.clientX, event.clientY)
  state.dragging = true
  var ids = state.selected.length && isSelected(shot.id) ? state.selected.slice() : [shot.id]
  var origins = {}
  ids.forEach(function (id) {
    var row = shotById(id)
    if (row) origins[id] = { x: row.x, y: row.y }
  })
  var moved = false
  function move(moveEvent) {
    var point = toWorld(moveEvent.clientX, moveEvent.clientY)
    var dx = Math.round(point.x - start.x)
    var dy = Math.round(point.y - start.y)
    if (Math.abs(dx) > 0 || Math.abs(dy) > 0) moved = true
    var snapping = null
    if (!moveEvent.shiftKey && origins[shot.id]) {
      snapping = snapDrag(shot, origins[shot.id], dx, dy, ids)
      dx = snapping.dx
      dy = snapping.dy
    }
    ids.forEach(function (id) {
      var row = shotById(id)
      var node = document.querySelector('.node[data-id="' + id + '"]')
      if (!row || !node || !origins[id]) return
      row.x = origins[id].x + dx
      row.y = origins[id].y + dy
      node.style.left = row.x + 'px'
      node.style.top = row.y + 'px'
    })
    renderGuides(snapping)
    renderLinks()
  }
  function up() {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    state.dragging = false
    renderGuides(null)
    if (!moved) return
    var items = ids.map(function (id) {
      var row = shotById(id)
      return row ? { id: id, x: row.x, y: row.y } : null
    }).filter(Boolean)
    if (!items.length) return
    var before = items.map(function (item) {
      var origin = origins[item.id]
      return { id: item.id, x: origin ? origin.x : item.x, y: origin ? origin.y : item.y }
    })
    var changed = items.some(function (item, idx) {
      return item.x !== before[idx].x || item.y !== before[idx].y
    })
    api('/canvas-api/shots/positions', { method: 'POST', body: JSON.stringify({ items: items }) }).then(function () {
      if (changed) pushHistory({ kind: 'positions', before: before, after: items })
    }).catch(function (error) {
      toast(error.message, true)
    })
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

function bindViewport() {
  var viewport = q('viewport')
  viewport.addEventListener('mousedown', function (event) {
    closeHeaderMenus()
    var target = event.target
    var onCanvas = target === viewport || target.id === 'links' || target.tagName === 'svg'
    if (!onCanvas && !state.spacePan) return
    closeMenu()
    if (event.shiftKey && !state.spacePan) return startMarquee(event)
    if (event.button !== 0) return
    if (state.spacePan) event.preventDefault()
    if (!state.spacePan) clearSelection()
    viewport.classList.add('panning')
    var startX = event.clientX
    var startY = event.clientY
    var originX = state.panX
    var originY = state.panY
    function move(moveEvent) {
      state.panX = originX + moveEvent.clientX - startX
      state.panY = originY + moveEvent.clientY - startY
      applyTransform()
    }
    function up() {
      viewport.classList.remove('panning')
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  })
  viewport.addEventListener('wheel', function (event) {
    if (event.target.closest && event.target.closest('.drawer')) return
    event.preventDefault()
    // Shift+滚轮 或 带明显横向位移的触控板双指滑动执行平移，其余顺滑缩放。
    if (!event.ctrlKey && !event.metaKey && (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))) {
      state.panX -= event.deltaX || event.deltaY
      state.panY -= event.shiftKey ? 0 : event.deltaY
      applyTransform()
      return
    }
    var factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
    zoomAt(event.clientX, event.clientY, factor)
  }, { passive: false })
  viewport.addEventListener('dblclick', function (event) {
    var target = event.target
    if (target !== viewport && target.id !== 'links' && target.tagName !== 'svg') return
    var point = toWorld(event.clientX, event.clientY)
    createNodeAt('image', point.x - NODE_WIDTH / 2, point.y - 40)
  })
  viewport.addEventListener('contextmenu', function (event) {
    var target = event.target
    var onCanvas = target === viewport || target.id === 'links' || target.tagName === 'svg'
    if (!onCanvas) return
    event.preventDefault()
    var rect = viewport.getBoundingClientRect()
    openMenu(event.clientX - rect.left, event.clientY - rect.top, null)
  })

  window.addEventListener('mousemove', function (event) {
    if (!state.linking) return
    var from = shotById(state.linking.from)
    if (!from) return
    var point = toWorld(event.clientX, event.clientY)
    var temp = q('tempLink')
    temp.hidden = false
    temp.setAttribute('d', curve(from.x + NODE_WIDTH, from.y + PORT_Y, point.x, point.y))
    var hovered = event.target.closest ? event.target.closest('.node') : null
    document.querySelectorAll('.node.link-target').forEach(function (elNode) {
      elNode.classList.remove('link-target')
    })
    if (hovered && hovered.dataset.id !== state.linking.from) hovered.classList.add('link-target')
  })
  window.addEventListener('mouseup', function (event) {
    if (!state.linking) return
    var fromId = state.linking.from
    state.linking = null
    q('tempLink').hidden = true
    document.querySelectorAll('.node.link-target').forEach(function (elNode) {
      elNode.classList.remove('link-target')
    })
    var node = event.target.closest ? event.target.closest('.node') : null
    if (!node || node.dataset.id === fromId) return
    patchShot(node.dataset.id, { refShotId: fromId, refAssetId: '' }).then(function () { renderNodes() })
  })
}

function startMarquee(event) {
  var viewport = q('viewport')
  var rect = viewport.getBoundingClientRect()
  var box = q('marquee')
  var startX = event.clientX - rect.left
  var startY = event.clientY - rect.top
  box.hidden = false
  box.style.left = startX + 'px'
  box.style.top = startY + 'px'
  box.style.width = '0px'
  box.style.height = '0px'
  clearSelection()
  function move(moveEvent) {
    var x = moveEvent.clientX - rect.left
    var y = moveEvent.clientY - rect.top
    var left = Math.min(x, startX)
    var top = Math.min(y, startY)
    box.style.left = left + 'px'
    box.style.top = top + 'px'
    box.style.width = Math.abs(x - startX) + 'px'
    box.style.height = Math.abs(y - startY) + 'px'
    var topLeft = toWorld(rect.left + left, rect.top + top)
    var bottomRight = toWorld(rect.left + left + Math.abs(x - startX), rect.top + top + Math.abs(y - startY))
    var hits = []
    state.shots.forEach(function (shot) {
      var overlaps = shot.x < bottomRight.x && shot.x + NODE_WIDTH > topLeft.x
        && shot.y < bottomRight.y && shot.y + nodeHeight(shot) > topLeft.y
      if (overlaps) hits.push(shot.id)
    })
    state.selected = hits
    renderSelection()
  }
  function up() {
    box.hidden = true
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

/* ---------- 右键菜单与新建节点菜单 ---------- */

function closeMenu() {
  q('menu').hidden = true
  q('newMenu').hidden = true
}

function placeMenu(menu, x, y) {
  menu.hidden = false
  menu.style.left = '0px'
  menu.style.top = '0px'
  var rect = q('viewport').getBoundingClientRect()
  var width = menu.offsetWidth || 180
  var height = menu.offsetHeight || 140
  menu.style.left = Math.max(Math.min(x, rect.width - width - 8), 4) + 'px'
  menu.style.top = Math.max(Math.min(y, rect.height - height - 8), 4) + 'px'
}

/**
 * 下载节点当前素材；走浏览器下载，不经过画布接口。
 * @param assetId - 素材标识。
 * @param label - 下载文件名。
 */
function downloadAsset(assetId, label) {
  var link = document.createElement('a')
  link.href = assetUrl(assetId)
  link.download = safeFileName(label)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  toast('已开始下载 ' + label)
}

/**
 * 以本节点这一帧为参考，在右侧新建图片节点并立即排队生成。
 * @param shot - 来源节点。
 */
async function variantShot(shot) {
  var assetId = mediaAsset(shot)
  if (!assetId) {
    toast('这个节点还没有图片，先生成一张', true)
    return
  }
  var created = await createNodeAt('image', shot.x + NODE_WIDTH + 80, shot.y, {
    prompt: shot.prompt,
    text: shot.text,
    params: { ratio: paramsOf(shot).ratio, modelId: paramsOf(shot).modelId },
  })
  if (!created) return
  await patchShot(created.id, { refAssetId: assetId, refShotId: '' })
  await generateShot(created.id)
}

/**
 * 把本节点接成右侧的视频节点，首帧自动引用本节点。
 * @param shot - 来源节点。
 */
async function videoFromShot(shot) {
  var created = await createNodeAt('video', shot.x + NODE_WIDTH + 80, shot.y, {
    prompt: shot.prompt,
    text: shot.text,
    refShotId: shot.id,
  })
  if (created) toast('已创建视频节点：本节点作为首帧参考，确认参数后点「生成视频」')
}

/**
 * 修图工具入口：本地修图基于浏览器 Canvas 直接处理并写回画布；AI 项标注待接入。
 * @param event - 触发按钮的点击事件，用来定位菜单。
 * @param shot - 目标节点。
 */
function openRetouchMenu(event, shot) {
  var menu = q('menu')
  menu.textContent = ''
  var hasImage = shot && typeOf(shot) === 'image' && Boolean(mediaAsset(shot))
  menu.appendChild(el('div', 'group-title', '本地修图（免费 · 零 API）'))
  ;[
    ['crop', '裁剪与旋转'],
    ['grid', '2×2 宫格切分'],
    ['color', '图片调色'],
    ['multiSize', '智能多尺寸（4 比例）'],
    ['label', '封面文字标注'],
  ].forEach(function (item) {
    menuItem(menu, item[1], function () {
      if (!hasImage) {
        toast('请先在图片节点生成或上传一张图片后再使用本地修图', true)
        return
      }
      openRetouchModal(shot, item[0])
    }, { tail: '本地' })
  })
  menu.appendChild(el('div', 'group-title', 'AI 修图（待接入）'))
  ;['消除笔', '智能打光'].forEach(function (label) {
    menuItem(menu, label, function () {
      toast('「' + label + '」需要接入第三方修图服务后才能使用')
    }, { tail: '待接入', pending: true })
  })
  var rect = q('viewport').getBoundingClientRect()
  placeMenu(menu, event.clientX - rect.left, event.clientY - rect.top)
}

function menuItem(menu, label, action, options) {
  var opts = options || {}
  var button = el('button', opts.danger ? 'danger' : '', label)
  button.type = 'button'
  if (opts.tail) {
    button.appendChild(el('span', 'tail', opts.tail))
    if (opts.pending) button.className = 'pending'
  }
  button.addEventListener('click', function () {
    closeMenu()
    action()
  })
  menu.appendChild(button)
  return button
}

function openMenu(x, y, shot) {
  var menu = q('menu')
  menu.textContent = ''
  if (shot) {
    var type = typeOf(shot)
    if (type === 'image') {
      menuItem(menu, shot.assetIds.length ? '再生成一张' : '生成画面', function () { generateShot(shot.id) })
    }
    if (type === 'video') {
      menuItem(menu, shot.assetIds.length ? '再生成一条视频' : '生成视频', function () { generateShot(shot.id) })
    }
    menuItem(menu, '复制节点', function () { duplicateShot(shot.id) })
    if (type === 'image' && shot.assetIds.length) {
      menuItem(menu, '以当前画面为参考重生一张', function () {
        patchShot(shot.id, { refAssetId: mediaAsset(shot), refShotId: '' }).then(function () {
          generateShot(shot.id)
        })
      })
      menuItem(menu, '查看大图', function () { openPreview(mediaAsset(shot), nodeName(shot)) })
    }
    if ((type === 'video' || type === 'audio') && shot.assetIds.length) {
      menuItem(menu, '播放', function () {
        openPreview(mediaAsset(shot), nodeName(shot), type === 'video' ? 'video' : 'audio')
      })
    }
    if (type === 'video' && shot.assetIds.length) {
      menuItem(menu, '抽尾帧接力下一镜', function () { chainLastFrameShot(shot.id) })
    }
    if (shot.refShotId || shot.refAssetId || shot.refAssetIds.length) {
      menuItem(menu, '取消参考关系', function () {
        patchShot(shot.id, { refShotId: '', refAssetId: '', refAssetIds: [] }).then(function () { renderNodes() })
      })
    }
    if (state.selected.length > 1) {
      menu.appendChild(el('div', 'group-title', '对齐选中 ' + state.selected.length + ' 个'))
      menuItem(menu, '左对齐', function () { alignSelection('left') })
      menuItem(menu, '水平居中', function () { alignSelection('centerX') })
      menuItem(menu, '右对齐', function () { alignSelection('right') })
      menuItem(menu, '顶对齐', function () { alignSelection('top') })
      menuItem(menu, '垂直居中', function () { alignSelection('centerY') })
      menuItem(menu, '底对齐', function () { alignSelection('bottom') })
      menuItem(menu, '水平等距', function () { alignSelection('spreadX') })
      menuItem(menu, '垂直等距', function () { alignSelection('spreadY') })
    }
    menuItem(menu, '删除节点', function () { deleteShots([shot.id]) }, { danger: true })
  } else {
    menuItem(menu, '新建节点…', function () { openNewMenu(x, y, null, '') })
    menuItem(menu, '从资产库插入', function () { openPicker(state.pickerKind) })
    menuItem(menu, '本地上传', function () { pickFile() })
    menuItem(menu, '自动整理', autoLayout)
    menuItem(menu, '导出分镜清单', exportStoryboard)
    menuItem(menu, '导出成片（mp4）', exportFilm)
    menuItem(menu, '适应画布', fitView)
    menuItem(menu, '全选节点', function () {
      state.selected = state.shots.map(function (row) { return row.id })
      renderSelection()
    })
  }
  placeMenu(menu, x, y)
}

/**
 * 新建节点菜单：既用于画布空白处，也用于节点左右两侧的接续按钮。
 * @param x - 菜单在视口内的横坐标。
 * @param y - 菜单在视口内的纵坐标。
 * @param anchor - 接续来源节点；为 null 时按单击位置落点。
 * @param side - 接续方向：right 表示新节点引用 anchor，left 表示 anchor 引用新节点。
 */
function openNewMenu(x, y, anchor, side) {
  var menu = q('newMenu')
  menu.textContent = ''
  NEW_MENU.forEach(function (group) {
    menu.appendChild(el('div', 'group-title', group.title))
    if (group.items) {
      group.items.forEach(function (type) {
        menuItem(menu, TYPE_INFO[type].label, function () { createFromMenu(type, x, y, anchor, side) })
      })
    }
    if (group.action === 'templates') {
      menuItem(menu, group.label, openTemplateModal, { tail: '一键' })
    }
    if (group.action === 'director') {
      menuItem(menu, group.label, openDirectorModal, { tail: '工具' })
    }
    if (group.action === 'timeline') {
      menuItem(menu, group.label, openTimelineModal, { tail: '轨道' })
    }
    if (group.pending) {
      group.pending.forEach(function (entry) {
        menuItem(menu, entry[0], function () {
          toast(entry[1] + '，先记录下来，等模型接入后再补')
        }, { tail: '待接入', pending: true })
      })
    }
  })
  menu.appendChild(el('div', 'group-title', '素材'))
  menuItem(menu, '从资产库选择', function () { openPicker('image') })
  menuItem(menu, '本地上传', function () { pickFile() })
  placeMenu(menu, x, y)
}

/** 菜单选型后按落点或接续关系创建节点。 */
function createFromMenu(type, menuX, menuY, anchor, side) {
  if (!state.project) {
    toast('请先新建项目', true)
    return
  }
  if (anchor && side === 'right') {
    return createNodeAt(type, anchor.x + NODE_WIDTH + 80, anchor.y, { refShotId: anchor.id })
  }
  if (anchor && side === 'left') {
    return createNodeAt(type, anchor.x - NODE_WIDTH - 80, anchor.y, { linkUpstream: anchor.id })
  }
  var point = toWorld(q('viewport').getBoundingClientRect().left + menuX, q('viewport').getBoundingClientRect().top + menuY)
  return createNodeAt(type, point.x, point.y, {})
}
