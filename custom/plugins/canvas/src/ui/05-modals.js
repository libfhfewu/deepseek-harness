/* ---------- AI 分镜 ---------- */

function openPlan() {
  if (!state.project) {
    toast('请先新建画布', true)
    return
  }
  q('planModal').hidden = false
  renderPlan()
  window.setTimeout(function () { q('planIdea').focus() }, 0)
}

function closePlan() {
  q('planModal').hidden = true
}

/** 渲染草稿列表；为空时展示引导或生成中的文案。 */
function renderPlan() {
  var host = q('planList')
  host.textContent = ''
  q('planCreate').disabled = state.plan.loading || state.plan.shots.length === 0
  if (state.plan.shots.length === 0) {
    host.appendChild(el('p', 'plan-empty', state.plan.loading
      ? '正在把想法拆成镜头…'
      : '填一句想法，生成后先列成草稿，确认后再创建节点。'))
    return
  }
  state.plan.shots.forEach(function (shot, index) {
    var row = el('div', 'plan-shot')
    row.appendChild(el('span', 'seq', ('0' + (index + 1)).slice(-2)))
    row.appendChild(el('span', 'type-chip ' + shot.type, TYPE_INFO[shot.type].short))
    var input = el('input')
    input.value = shot.prompt
    input.addEventListener('input', function () { shot.prompt = input.value })
    row.appendChild(input)
    row.appendChild(el('span', 'meta', shot.type === 'video' ? shot.duration + 's · 视频' : '图片'))
    var drop = el('button', 'drop', '×')
    drop.type = 'button'
    drop.title = '移除这一镜'
    drop.addEventListener('click', function () {
      state.plan.shots.splice(index, 1)
      renderPlan()
    })
    row.appendChild(drop)
    host.appendChild(row)
  })
}

/** 请求模型把一句话拆成镜头草稿，只填列表，不建节点。 */
async function runPlan() {
  var idea = q('planIdea').value.trim()
  if (!idea) {
    toast('先写一句想法', true)
    return
  }
  if (state.plan.loading) return
  state.plan.loading = true
  q('planRun').disabled = true
  renderPlan()
  try {
    var payload = await api('/canvas-api/plan', {
      method: 'POST',
      body: JSON.stringify({ idea: idea, count: state.plan.count }),
    })
    state.plan.shots = payload.plan.shots
  } catch (error) {
    toast(error.message, true)
  } finally {
    state.plan.loading = false
    q('planRun').disabled = false
    renderPlan()
  }
}

/** 按草稿顺序创建节点，ref 指向已创建节点；可选立即排队生成。 */
async function createPlanShots() {
  if (!state.project || state.plan.shots.length === 0) return
  var rect = q('viewport').getBoundingClientRect()
  var origin = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
  var created = []
  q('planCreate').disabled = true
  try {
    var audioCount = 0
    for (var index = 0; index < state.plan.shots.length; index += 1) {
      var shot = state.plan.shots[index]
      var nodeX = origin.x + index * (NODE_WIDTH + 80)
      var node = await createNodeAt(shot.type, nodeX, origin.y, {
        prompt: shot.prompt,
        duration: shot.duration,
        refShotId: shot.ref ? created[shot.ref - 1] : '',
      })
      if (node) {
        created.push(node.id)
        if (shot.narration && String(shot.narration).trim()) {
          var audioNode = await createNodeAt('audio', nodeX, origin.y + 340, {
            text: String(shot.narration).trim(),
            refShotId: node.id,
          })
          if (audioNode) audioCount += 1
        }
      }
    }
    if (created.length === 0) {
      toast('没有创建出节点', true)
      return
    }
    closePlan()
    state.plan.shots = []
    toast('已创建 ' + created.length + ' 个镜头' + (audioCount ? '与 ' + audioCount + ' 条配音台词' : ''))
    if (q('planGenerate').checked) {
      var gen = await api('/canvas-api/projects/generate', {
        method: 'POST',
        body: JSON.stringify({ id: state.project.id }),
      })
      var waitTip = gen.result && gen.result.deferred ? '，另有 ' + gen.result.deferred + ' 个等待参考镜头完成' : ''
      toast('已排队生成 ' + ((gen.result && gen.result.queued) || 0) + ' 个镜头' + waitTip)
    }
    await openProject(state.project.id)
  } catch (error) {
    toast(error.message, true)
  } finally {
    q('planCreate').disabled = state.plan.shots.length === 0
  }
}

