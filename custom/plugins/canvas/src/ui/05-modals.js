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
  if (rt.mode === 'multiSize') {
    drawFittedRatio(ctx, canvas, img, 1280, 720, rt.fitMode)
    return
  }
  if (rt.mode === 'label') {
    canvas.width = w
    canvas.height = h
    ctx.drawImage(img, 0, 0, w, h)
    var text = String(rt.labelText || '').trim()
    if (text) {
      var fontPx = Math.max(24, Math.round(Math.min(w, h) * (rt.fontScale / 100)))
      ctx.font = '700 ' + fontPx + 'px "PingFang SC", "Microsoft YaHei", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      var yPos = rt.labelPos === 'top' ? fontPx * 1.15 : rt.labelPos === 'center' ? h / 2 : h - fontPx * 1.15
      if (rt.labelBg) {
        var boxH = Math.round(fontPx * 1.6)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.56)'
        ctx.fillRect(0, yPos - boxH / 2, w, boxH)
      }
      ctx.lineWidth = Math.max(3, Math.round(fontPx / 10))
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)'
      ctx.fillStyle = '#ffffff'
      ctx.strokeText(text, w / 2, yPos, w - 32)
      ctx.fillText(text, w / 2, yPos, w - 32)
    }
    return
  }
  canvas.width = w
  canvas.height = h
  ctx.filter = 'brightness(' + rt.brightness + '%) contrast(' + rt.contrast + '%) saturate(' + rt.saturate + '%)'
  ctx.drawImage(img, 0, 0, w, h)
  ctx.filter = 'none'
}