/* ---------- 镜头评审 ---------- */

var critiqueView = { shotId: '', result: null }

/** 打开评审面板并请求模型；结果只展示，是否改写提示词由用户决定。 */
async function openCritique(shotId) {
  critiqueView.shotId = shotId
  critiqueView.result = null
  q('critiqueModal').hidden = false
  renderCritique()
  try {
    var payload = await api('/canvas-api/critique', {
      method: 'POST',
      body: JSON.stringify({ id: shotId }),
    })
    if (critiqueView.shotId !== shotId) return
    critiqueView.result = payload.critique
  } catch (error) {
    toast(error.message, true)
    if (critiqueView.shotId === shotId) q('critiqueModal').hidden = true
    return
  }
  renderCritique()
}

function closeCritique() {
  critiqueView.shotId = ''
  critiqueView.result = null
  q('critiqueModal').hidden = true
}

function renderCritique() {
  var host = q('critiqueBody')
  host.textContent = ''
  q('critiqueApply').disabled = true
  if (!critiqueView.result) {
    host.appendChild(el('p', 'plan-empty', '正在评审这个镜头…'))
    return
  }
  var result = critiqueView.result
  var score = el('div', 'critique-score')
  score.appendChild(el('b', '', String(result.score)))
  score.appendChild(el('span', '', '/ 10'))
  if (result.withImage) score.appendChild(el('span', 'critique-badge', '已结合画面'))
  host.appendChild(score)
  host.appendChild(el('p', 'critique-summary', result.summary))
  host.appendChild(critiqueBlock('做得好的地方', result.strengths, 'ok'))
  host.appendChild(critiqueBlock('建议调整', result.issues, 'warn'))
  if (result.suggestion) {
    host.appendChild(critiqueBlock('改写后的提示词', [result.suggestion], 'hint'))
    q('critiqueApply').disabled = false
  }
}

/** 一组评审要点；没有条目时返回空节点，不占位。 */
function critiqueBlock(title, items, tone) {
  var block = el('div', 'critique-block ' + tone)
  if (!items || !items.length) return block
  block.appendChild(el('h4', '', title))
  if (tone === 'hint') {
    block.appendChild(el('p', '', items[0]))
    return block
  }
  var list = el('ul')
  items.forEach(function (item) { list.appendChild(el('li', '', item)) })
  block.appendChild(list)
  return block
}

/** 把建议写回镜头提示词；不改时长、参考与已生成的画面。 */
async function applyCritique() {
  if (!critiqueView.result || !critiqueView.result.suggestion) return
  var shotId = critiqueView.shotId
  var suggestion = critiqueView.result.suggestion
  closeCritique()
  await patchShot(shotId, { prompt: suggestion })
  toast('已用建议改写提示词')
}

/* ---------- 工作流模板（一键铺开已连线的标准节点） ---------- */

var WORKFLOW_TEMPLATES = [
  {
    id: 'talk-9x16',
    title: '口播科普短视频',
    meta: '9:16 竖屏 · 4 节点',
    desc: '口播脚本 → 封面主视觉 → 动态运镜镜头 → 旁白配音',
    nodes: [
      { key: 'script', type: 'text', col: 0, row: 0, text: '【开场钩子】一句话提出痛点\n【核心观点】30 秒讲清 3 个要点\n【结尾引导】点赞收藏并关注' },
      { key: 'cover', type: 'image', col: 1, row: 0, prompt: '干净明亮的竖屏科技感主视觉，主体居中留白便于加标题，自然光', ratio: '9:16' },
      { key: 'clip', type: 'video', col: 2, row: 0, prompt: '镜头缓慢推近主体，背景虚化并带有轻微光影流动', ratio: '9:16', duration: 6, ref: 'cover' },
      { key: 'voice', type: 'audio', col: 2, row: 1, text: '今天用一分钟带你把这件事彻底讲清楚。', duration: 6, ref: 'script' },
    ],
  },
  {
    id: 'product-16x9',
    title: '产品宣传短片',
    meta: '16:9 横屏 · 5 节点',
    desc: '卖点文案 → 产品主图 → 细节特写 → 展示视频 → 旁白配音',
    nodes: [
      { key: 'copy', type: 'text', col: 0, row: 0, text: '核心卖点：极致轻薄 / 一键上手 / 持久续航' },
      { key: 'hero', type: 'image', col: 1, row: 0, prompt: '高端影棚产品摄影，极简暖灰背景，柔和轮廓光，16:9 商业质感', ratio: '16:9', ref: 'copy' },
      { key: 'detail', type: 'image', col: 1, row: 1, prompt: '产品材质微距特写，金属倒角与细腻纹理，浅景深', ratio: '16:9', ref: 'hero' },
      { key: 'video', type: 'video', col: 2, row: 0, prompt: '镜头围绕产品平稳环绕半圈，高光顺滑扫过机身', ratio: '16:9', duration: 6, ref: 'hero' },
      { key: 'voice', type: 'audio', col: 3, row: 0, text: '每一处细节，都为更轻盈的日常体验而生。', duration: 6, ref: 'copy' },
    ],
  },
  {
    id: 'drama-3shot',
    title: '故事短剧三镜',
    meta: '16:9 横屏 · 4 节点',
    desc: '开场镜头 → 冲突推进 → 收尾定格 → 旁白台词',
    nodes: [
      { key: 's1', type: 'image', col: 0, row: 0, prompt: '黄昏雨后街角，主角站在路灯下回头张望，电影感色调', ratio: '16:9' },
      { key: 's2', type: 'video', col: 1, row: 0, prompt: '镜头跟随主角快步走入巷口，霓虹倒映在水洼里', ratio: '16:9', duration: 6, ref: 's1' },
      { key: 's3', type: 'image', col: 2, row: 0, prompt: '门扉缓缓打开，温暖室内光倾泻而出，形成强烈冷暖对比', ratio: '16:9', ref: 's2' },
      { key: 'vo', type: 'audio', col: 1, row: 1, text: '那盏灯亮起来的时候，我就知道终于赶上了。', duration: 6, ref: 's2' },
    ],
  },
  {
    id: 'slideshow-4',
    title: '图文混剪模板',
    meta: '1:1 方形 · 4 节点',
    desc: '文案提纲 → 配图 A → 配图 B → 旁白配音',
    nodes: [
      { key: 'outline', type: 'text', col: 0, row: 0, text: '开场：一句话点题\n中段：两张对比画面\n结尾：总结金句' },
      { key: 'img1', type: 'image', col: 1, row: 0, prompt: '温暖纸感插画风格，画面干净构图舒展，主题鲜明', ratio: '1:1', ref: 'outline' },
      { key: 'img2', type: 'image', col: 2, row: 0, prompt: '延续同一风格的细节延展图，色调柔和协调', ratio: '1:1', ref: 'img1' },
      { key: 'nar', type: 'audio', col: 1, row: 1, text: '把复杂的问题拆开看，其实只需要两步。', duration: 6, ref: 'outline' },
    ],
  },
]

function openTemplateModal() {
  if (!state.project) {
    toast('请先新建项目', true)
    return
  }
  var host = q('templateList')
  host.textContent = ''
  WORKFLOW_TEMPLATES.forEach(function (tpl) {
    var card = el('div', 'template-item')
    card.appendChild(el('div', 'template-head', tpl.title))
    card.appendChild(el('div', 'template-meta', tpl.meta))
    card.appendChild(el('div', 'template-desc', tpl.desc))
    var btn = el('button', 'primary', '应用模板')
    btn.type = 'button'
    btn.addEventListener('click', function () { applyWorkflowTemplate(tpl) })
    card.appendChild(btn)
    host.appendChild(card)
  })
  q('templateModal').hidden = false
}