/** 按指定目标画幅绘制图片：blur 为毛玻璃背景填充，cover 为居中裁切。 */
function drawFittedRatio(ctx, canvas, img, targetW, targetH, fitMode) {
  canvas.width = targetW
  canvas.height = targetH
  var iw = img.naturalWidth || img.width
  var ih = img.naturalHeight || img.height
  if (fitMode === 'blur') {
    var bgScale = Math.max(targetW / iw, targetH / ih)
    var bw = iw * bgScale
    var bh = ih * bgScale
    ctx.save()
    ctx.filter = 'blur(26px) brightness(0.72)'
    ctx.drawImage(img, (targetW - bw) / 2, (targetH - bh) / 2, bw, bh)
    ctx.restore()
    var fgScale = Math.min(targetW / iw, targetH / ih)
    var fw = iw * fgScale
    var fh = ih * fgScale
    ctx.drawImage(img, (targetW - fw) / 2, (targetH - fh) / 2, fw, fh)
  } else {
    var coverScale = Math.max(targetW / iw, targetH / ih)
    var cw = iw * coverScale
    var ch = ih * coverScale
    ctx.drawImage(img, (targetW - cw) / 2, (targetH - ch) / 2, cw, ch)
  }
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
  if (rt.mode === 'multiSize') {
    var modeRow = el('div', 'chips')
    ;[['blur', '毛玻璃填充（不裁主体）'], ['cover', '居中铺满裁切']].forEach(function (pair) {
      var btn = el('button', 'chip' + (rt.fitMode === pair[0] ? ' on' : ''), pair[1])
      btn.type = 'button'
      btn.addEventListener('click', function () {
        rt.fitMode = pair[0]
        buildRetouchControls()
        drawRetouchPreview()
      })
      modeRow.appendChild(btn)
    })
    host.appendChild(modeRow)
    host.appendChild(el('p', 'drawer-note', '一键在画布新增 4 个节点：16:9 横屏（1280×720）、9:16 竖屏（720×1280）、1:1 方形（1024×1024）、3:4 封面（900×1200）。'))
    return
  }
  if (rt.mode === 'label') {
    var txt = document.createElement('input')
    txt.placeholder = '输入封面大标题或角标文字…'
    txt.value = rt.labelText || ''
    txt.addEventListener('input', function () {
      rt.labelText = txt.value
      drawRetouchPreview()
    })
    host.appendChild(txt)
    var posRow = el('div', 'chips')
    ;[['top', '顶部'], ['center', '居中'], ['bottom', '底部']].forEach(function (pair) {
      var btn = el('button', 'chip' + (rt.labelPos === pair[0] ? ' on' : ''), pair[1])
      btn.type = 'button'
      btn.addEventListener('click', function () {
        rt.labelPos = pair[0]
        buildRetouchControls()
        drawRetouchPreview()
      })
      posRow.appendChild(btn)
    })
    var bgBtn = el('button', 'chip' + (rt.labelBg ? ' on' : ''), '半透明底条')
    bgBtn.type = 'button'
    bgBtn.addEventListener('click', function () {
      rt.labelBg = !rt.labelBg
      buildRetouchControls()
      drawRetouchPreview()
    })
    posRow.appendChild(bgBtn)
    host.appendChild(posRow)
    var scaleWrap = el('label', 'retouch-slider')
    var scaleTitle = el('span', '', '字号比例：' + rt.fontScale + '%')
    var scaleInput = document.createElement('input')
    scaleInput.type = 'range'
    scaleInput.min = '4'
    scaleInput.max = '14'
    scaleInput.value = String(rt.fontScale)
    scaleInput.addEventListener('input', function () {
      rt.fontScale = Number(scaleInput.value)
      scaleTitle.textContent = '字号比例：' + rt.fontScale + '%'
      drawRetouchPreview()
    })
    scaleWrap.appendChild(scaleTitle)
    scaleWrap.appendChild(scaleInput)
    host.appendChild(scaleWrap)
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
  var titles = {
    crop: '本地修图 · 裁剪与旋转',
    grid: '本地修图 · 2×2 宫格切分',
    color: '本地修图 · 图片调色',
    multiSize: '本地修图 · 智能多尺寸（4 比例）',
    label: '本地修图 · 封面文字标注',
  }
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
    fitMode: 'blur',
    labelText: shot.text || '点击输入封面标题',
    labelPos: 'bottom',
    labelBg: true,
    fontScale: 8,
  }
  q('retouchTitle').textContent = titles[mode] || '本地修图'
  q('retouchApply').textContent =
    mode === 'grid' ? '拆分为 4 个节点' : mode === 'multiSize' ? '生成 4 种尺寸节点' : '保存到画布'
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
    if (rt.mode === 'multiSize') {
      var presets = [
        ['16x9', 1280, 720, '16:9'],
        ['9x16', 720, 1280, '9:16'],
        ['1x1', 1024, 1024, '1:1'],
        ['3x4', 900, 1200, '3:4'],
      ]
      for (var p = 0; p < presets.length; p += 1) {
        var mc = document.createElement('canvas')
        drawFittedRatio(mc.getContext('2d'), mc, rt.image, presets[p][1], presets[p][2], rt.fitMode)
        var col2 = p % 2
        var row2 = Math.floor(p / 2)
        var nodeAdded = await uploadCanvasSlice(
          mc,
          'size-' + presets[p][0] + '.png',
          rt.shot.x + NODE_WIDTH + 80 + col2 * (NODE_WIDTH + 40),
          rt.shot.y + row2 * (NODE_HEIGHT + 30),
        )
        await patchShot(nodeAdded.id, { params: { ratio: presets[p][3] } })
        state.shots.push(nodeAdded)
      }
      renderNodes()
      closeRetouchModal()
      toast('已生成 4 种尺寸节点（16:9 / 9:16 / 1:1 / 3:4）')
      return
    }
    var canvas = q('retouchCanvas')
    var suffix = rt.mode === 'crop' ? 'cropped' : rt.mode === 'label' ? 'labeled' : 'graded'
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

/** 将当前多选的 2~4 张图片节点合成为一张宫格/横向拼图并上传为新节点。 */
async function collageSelectedShots() {
  var picked = state.shots.filter(function (shot) {
    return isSelected(shot.id) && typeOf(shot) === 'image' && Boolean(mediaAsset(shot))
  }).slice(0, 4)
  if (picked.length < 2) {
    toast('请至少选中 2 个已有图片素材的图片节点后再拼图', true)
    return
  }
  try {
    var imgs = []
    for (var i = 0; i < picked.length; i += 1) {
      imgs.push(await loadImageElement(assetUrl(mediaAsset(picked[i]))))
    }
    var cols = picked.length <= 2 ? 2 : 2
    var rows = picked.length <= 2 ? 1 : 2
    var cellW = 640
    var cellH = 640
    var canvas = document.createElement('canvas')
    canvas.width = cols * cellW
    canvas.height = rows * cellH
    var ctx = canvas.getContext('2d')
    ctx.fillStyle = '#141413'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    imgs.forEach(function (img, idx) {
      var col = idx % cols
      var row = Math.floor(idx / cols)
      var tile = document.createElement('canvas')
      drawFittedRatio(tile.getContext('2d'), tile, img, cellW - 12, cellH - 12, 'cover')
      ctx.drawImage(tile, col * cellW + 6, row * cellH + 6)
    })
    var last = picked[picked.length - 1]
    var created = await uploadCanvasSlice(canvas, 'collage-' + picked.length + '.png', last.x + NODE_WIDTH + 80, last.y)
    state.shots.push(created)
    renderNodes()
    selectOnly(created.id)
    toast('已生成 ' + picked.length + ' 图拼接新节点')
  } catch (error) {
    toast('多图拼图失败：' + error.message, true)
  }
}

/* ---------- 轻量多轨时间线编排 ---------- */

function openTimelineModal() {
  if (!state.project) {
    toast('请先新建项目', true)
    return
  }
  renderTimeline()
  q('timelineModal').hidden = false
}

function renderTimeline() {
  var host = q('timelineTracks')
  if (!host) return
  host.textContent = ''
  var items = orderedShots()
  var visuals = items.filter(function (s) {
    var t = typeOf(s)
    return t === 'image' || t === 'video'
  })
  var audios = items.filter(function (s) { return typeOf(s) === 'audio' })
  if (!visuals.length && !audios.length) {
    host.appendChild(el('div', 'empty-note', '当前画布没有画面或音频镜头。'))
    q('timelineSummary').textContent = '0 镜 · 0s'
    return
  }
  var totalSec = 0
  visuals.forEach(function (s) { totalSec += Number(s.duration || (typeOf(s) === 'video' ? 6 : 3)) })
  var missing = visuals.filter(function (s) { return !mediaAsset(s) }).length
  q('timelineSummary').textContent =
    '画面 ' + visuals.length + ' 镜 · 旁白 ' + audios.length + ' 条 · 总时长 ' + totalSec + 's' +
    (missing ? ' · 缺素材 ' + missing + ' 镜' : '')

  var vRow = el('div', 'tl-row')
  vRow.appendChild(el('div', 'tl-label', '画面轨'))
  visuals.forEach(function (shot, index) {
    var dur = Number(shot.duration || (typeOf(shot) === 'video' ? 6 : 3))
    var clip = el('div', 'tl-clip' + (isSelected(shot.id) ? ' on' : '') + (!mediaAsset(shot) ? ' missing' : ''))
    clip.style.width = Math.max(128, Math.min(340, dur * 28)) + 'px'
    clip.appendChild(el('div', 'tl-clip-title', '#' + (index + 1) + ' ' + shotLine(shot)))
    var ctrl = el('div', 'tl-clip-controls')
    var leftBtn = el('button', '', '←')
    leftBtn.type = 'button'
    leftBtn.disabled = index === 0
    leftBtn.addEventListener('click', function (e) {
      e.stopPropagation()
      moveShotBy(shot.id, -1).then(renderTimeline)
    })
    var minusBtn = el('button', '', '-1s')
    minusBtn.type = 'button'
    minusBtn.addEventListener('click', function (e) {
      e.stopPropagation()
      patchShot(shot.id, { duration: Math.max(1, dur - 1) }).then(renderTimeline)
    })
    var plusBtn = el('button', '', '+1s')
    plusBtn.type = 'button'
    plusBtn.addEventListener('click', function (e) {
      e.stopPropagation()
      patchShot(shot.id, { duration: Math.min(60, dur + 1) }).then(renderTimeline)
    })
    var rightBtn = el('button', '', '→')
    rightBtn.type = 'button'
    rightBtn.disabled = index === visuals.length - 1
    rightBtn.addEventListener('click', function (e) {
      e.stopPropagation()
      moveShotBy(shot.id, 1).then(renderTimeline)
    })
    ctrl.appendChild(leftBtn)
    ctrl.appendChild(el('span', '', dur + 's'))
    ctrl.appendChild(minusBtn)
    ctrl.appendChild(plusBtn)
    ctrl.appendChild(rightBtn)
    clip.appendChild(ctrl)
    clip.addEventListener('click', function () {
      selectOnly(shot.id)
      renderTimeline()
    })
    vRow.appendChild(clip)
  })
  host.appendChild(vRow)

  if (audios.length) {
    var aRow = el('div', 'tl-row')
    aRow.appendChild(el('div', 'tl-label', '旁白轨'))
    audios.forEach(function (shot) {
      var dur = Number(shot.duration || 3)
      var clip = el('div', 'tl-clip audio' + (isSelected(shot.id) ? ' on' : ''))
      clip.style.width = Math.max(120, Math.min(320, dur * 28)) + 'px'
      clip.appendChild(el('div', 'tl-clip-title', '🔊 ' + shotLine(shot)))
      var src = shot.refShotId ? shotById(shot.refShotId) : null
      clip.appendChild(el('div', 'tl-clip-controls', dur + 's' + (src ? ' · 绑 #' + src.seq : '')))
      clip.addEventListener('click', function () {
        selectOnly(shot.id)
        renderTimeline()
      })
      aRow.appendChild(clip)
    })
    host.appendChild(aRow)
  }
}

/* ---------- 导演台（景别 / 视角 / 运镜 / 光影可视化编排） ---------- */

var DIRECTOR_OPTIONS = [
  ['shot', '景别', ['远景', '全景', '中景', '近景', '特写', '微距']],
  ['angle', '视角', ['平视', '仰拍', '俯拍', '航拍', '过肩视角']],
  ['move', '运镜', ['固定机位', '缓慢推近', '平稳拉远', '环绕运镜', '跟随拍摄', '横摇镜头']],
  ['light', '光影氛围', ['自然日光', '黄金时刻逆光', '影棚柔光', '雨夜霓虹冷调', '电影感暗调']],
]

var directorState = { shot: '中景', angle: '平视', move: '缓慢推近', light: '电影感暗调' }

function updateDirectorPreview() {
  var subj = (q('directorSubject').value || '').trim()
  var parts = [directorState.shot, directorState.angle, subj || '画面主体清晰居中', directorState.move, directorState.light]
  q('directorPreview').value = parts.filter(Boolean).join('，')
}

function openDirectorModal() {
  var host = q('directorGrid')
  host.textContent = ''
  DIRECTOR_OPTIONS.forEach(function (group) {
    var row = el('div', 'director-row')
    row.appendChild(el('span', '', group[1]))
    var chips = el('div', 'chips')
    group[2].forEach(function (label) {
      var btn = el('button', 'chip' + (directorState[group[0]] === label ? ' on' : ''), label)
      btn.type = 'button'
      btn.addEventListener('click', function () {
        directorState[group[0]] = label
        openDirectorModal()
      })
      chips.appendChild(btn)
    })
    row.appendChild(chips)
    host.appendChild(row)
  })
  updateDirectorPreview()
  q('directorModal').hidden = false
}

async function applyDirectorToSelected() {
  if (!state.selected.length) {
    toast('请先在画布选中一个节点', true)
    return
  }
  var prompt = q('directorPreview').value.trim()
  if (!prompt) return
  var id = state.selected[state.selected.length - 1]
  await patchShot(id, { prompt: prompt })
  renderNodes()
  q('directorModal').hidden = true
  toast('已把导演台镜头语言写入选中节点')
}

async function createNodeFromDirector(type) {
  if (!state.project) {
    toast('请先新建项目', true)
    return
  }
  var prompt = q('directorPreview').value.trim()
  var x = 160
  if (state.shots.length) x = Math.max.apply(null, state.shots.map(function (s) { return s.x })) + NODE_WIDTH + 80
  var shot = await createNodeAt(type, x, 120, { prompt: prompt })
  if (shot) {
    q('directorModal').hidden = true
    toast('已创建' + (type === 'video' ? '视频' : '图片') + '节点')
  }
}

/* ---------- 分镜连贯预演播放器（声画同步 Animatic Preview） ---------- */

function stopAnimaticTimer() {
  if (state.animatic && state.animatic.timer) {
    window.clearTimeout(state.animatic.timer)
    state.animatic.timer = 0
  }
}

function closeAnimatic() {
  stopAnimaticTimer()
  var vid = q('animaticVideo')
  if (vid && vid.src && typeof vid.pause === 'function') {
    try { vid.pause() } catch (error) { /* jsdom 未实现媒体 pause */ }
  }
  var aud = q('animaticAudio')
  if (aud && aud.src && typeof aud.pause === 'function') {
    try { aud.pause() } catch (error) { /* jsdom 未实现媒体 pause */ }
  }
  if (q('animaticModal')) q('animaticModal').hidden = true
  state.animatic.playing = false
}

function openAnimatic() {
  var visualShots = orderedShots().filter(function (shot) {
    var t = typeOf(shot)
    return t === 'image' || t === 'video'
  })
  if (!visualShots.length) {
    toast('当前画布没有可预演的图片或视频镜头', true)
    return
  }
  state.animatic = { items: visualShots, index: 0, playing: true, muted: state.animatic.muted || false, timer: 0 }
  q('animaticModal').hidden = false
  renderAnimaticFrame()
}

function renderAnimaticFrame() {
  stopAnimaticTimer()
  var items = state.animatic.items
  if (!items.length) return
  var idx = Math.max(0, Math.min(state.animatic.index, items.length - 1))
  state.animatic.index = idx
  var shot = items[idx]
  var type = typeOf(shot)
  var assetId = mediaAsset(shot)
  var img = q('animaticImage')
  var vid = q('animaticVideo')
  var aud = q('animaticAudio')
  var empty = q('animaticEmpty')
  var sub = q('animaticSubtitle')

  img.hidden = true
  vid.hidden = true
  empty.hidden = true
  if (vid.src && typeof vid.pause === 'function') {
    try { vid.pause() } catch (error) { /* jsdom 未实现媒体 pause */ }
  }
  if (aud && aud.src && typeof aud.pause === 'function') {
    try { aud.pause() } catch (error) { /* jsdom 未实现媒体 pause */ }
  }

  var muted = Boolean(state.animatic.muted)
  vid.muted = muted
  if (q('animaticMute')) q('animaticMute').textContent = muted ? '已静音' : '声音开'

  if (!assetId) {
    empty.hidden = false
    empty.textContent = '镜头 #' + (idx + 1) + ' 尚未生成素材：' + shotLine(shot)
  } else if (type === 'video') {
    vid.hidden = false
    vid.src = assetUrl(assetId)
    if (state.animatic.playing && typeof vid.play === 'function') {
      try { var p = vid.play(); if (p && p.catch) p.catch(function () {}) } catch (error) { /* 忽略自动播放限制 */ }
    }
  } else {
    img.hidden = false
    img.src = assetUrl(assetId)
  }

  var linkedAudio = state.shots.find(function (s) {
    return typeOf(s) === 'audio' && s.refShotId === shot.id
  })
  if (aud && linkedAudio && mediaAsset(linkedAudio) && !muted) {
    aud.src = assetUrl(mediaAsset(linkedAudio))
    aud.muted = false
    if (state.animatic.playing && typeof aud.play === 'function') {
      try { var ap = aud.play(); if (ap && ap.catch) ap.catch(function () {}) } catch (error) { /* 忽略自动播放限制 */ }
    }
  }

  var caption = (shot.text || '').trim() || (linkedAudio && linkedAudio.text ? linkedAudio.text.trim() : '')
  if (caption) {
    sub.hidden = false
    sub.textContent = caption
  } else {
    sub.hidden = true
  }

  var durationSec = Number(shot.duration || (type === 'video' ? 6 : 3))
  q('animaticCounter').textContent = (idx + 1) + ' / ' + items.length
  q('animaticHint').textContent = nodeName(shot) + ' · ' + durationSec + 's'
  q('animaticToggle').textContent = state.animatic.playing ? '暂停' : '播放'
  q('animaticBarFill').style.width = Math.round(((idx + 1) / items.length) * 100) + '%'

  if (state.animatic.playing) {
    state.animatic.timer = window.setTimeout(function () {
      if (!state.animatic.playing) return
      if (state.animatic.index + 1 < items.length) {
        state.animatic.index += 1
        renderAnimaticFrame()
      } else {
        state.animatic.playing = false
        q('animaticToggle').textContent = '重播'
      }
    }, Math.max(1200, Math.min(durationSec * 1000, 12000)))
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
  var preflight = q('renderPreflight')
  if (preflight) {
    var visuals = orderedShots().filter(function (s) { return s.type === 'image' || s.type === 'video' })
    var readyVisuals = visuals.filter(function (s) { return Boolean(mediaAsset(s)) })
    var missingCount = visuals.length - readyVisuals.length
    var totalSec = readyVisuals.reduce(function (sum, s) { return sum + Number(s.duration || (s.type === 'video' ? 6 : 3)) }, 0)
    var audioCount = state.shots.filter(function (s) { return s.type === 'audio' && Boolean(mediaAsset(s)) }).length
    preflight.hidden = false
    preflight.textContent =
      '导出自检：有效画面 ' + readyVisuals.length + ' 镜 · 预计 ' + totalSec + 's · 可用配音 ' + audioCount + ' 条' +
      (missingCount ? ' · 跳过无素材 ' + missingCount + ' 镜' : '')
    preflight.className = 'story-summary' + (!readyVisuals.length || missingCount ? ' has-warn' : '')
  }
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