async function applyWorkflowTemplate(tpl) {
  if (!state.project) return
  q('templateModal').hidden = true
  var baseX = 120
  var baseY = 120
  if (state.shots.length) {
    baseX = Math.max.apply(null, state.shots.map(function (s) { return s.x })) + NODE_WIDTH + 140
  }
  var createdMap = {}
  var createdIds = []
  try {
    for (var i = 0; i < tpl.nodes.length; i += 1) {
      var spec = tpl.nodes[i]
      var refShotId = spec.ref && createdMap[spec.ref] ? createdMap[spec.ref].id : ''
      var params = initialParams(spec.type, spec.ratio ? { ratio: spec.ratio } : {})
      var payload = await api('/canvas-api/shots', {
        method: 'POST',
        body: JSON.stringify({
          projectId: state.project.id,
          type: spec.type,
          x: baseX + spec.col * (NODE_WIDTH + 80),
          y: baseY + spec.row * (NODE_HEIGHT + 40),
          prompt: spec.prompt || '',
          text: spec.text || '',
          size: spec.type === 'image' ? firstSizeId() : '',
          params: params,
          refShotId: refShotId,
        }),
      })
      var shot = normalizeShot(payload.shot)
      if (spec.duration) {
        var updated = await patchShot(shot.id, { duration: spec.duration })
        if (updated) shot = normalizeShot(updated)
      }
      state.shots.push(shot)
      createdMap[spec.key] = shot
      createdIds.push(shot.id)
    }
    state.selected = createdIds
    renderNodes()
    fitView()
    toast('已铺开模板「' + tpl.title + '」（' + createdIds.length + ' 个节点）')
  } catch (error) {
    toast('应用模板失败：' + error.message, true)
  }
}

/* ---------- 本地 Canvas 修图（零 API 费用） ---------- */

function closeRetouchModal() {
  q('retouchModal').hidden = true
  state.retouch = null
}

function loadImageElement(src) {
  return new Promise(function (resolve, reject) {
    var img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = function () { resolve(img) }
    img.onerror = function () { reject(new Error('图片加载失败')) }
    img.src = src
  })
}

function drawRetouchPreview() {
  var rt = state.retouch
  if (!rt || !rt.image) return
  var canvas = q('retouchCanvas')
  var img = rt.image
  var w = img.naturalWidth || img.width
  var h = img.naturalHeight || img.height
  var ctx = canvas.getContext('2d')
  if (rt.mode === 'grid') {
    canvas.width = w
    canvas.height = h
    ctx.drawImage(img, 0, 0, w, h)
    ctx.strokeStyle = '#7eb5a6'
    ctx.lineWidth = Math.max(3, Math.round(Math.min(w, h) / 140))
    ctx.setLineDash([12, 8])
    ctx.beginPath()
    ctx.moveTo(w / 2, 0)
    ctx.lineTo(w / 2, h)
    ctx.moveTo(0, h / 2)
    ctx.lineTo(w, h / 2)
    ctx.stroke()
    return
  }
  if (rt.mode === 'crop') {
    var aspect = rt.aspect
    var sx = 0, sy = 0, sw = w, sh = h
    if (aspect === '1:1') {
      var side = Math.min(w, h)
      sx = (w - side) / 2; sy = (h - side) / 2; sw = side; sh = side
    } else if (aspect === '16:9') {
      var t = 16 / 9
      if (w / h > t) { sw = h * t; sx = (w - sw) / 2 } else { sh = w / t; sy = (h - sh) / 2 }
    } else if (aspect === '9:16') {
      var t2 = 9 / 16
      if (w / h > t2) { sw = h * t2; sx = (w - sw) / 2 } else { sh = w / t2; sy = (h - sh) / 2 }
    }
    var rotated = rt.rotate % 180 !== 0
    canvas.width = Math.round(rotated ? sh : sw)
    canvas.height = Math.round(rotated ? sw : sh)
    ctx.save()
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate((rt.rotate * Math.PI) / 180)
    ctx.scale(rt.flipX ? -1 : 1, 1)
    ctx.drawImage(img, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh)
    ctx.restore()
    return
  }
  canvas.width = w
  canvas.height = h
  ctx.filter = 'brightness(' + rt.brightness + '%) contrast(' + rt.contrast + '%) saturate(' + rt.saturate + '%)'
  ctx.drawImage(img, 0, 0, w, h)
  ctx.filter = 'none'
}

function buildRetouchControls() {
  var rt = state.retouch
  var host = q('retouchControls')
  host.textContent = ''
  if (rt.mode === 'crop') {
    var row1 = el('div', 'chips')
    ;[['orig', '原比例'], ['1:1', '1:1 居中'], ['16:9', '16:9 横屏'], ['9:16', '9:16 竖屏']].forEach(function (pair) {
      var btn = el('button', 'chip' + (rt.aspect === pair[0] ? ' on' : ''), pair[1])
      btn.type = 'button'
      btn.addEventListener('click', function () {
        rt.aspect = pair[0]
        buildRetouchControls()
        drawRetouchPreview()
      })
      row1.appendChild(btn)
    })
    host.appendChild(row1)
    var row2 = el('div', 'chips')
    var rot = el('button', 'chip', '旋转 90°（当前 ' + rt.rotate + '°）')
    rot.type = 'button'
    rot.addEventListener('click', function () {
      rt.rotate = (rt.rotate + 90) % 360
      buildRetouchControls()
      drawRetouchPreview()
    })
    var flip = el('button', 'chip' + (rt.flipX ? ' on' : ''), '水平翻转')
    flip.type = 'button'
    flip.addEventListener('click', function () {
      rt.flipX = !rt.flipX
      buildRetouchControls()
      drawRetouchPreview()
    })
    row2.appendChild(rot)
    row2.appendChild(flip)
    host.appendChild(row2)
    return
  }
  if (rt.mode === 'grid') {
    host.appendChild(el('p', 'drawer-note', '将按绿色虚线把当前图片等分为 4 张独立图片节点（左上 / 右上 / 左下 / 右下），适合四宫格分镜拆图。'))
    return
  }
  ;[['brightness', '亮度'], ['contrast', '对比度'], ['saturate', '饱和度']].forEach(function (pair) {
    var wrap = el('label', 'retouch-slider')
    var title = el('span', '', pair[1] + '：' + rt[pair[0]] + '%')
    var input = document.createElement('input')
    input.type = 'range'
    input.min = '50'
    input.max = '150'
    input.value = String(rt[pair[0]])
    input.addEventListener('input', function () {
      rt[pair[0]] = Number(input.value)
      title.textContent = pair[1] + '：' + rt[pair[0]] + '%'
      drawRetouchPreview()
    })
    wrap.appendChild(title)
    wrap.appendChild(input)
    host.appendChild(wrap)
  })
}

async function openRetouchModal(shot, mode) {
  var assetId = mediaAsset(shot)
  if (!assetId) return
  var titles = { crop: '本地修图 · 裁剪与旋转', grid: '本地修图 · 2×2 宫格切分', color: '本地修图 · 图片调色' }
  state.retouch = {
    shot: shot,
    mode: mode,
    image: null,
    aspect: 'orig',
    rotate: 0,
    flipX: false,
    brightness: 100,
    contrast: 100,
    saturate: 100,
  }
  q('retouchTitle').textContent = titles[mode] || '本地修图'
  q('retouchApply').textContent = mode === 'grid' ? '拆分为 4 个节点' : '保存到画布'
  q('retouchApply').disabled = true
  buildRetouchControls()
  q('retouchModal').hidden = false
  try {
    state.retouch.image = await loadImageElement(assetUrl(assetId))
    drawRetouchPreview()
    q('retouchApply').disabled = false
  } catch (error) {
    toast(error.message, true)
    closeRetouchModal()
  }
}

async function uploadCanvasSlice(canvas, filename, x, y) {
  var dataUrl = canvas.toDataURL('image/png')
  var base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  var payload = await api('/canvas-api/shots/upload', {
    method: 'POST',
    body: JSON.stringify({
      projectId: state.project.id,
      filename: filename,
      contentBase64: base64,
      x: x,
      y: y,
    }),
  })
  return normalizeShot(payload.shot)
}

async function applyRetouch() {
  var rt = state.retouch
  if (!rt || !rt.image || !state.project) return
  var btn = q('retouchApply')
  btn.disabled = true
  try {
    if (rt.mode === 'grid') {
      var img = rt.image
      var halfW = Math.floor((img.naturalWidth || img.width) / 2)
      var halfH = Math.floor((img.naturalHeight || img.height) / 2)
      var coords = [[0, 0, 'tl'], [halfW, 0, 'tr'], [0, halfH, 'bl'], [halfW, halfH, 'br']]
      for (var i = 0; i < coords.length; i += 1) {
        var c = document.createElement('canvas')
        c.width = halfW
        c.height = halfH
        c.getContext('2d').drawImage(img, coords[i][0], coords[i][1], halfW, halfH, 0, 0, halfW, halfH)
        var col = i % 2
        var row = Math.floor(i / 2)
        var added = await uploadCanvasSlice(
          c,
          'grid-' + coords[i][2] + '.png',
          rt.shot.x + NODE_WIDTH + 80 + col * (NODE_WIDTH + 40),
          rt.shot.y + row * (NODE_HEIGHT + 30),
        )
        state.shots.push(added)
      }
      renderNodes()
      closeRetouchModal()
      toast('已切分为 4 个独立图片节点')
      return
    }
    var canvas = q('retouchCanvas')
    var suffix = rt.mode === 'crop' ? 'cropped' : 'graded'
    var saved = await uploadCanvasSlice(canvas, suffix + '.png', rt.shot.x + NODE_WIDTH + 80, rt.shot.y)
    state.shots.push(saved)
    renderNodes()
    selectOnly(saved.id)
    closeRetouchModal()
    toast('已保存修图结果为新节点')
  } catch (error) {
    toast('保存修图失败：' + error.message, true)
  } finally {
    btn.disabled = false
  }
}

/* ---------- 成片导出 ---------- */

/** 打开导出规格弹窗，并填充当前画布中可用的音频素材作为全局 BGM 选项。 */
function exportFilm() {
  if (!state.project) {
    toast('请先新建画布', true)
    return
  }
  if (state.rendering) {
    toast('成片正在拼接，请稍候')
    return
  }
  q('renderRatio').value = state.project.ratio || '16:9'
  var bgmSelect = q('renderBgm')
  bgmSelect.textContent = ''
  var none = el('option', '', '不添加 BGM')
  none.value = ''
  bgmSelect.appendChild(none)
  state.shots.forEach(function (shot) {
    if (shot.type !== 'audio' || !shot.assetIds || !shot.assetIds.length) return
    var assetId = shot.assetIds[shot.assetIds.length - 1]
    var label = (shot.text || shot.prompt || nodeName(shot)).slice(0, 20)
    var opt = el('option', '', '音频 #' + shot.seq + ' · ' + label)
    opt.value = assetId
    bgmSelect.appendChild(opt)
  })
  q('renderModal').hidden = false
}

function setRenderProgress(visible, text, done, total) {
  var box = q('renderProgress')
  if (!box) return
  box.hidden = !visible
  if (!visible) return
  q('renderProgressText').textContent = text || '正在导出成片…'
  var pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 8
  q('renderProgressBar').style.width = pct + '%'
}

async function cancelExportFilm() {
  var taskId = state.renderTaskId
  if (!taskId) return
  q('renderCancelBtn').disabled = true
  try {
    await api('/canvas-api/render/cancel', {
      method: 'POST',
      body: JSON.stringify({ taskId: taskId }),
    })
    toast('已发送取消导出请求…')
  } catch (error) {
    toast('取消导出失败：' + error.message, true)
  } finally {
    q('renderCancelBtn').disabled = false
  }
}

/** 根据导出规格弹窗的选项启动异步成片导出，并在底部常驻进度条支持取消。 */
async function startExportFilm() {
  if (!state.project || state.rendering) return
  var ratio = q('renderRatio').value || state.project.ratio || '16:9'
  var resolution = q('renderResolution').value || '720P'
  var transition = q('renderTransition').value === 'fade' ? 'fade' : 'none'
  var burnSubtitles = Boolean(q('renderSubtitles').checked)
  var bgmAssetId = q('renderBgm').value || ''
  var bgmVolume = Math.min(1, Math.max(0.05, Number(q('renderBgmVolume').value || 20) / 100))
  q('renderModal').hidden = true
  state.rendering = true
  state.renderTaskId = ''
  setRenderProgress(true, '正在启动成片导出…', 0, 0)
  try {
    var started = await api('/canvas-api/render', {
      method: 'POST',
      body: JSON.stringify({
        id: state.project.id,
        ratio: ratio,
        resolution: resolution,
        transition: transition,
        burnSubtitles: burnSubtitles,
        bgmAssetId: bgmAssetId || undefined,
        bgmVolume: bgmAssetId ? bgmVolume : undefined,
        async: true,
      }),
    })
    var task = started.task
    if (!task || !task.id) {
      if (started.asset) {
        toast('成片已存入素材库')
        openPreview(started.asset.id, '成片', 'video')
        return
      }
      throw new Error('未能创建导出任务')
    }
    state.renderTaskId = task.id
    while (task.status === 'running') {
      var done = task.done || 0
      var total = task.total || 0
      setRenderProgress(true, '正在导出成片（' + done + '/' + total + '）…', done, total)
      await new Promise(function (resolve) { window.setTimeout(resolve, 800) })
      var polled = await api('/canvas-api/render?taskId=' + encodeURIComponent(task.id))
      task = polled.task
    }
    if (task.status === 'canceled') {
      toast('已取消成片导出')
      return
    }
    if (task.status !== 'succeeded' || !task.asset) {
      throw new Error(task.error || '成片导出失败')
    }
    setRenderProgress(true, '成片导出完成', 1, 1)
    toast('成片已存入素材库')
    openPreview(task.asset.id, '成片', 'video')
  } catch (error) {
    toast(error.message, true)
  } finally {
    state.rendering = false
    state.renderTaskId = ''
    setRenderProgress(false)
  }
}

function openPreview(assetId, label, kind) {
  var image = q('previewImage')
  var video = q('previewVideo')
  if (kind === 'video' || kind === 'audio') {
    image.hidden = true
    video.hidden = false
    video.src = assetUrl(assetId)
  } else {
    video.hidden = true
    video.removeAttribute('src')
    image.hidden = false
    image.src = assetUrl(assetId)
  }
  q('previewHint').textContent = label || ''
  q('previewModal').hidden = false
}

/* ---------- 撤销 / 重做（位置变更与删除节点，最多 30 步） ---------- */

function pushHistory(entry) {
  state.history.past.push(entry)
  if (state.history.past.length > 30) state.history.past.shift()
  state.history.future = []
}

async function applyPositions(items) {
  var valid = items.filter(function (item) { return Boolean(shotById(item.id)) })
  if (!valid.length) return
  var payload = await api('/canvas-api/shots/positions', { method: 'POST', body: JSON.stringify({ items: valid }) })
  var byId = {}
  payload.shots.forEach(function (row) { byId[row.id] = row })
  state.shots = state.shots.map(function (row) { return byId[row.id] || row })
  renderNodes()
}

async function undo() {
  if (state.history.busy || !state.history.past.length || !state.project) return
  var entry = state.history.past.pop()
  state.history.busy = true
  try {
    if (entry.kind === 'positions') {
      await applyPositions(entry.before)
      state.history.future.push(entry)
      toast('已撤销位置调整')
    } else if (entry.kind === 'delete') {
      var restored = []
      for (var i = 0; i < entry.snapshots.length; i += 1) {
        var snap = entry.snapshots[i]
        var res = await api('/canvas-api/shots', {
          method: 'POST',
          body: JSON.stringify({
            projectId: state.project.id,
            type: snap.type,
            x: snap.x,
            y: snap.y,
            prompt: snap.prompt,
            text: snap.text,
            size: snap.size,
            duration: snap.duration,
            params: snap.params,
            refShotId: shotById(snap.refShotId) ? snap.refShotId : '',
            refAssetIds: snap.refAssetIds,
          }),
        })
        if (res && res.shot) restored.push(res.shot.id)
      }
      entry.restoredIds = restored
      state.history.future.push(entry)
      await openProject(state.project.id)
      toast('已恢复删除的 ' + restored.length + ' 个节点')
    }
  } catch (error) {
    state.history.past.push(entry)
    toast('撤销失败：' + error.message, true)
  } finally {
    state.history.busy = false
  }
}

async function redo() {
  if (state.history.busy || !state.history.future.length || !state.project) return
  var entry = state.history.future.pop()
  state.history.busy = true
  try {
    if (entry.kind === 'positions') {
      await applyPositions(entry.after)
      state.history.past.push(entry)
      toast('已重做位置调整')
    } else if (entry.kind === 'delete') {
      var ids = entry.restoredIds || []
      for (var i = 0; i < ids.length; i += 1) {
        await api('/canvas-api/shots?id=' + encodeURIComponent(ids[i]), { method: 'DELETE' })
      }
      state.history.past.push(entry)
      await openProject(state.project.id)
      toast('已重做删除')
    }
  } catch (error) {
    state.history.future.push(entry)
    toast('重做失败：' + error.message, true)
  } finally {
    state.history.busy = false
  }
}
