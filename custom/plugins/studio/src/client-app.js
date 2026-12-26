(function () {
  'use strict'
  var WORKS_PAGE_SIZE = 24
  var state = {
    mode: 'image',
    overview: null,
    profile: null,
    videoProfile: null,
    ratio: '',
    sizeId: '',
    count: 1,
    duration: 6,
    resolution: '768P',
    referenceId: '',
    results: [],
    works: [],
    worksTotal: 0,
    worksOffset: 0,
    worksKind: '',
    worksLoading: false,
    selectedWorkIds: {},
    singleImportId: '',
    viewer: null,
    pollTimer: 0,
    pollFails: 0,
    hadActiveJobs: false,
    toastTimer: 0
  }

  function q(id) { return document.getElementById(id) }

  function el(tag, cls, text) {
    var node = document.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined && text !== null) node.textContent = text
    return node
  }

  function clear(node) {
    if (!node) return
    while (node.firstChild) node.removeChild(node.firstChild)
  }

  async function api(path, options) {
    var response = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {}))
    var payload = null
    try { payload = await response.json() } catch (error) { payload = null }
    if (!response.ok) throw new Error((payload && payload.error) || ('请求失败（' + response.status + '）'))
    return payload
  }

  function fmtTime(ts) {
    var date = new Date(ts)
    var pad = function (value) { return value < 10 ? '0' + value : String(value) }
    return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
  }

  function fmtBytes(bytes) {
    if (!bytes) return '0 B'
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB'
    return (bytes / 1024 / 1024).toFixed(1) + ' MB'
  }

  function toast(message, isError) {
    var box = q('toast')
    box.textContent = message
    box.className = 'toast' + (isError ? ' error' : '')
    box.hidden = false
    window.clearTimeout(state.toastTimer)
    state.toastTimer = window.setTimeout(function () { box.hidden = true }, 3600)
  }

  function setTags(host, tags) {
    clear(host)
    tags.forEach(function (entry) {
      host.appendChild(el('span', 'tag' + (entry.accent ? ' accent' : ''), entry.text))
    })
  }

  var STATUS_TEXT = { queued: '排队中', running: '生成中', succeeded: '已完成', failed: '失败', canceled: '已取消' }
  var KIND_TEXT = { image: 'IMAGE', video: 'VIDEO', audio: 'AUDIO', document: 'DOC' }

  var MINIMAX_VOICES = [
    ['', '默认音色'],
    ['male-qn-qingse', '青涩男声 (MiniMax)'],
    ['female-shaonv', '少女音色 (MiniMax)'],
    ['female-yujie', '御姐音色 (MiniMax)'],
    ['presenter_male', '男播音 (MiniMax)'],
    ['presenter_female', '女播音 (MiniMax)']
  ]
  var OPENAI_VOICES = [
    ['', '默认音色'],
    ['alloy', 'Alloy (OpenAI)'],
    ['nova', 'Nova (OpenAI)'],
    ['echo', 'Echo (OpenAI)']
  ]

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
    if ((type === 'dsh-studio-theme' || type === 'dsh-kb-theme') && event.data.theme) applyTheme(event.data.theme)
  })

  /* ---------- 参数区 ---------- */

  function fillSelect(select, rows, emptyText) {
    clear(select)
    if (!rows.length) {
      var empty = el('option', '', emptyText)
      empty.value = ''
      select.appendChild(empty)
      select.disabled = true
      return false
    }
    select.disabled = false
    rows.forEach(function (row) {
      var option = el('option', '', row.model + (row.active ? '（当前）' : ''))
      option.value = row.id
      select.appendChild(option)
    })
    return true
  }

  function renderModelSelect() {
    var select = q('modelSelect')
    var profiles = (state.overview && state.overview.profiles) || []
    if (!fillSelect(select, profiles, '尚未配置图片模型')) return
    var active = profiles.filter(function (row) { return row.id === (state.profile && state.profile.id) })[0]
    select.value = (active || profiles[0]).id
  }

  function renderVideoModelSelect() {
    var select = q('videoModelSelect')
    var profiles = (state.overview && state.overview.videoProfiles) || []
    if (!fillSelect(select, profiles, '尚未配置视频模型')) return
    var active = profiles.filter(function (row) { return row.id === (state.videoProfile && state.videoProfile.id) })[0]
    select.value = (active || profiles[0]).id
  }

  function applyVideoProfile(profileId) {
    var profiles = (state.overview && state.overview.videoProfiles) || []
    var profile = profiles.filter(function (row) { return row.id === profileId })[0] || profiles[0] || null
    state.videoProfile = profile
    var host = q('videoCapabilityHint')
    if (!profile) {
      clear(host)
      host.appendChild(el('div', 'callout', '尚未配置视频模型。请在「系统设置 → 模型 → 视频生成」中添加，例如 MiniMax 海螺视频。'))
    } else {
      setTags(host, [
        { text: profile.providerLabel, accent: true },
        { text: profile.model },
        { text: '文生视频' },
        { text: profile.supportsFirstFrame ? '首帧图生视频' : '不支持首帧' }
      ])
    }
    renderVideoDurations()
    renderVideoResolutions()
    updateSummary()
  }

  function applyProfile(profileId) {
    var profiles = (state.overview && state.overview.profiles) || []
    var profile = profiles.filter(function (row) { return row.id === profileId })[0] || profiles[0] || null
    state.profile = profile
    var host = q('capabilityHint')
    if (!profile) {
      clear(host)
      host.appendChild(el('div', 'callout', '尚未配置图片模型。请在「系统设置 → 模型」中添加一个图片生成模型并保存密钥。'))
      clear(q('ratioRow'))
      clear(q('countRow'))
      clear(q('sizeSelect'))
      updateSummary()
      return
    }
    setTags(host, [
      { text: profile.presetLabel, accent: true },
      { text: '单次最多 ' + profile.maxCount + ' 张' },
      { text: profile.negativePrompt === 'merged' ? '反向词并入正向' : '原生反向词' },
      { text: profile.supportsReference ? '支持参考图' : '不支持参考图' }
    ])
    if (state.mode !== 'video' && !profile.supportsReference) state.referenceId = ''
    renderRatios()
    renderCounts()
    syncModeUI()
  }

  function renderRatios() {
    var row = q('ratioRow')
    clear(row)
    if (!state.profile) return
    var seen = {}
    var ratios = []
    state.profile.sizes.forEach(function (size) {
      if (seen[size.ratio]) return
      seen[size.ratio] = true
      ratios.push(size.ratio)
    })
    if (ratios.indexOf(state.ratio) < 0) state.ratio = ratios[0] || ''
    ratios.forEach(function (ratio) {
      var button = el('button', 'chip ratio-chip' + (ratio === state.ratio ? ' active' : ''))
      button.type = 'button'
      var box = el('i')
      var parts = String(ratio).split(':')
      box.style.aspectRatio = parts.length === 2 && Number(parts[0]) && Number(parts[1])
        ? Number(parts[0]) + ' / ' + Number(parts[1])
        : '1 / 1'
      button.appendChild(box)
      button.appendChild(el('span', '', ratio))
      button.addEventListener('click', function () {
        state.ratio = ratio
        renderRatios()
      })
      row.appendChild(button)
    })
    renderSizes()
  }

  function renderSizes() {
    var select = q('sizeSelect')
    clear(select)
    var sizes = (state.profile ? state.profile.sizes : []).filter(function (size) { return size.ratio === state.ratio })
    sizes.forEach(function (size) {
      var option = el('option', '', size.label + '  ·  ' + size.size)
      option.value = size.id
      select.appendChild(option)
    })
    if (sizes.length > 0) {
      var keep = sizes.filter(function (size) { return size.id === state.sizeId })[0]
      state.sizeId = (keep || sizes[0]).id
      select.value = state.sizeId
    }
    updateSummary()
  }

  function renderCounts() {
    var row = q('countRow')
    clear(row)
    var max = state.profile ? state.profile.maxCount : 1
    if (state.count > max) state.count = max
    for (var index = 1; index <= max; index += 1) {
      var button = el('button', 'chip' + (index === state.count ? ' active' : ''), index + ' 张')
      button.type = 'button'
      button.setAttribute('data-count', String(index))
      button.addEventListener('click', function (event) {
        state.count = Number(event.currentTarget.getAttribute('data-count'))
        renderCounts()
        updateSummary()
      })
      row.appendChild(button)
    }
    updateSummary()
  }

  function renderVideoDurations() {
    var row = q('videoDurationRow')
    clear(row)
    var durations = (state.videoProfile && state.videoProfile.durations) || [6, 10]
    if (durations.indexOf(state.duration) < 0) state.duration = durations[0] || 6
    durations.forEach(function (value) {
      var button = el('button', 'chip' + (value === state.duration ? ' active' : ''), value + ' 秒')
      button.type = 'button'
      button.addEventListener('click', function () {
        state.duration = value
        renderVideoDurations()
        updateSummary()
      })
      row.appendChild(button)
    })
  }

  function renderVideoResolutions() {
    var row = q('videoResolutionRow')
    clear(row)
    var resolutions = (state.videoProfile && state.videoProfile.resolutions) || ['768P', '1080P']
    if (resolutions.indexOf(state.resolution) < 0) state.resolution = resolutions[0] || '768P'
    resolutions.forEach(function (value) {
      var button = el('button', 'chip' + (value === state.resolution ? ' active' : ''), value)
      button.type = 'button'
      button.addEventListener('click', function () {
        state.resolution = value
        renderVideoResolutions()
        updateSummary()
      })
      row.appendChild(button)
    })
  }

  function updateSummary() {
    var parts = []
    if (state.mode === 'video') {
      if (state.videoProfile) {
        parts.push('视频')
        parts.push(state.videoProfile.model)
        parts.push(state.duration + ' 秒')
        parts.push(state.resolution)
      } else {
        parts.push('视频 · 待配置模型')
      }
    } else if (state.profile) {
      var size = state.profile.sizes.filter(function (row) { return row.id === state.sizeId })[0]
      parts.push('图片')
      parts.push(state.profile.model)
      parts.push(size ? size.label : state.sizeId)
      parts.push(state.count + ' 张')
    } else {
      parts.push('图片 · 待配置模型')
    }
    q('generateSummary').textContent = parts.join('  ·  ')
  }

  var IMAGE_PILLS = ['电影感', '商业产品摄影', '暖光人像', '国风插画', '赛博霓虹', '浅景深']
  var VIDEO_PILLS = ['缓慢推近', '环绕运镜', '固定机位', '跟随拍摄', '平滑摇镜', '慢动作']
  var SPEECH_TEMPLATES = [
    ['科普开场', '今天用一分钟时间，带你把这件事的核心原理彻底讲清楚。'],
    ['产品旁白', '极简设计，轻盈上手。每一处细节，都为更高效的日常体验而生。'],
    ['故事独白', '那盏灯亮起来的时候，我就知道，一切终于迎来了转机。'],
  ]

  function renderStudioPills() {
    var host = q('studioPromptPills')
    if (!host) return
    clear(host)
    var words = state.mode === 'video' ? VIDEO_PILLS : IMAGE_PILLS
    words.forEach(function (word) {
      var btn = el('button', 'pill-tag', '+ ' + word)
      btn.type = 'button'
      btn.addEventListener('click', function () {
        var input = q('promptInput')
        var cur = input.value.trim()
        if (cur.indexOf(word) >= 0) return
        input.value = cur ? cur + '，' + word : word
        q('promptCount').textContent = String(input.value.length)
        input.focus()
      })
      host.appendChild(btn)
    })
  }

  function renderSpeechTemplates() {
    var host = q('speechTemplates')
    if (!host) return
    clear(host)
    SPEECH_TEMPLATES.forEach(function (pair) {
      var btn = el('button', 'pill-tag', pair[0])
      btn.type = 'button'
      btn.addEventListener('click', function () {
        q('speechText').value = pair[1]
        q('speechCount').textContent = String(pair[1].length)
      })
      host.appendChild(btn)
    })
  }

  function syncModeUI() {
    var isVideo = state.mode === 'video'
    document.documentElement.setAttribute('data-mode', state.mode)
    q('modePill').textContent = isVideo ? 'VIDEO' : 'IMAGE'
    q('imageModelField').hidden = isVideo
    q('videoModelField').hidden = !isVideo
    q('negativeField').hidden = isVideo
    q('ratioField').hidden = isVideo
    q('sizeField').hidden = isVideo
    q('countField').hidden = isVideo
    q('videoResolutionField').hidden = !isVideo
    q('videoDurationField').hidden = !isVideo
    q('referenceField').hidden = isVideo ? false : !(state.profile && state.profile.supportsReference)
    q('referenceName').textContent = isVideo ? '首帧参考图' : '参考图'
    q('referenceHint').textContent = isVideo
      ? '可选：上传或选择一张图作为首帧，模型会从这一帧开始运动。'
      : '在「作品」里点开一张图，可直接用作参考图或图生视频。'
    q('generateBtn').textContent = isVideo ? '开始生成视频' : '开始生成图片'
    renderStudioPills()
    updateSummary()
  }

  /* ---------- 参考图 ---------- */

  function renderReference() {
    var host = q('refPreview')
    clear(host)
    if (!state.referenceId) {
      host.className = 'ref-box'
      host.textContent = '未选择'
      return
    }
    host.className = 'ref-box filled'
    var image = el('img')
    image.src = '/studio-api/asset?id=' + encodeURIComponent(state.referenceId)
    image.alt = '参考图'
    host.appendChild(image)
  }

  async function uploadReference(file) {
    var status = q('drawError')
    status.textContent = ''
    if (!file) return
    if (file.size > 16 * 1024 * 1024) {
      status.textContent = '参考图不能超过 16MB'
      return
    }
    var base64 = await new Promise(function (resolve, reject) {
      var reader = new FileReader()
      reader.onload = function () {
        var result = String(reader.result || '')
        resolve(result.slice(result.indexOf(',') + 1))
      }
      reader.onerror = function () { reject(new Error('读取文件失败')) }
      reader.readAsDataURL(file)
    })
    try {
      var payload = await api('/studio-api/assets/upload', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, contentBase64: base64 }),
      })
      state.referenceId = payload.asset.id
      renderReference()
      toast('已上传参考图')
    } catch (error) {
      status.textContent = error.message
    }
  }

  /* ---------- 生成与任务 ---------- */

  function fillFormFromJob(job) {
    if (!job) return
    var isVideo = job.kind === 'video'
    switchTab(isVideo ? 'video' : 'draw')
    q('promptInput').value = job.prompt || ''
    q('promptCount').textContent = String((job.prompt || '').length)
    if (isVideo) {
      if (job.profileId) applyVideoProfile(job.profileId)
      q('videoModelSelect').value = (state.videoProfile && state.videoProfile.id) || ''
      if (job.duration) state.duration = job.duration
      if (job.resolution) state.resolution = job.resolution
      renderVideoDurations()
      renderVideoResolutions()
    } else {
      if (job.profileId) applyProfile(job.profileId)
      q('modelSelect').value = (state.profile && state.profile.id) || ''
      q('negativeInput').value = job.negativePrompt || ''
      if (state.profile && job.size) {
        var hit = state.profile.sizes.filter(function (row) { return row.id === job.size || row.size === job.size })[0]
        if (hit) {
          state.ratio = hit.ratio
          state.sizeId = hit.id
          renderRatios()
        }
      }
      if (job.count) {
        state.count = job.count
        renderCounts()
      }
    }
    state.referenceId = job.referenceId || ''
    renderReference()
    updateSummary()
    toast('已回填参数，微调后即可重新生成')
    q('promptInput').focus()
  }

  async function generate() {
    var button = q('generateBtn')
    var status = q('drawError')
    status.textContent = ''
    var prompt = q('promptInput').value.trim()
    if (!prompt) {
      status.textContent = '请先填写提示词'
      q('promptInput').focus()
      return
    }
    var payload
    if (state.mode === 'video') {
      if (!state.videoProfile) {
        status.textContent = '尚未配置视频生成模型，请先在「系统设置 → 模型 → 视频生成」中添加'
        return
      }
      payload = {
        kind: 'video',
        prompt: prompt,
        duration: state.duration,
        resolution: state.resolution,
        profileId: state.videoProfile.id,
        referenceId: state.referenceId,
      }
    } else {
      if (!state.profile) {
        status.textContent = '尚未配置图片生成模型，请先在「系统设置 → 模型」中添加'
        return
      }
      payload = {
        kind: 'image',
        prompt: prompt,
        negativePrompt: q('negativeInput').value.trim(),
        sizeId: state.sizeId,
        count: state.count,
        profileId: state.profile.id,
        referenceId: state.referenceId,
      }
    }
    button.disabled = true
    try {
      await api('/studio-api/generate', { method: 'POST', body: JSON.stringify(payload) })
      toast(state.mode === 'video' ? '视频任务已排队' : '已排队，生成中…')
      await refreshJobs()
      startPolling()
    } catch (error) {
      status.textContent = error.message
      toast(error.message, true)
    } finally {
      button.disabled = false
    }
  }

  function scheduleNextPoll(delayMs) {
    window.clearTimeout(state.pollTimer)
    state.pollTimer = window.setTimeout(function () {
      state.pollTimer = 0
      if (!document.hidden) {
        refreshJobs()
      } else {
        scheduleNextPoll(delayMs)
      }
    }, delayMs)
  }

  function startPolling() {
    if (state.pollTimer) return
    state.pollFails = 0
    refreshJobs()
  }

  function stopPolling() {
    if (!state.pollTimer) return
    window.clearTimeout(state.pollTimer)
    state.pollTimer = 0
  }

  async function refreshJobs() {
    try {
      var payload = await api('/studio-api/jobs?limit=12')
      state.pollFails = 0
      var items = payload.items || []
      renderJobs(items)
      var active = items.some(function (job) { return job.status === 'queued' || job.status === 'running' })
      if (!active) {
        stopPolling()
        await loadLatestAssets(items)
        if (state.hadActiveJobs) {
          state.hadActiveJobs = false
          await loadOverview()
        }
      } else {
        state.hadActiveJobs = true
        scheduleNextPoll(1500)
      }
    } catch (error) {
      state.pollFails += 1
      q('queueHint').textContent = '队列刷新失败：' + error.message
      var backoff = Math.min(12000, 1500 * Math.pow(2, Math.min(state.pollFails, 3)))
      scheduleNextPoll(backoff)
    }
  }

  function renderJobs(items) {
    var host = q('jobList')
    clear(host)
    if (!items.length) {
      host.appendChild(el('div', 'empty', '队列空闲，生成任务会出现在这里'))
      q('queueHint').textContent = ''
      return
    }
    var active = items.filter(function (job) { return job.status === 'queued' || job.status === 'running' }).length
    q('queueHint').textContent = active ? active + ' 个进行中 · 共 ' + items.length + ' 条' : '共 ' + items.length + ' 条记录'
    items.forEach(function (job) {
      var row = el('div', 'job')
      row.appendChild(el('span', 'dot ' + job.status))
      var info = el('div', 'info')
      info.appendChild(el('div', 'prompt', job.prompt))
      var parts = job.kind === 'video'
        ? ['视频', job.model, job.resolution || job.size, (job.duration || 6) + 's', job.ratio || '', fmtTime(job.createdAt)].filter(Boolean)
        : ['图片', job.model, job.size, job.count + ' 张', fmtTime(job.createdAt)]
      info.appendChild(el('div', 'sub', parts.join(' · ')))
      if (job.error) info.appendChild(el('div', 'sub errored', job.error))
      row.appendChild(info)
      row.appendChild(el('span', 'badge ' + job.status, STATUS_TEXT[job.status] || job.status))
      var fill = el('button', 'ghost', '回填')
      fill.type = 'button'
      fill.title = '把此任务的参数填回左侧编辑框'
      fill.addEventListener('click', function () { fillFormFromJob(job) })
      row.appendChild(fill)
      if (job.status === 'queued' || job.status === 'running') {
        var cancel = el('button', 'ghost', '取消')
        cancel.type = 'button'
        cancel.addEventListener('click', async function () {
          try {
            await api('/studio-api/jobs/cancel', { method: 'POST', body: JSON.stringify({ id: job.id }) })
            await refreshJobs()
          } catch (error) {
            q('drawError').textContent = error.message
          }
        })
        row.appendChild(cancel)
      } else {
        var retry = el('button', 'ghost', '重试')
        retry.type = 'button'
        retry.addEventListener('click', async function () {
          try {
            await api('/studio-api/generate', {
              method: 'POST',
              body: JSON.stringify(job.kind === 'video' ? {
                kind: 'video',
                prompt: job.prompt,
                duration: job.duration || 6,
                resolution: job.resolution || '768P',
                ratio: job.ratio || undefined,
                profileId: job.profileId,
                referenceId: job.referenceId,
              } : {
                kind: 'image',
                prompt: job.prompt,
                negativePrompt: job.negativePrompt,
                sizeId: job.size,
                count: job.count,
                profileId: job.profileId,
                referenceId: job.referenceId,
              }),
            })
            toast('已重新排队')
            startPolling()
          } catch (error) {
            q('drawError').textContent = error.message
          }
        })
        row.appendChild(retry)
      }
      host.appendChild(row)
    })
  }

  async function loadLatestAssets(items) {
    var ids = []
    items.forEach(function (job) {
      if (job.status !== 'succeeded') return
      ;(job.assetIds || []).forEach(function (id) {
        if (ids.indexOf(id) < 0) ids.push(id)
      })
    })
    if (!ids.length) {
      state.results = []
      renderResults()
      return
    }
    try {
      var payload = await api('/studio-api/assets?limit=40')
      var map = {}
      ;(payload.items || []).forEach(function (asset) { map[asset.id] = asset })
      state.results = ids.map(function (id) { return map[id] }).filter(Boolean).slice(0, 8)
      renderResults()
    } catch (error) {
      q('resultHint').textContent = error.message
    }
  }

  function renderResults() {
    var host = q('resultGrid')
    clear(host)
    if (!state.results.length) {
      q('resultHint').textContent = '尚未生成'
      host.appendChild(el('div', 'empty', '生成的图片与视频会在这里直接出现，悬停可查看、下载或用作参考图'))
      return
    }
    q('resultHint').textContent = '最近 ' + state.results.length + ' 份素材'
    state.results.forEach(function (asset) { host.appendChild(assetCard(asset, false)) })
  }

  /* ---------- 素材卡片 ---------- */

  function openViewer(asset) {
    state.viewer = asset
    var url = '/studio-api/asset?id=' + encodeURIComponent(asset.id)
    var image = q('viewerImage')
    var video = q('viewerVideo')
    var audio = q('viewerAudio')
    image.hidden = true
    video.hidden = true
    if (audio) audio.hidden = true
    video.pause && video.pause()
    if (audio && audio.pause) audio.pause()
    if (asset.kind === 'video') {
      image.removeAttribute('src')
      if (audio) audio.removeAttribute('src')
      video.hidden = false
      video.src = url
    } else if (asset.kind === 'audio' && audio) {
      image.removeAttribute('src')
      video.removeAttribute('src')
      audio.hidden = false
      audio.src = url
    } else {
      video.removeAttribute('src')
      if (audio) audio.removeAttribute('src')
      image.hidden = false
      image.src = url
    }
    var isImage = asset.kind === 'image'
    q('viewerRef').hidden = !isImage
    q('viewerVideoBtn').hidden = !isImage
    q('viewerDownload').href = url + '&download=1'
    q('viewerTitle').textContent = (asset.prompt || asset.title || '未命名') + ' · ' + fmtBytes(asset.bytes) + ' · ' + fmtTime(asset.createdAt)
    q('viewer').hidden = false
  }

  function closeViewer() {
    q('viewer').hidden = true
    q('viewerVideo').pause && q('viewerVideo').pause()
    var audio = q('viewerAudio')
    if (audio && audio.pause) audio.pause()
    state.viewer = null
  }

  function showMissing(media) {
    clear(media)
    media.appendChild(el('div', 'media-note', '素材文件已丢失'))
  }

  function selectedWorkIdList() {
    return Object.keys(state.selectedWorkIds).filter(function (id) { return Boolean(state.selectedWorkIds[id]) })
  }

  function updateWorksBatchBar() {
    var ids = selectedWorkIdList()
    var bar = q('worksBatchBar')
    if (bar) bar.hidden = ids.length === 0
    var count = q('worksSelectedCount')
    if (count) count.textContent = '已选 ' + ids.length + ' 项'
    var allBtn = q('worksSelectAllBtn')
    if (allBtn) {
      var allPicked = state.works.length > 0 && state.works.every(function (item) { return Boolean(state.selectedWorkIds[item.id]) })
      allBtn.textContent = allPicked ? '取消全选' : '全选当前页'
    }
  }

  function assetCard(asset, manageable) {
    var isPicked = manageable && Boolean(state.selectedWorkIds[asset.id])
    var card = el('div', 'card' + (isPicked ? ' picked' : ''))
    var url = '/studio-api/asset?id=' + encodeURIComponent(asset.id)
    var mediaCls = asset.kind === 'video' ? 'media video' : asset.kind === 'audio' ? 'media audio' : 'media'
    var media = el('div', mediaCls)
    media.appendChild(el('span', 'kind', KIND_TEXT[asset.kind] || 'FILE'))
    if (manageable) {
      var pick = document.createElement('input')
      pick.type = 'checkbox'
      pick.className = 'card-check'
      pick.checked = isPicked
      pick.title = '选择素材'
      pick.addEventListener('click', function (event) { event.stopPropagation() })
      pick.addEventListener('change', function () {
        if (pick.checked) state.selectedWorkIds[asset.id] = true
        else delete state.selectedWorkIds[asset.id]
        card.classList.toggle('picked', pick.checked)
        updateWorksBatchBar()
      })
      media.appendChild(pick)
    }
    if (asset.kind === 'video') {
      var video = el('video')
      video.src = url
      video.controls = true
      video.preload = 'metadata'
      video.addEventListener('error', function () { showMissing(media) })
      media.appendChild(video)
    } else if (asset.kind === 'audio') {
      var audioWrap = el('div', 'audio-box')
      audioWrap.appendChild(el('span', 'audio-label', asset.model || '配音素材'))
      var audio = el('audio')
      audio.src = url
      audio.controls = true
      audio.preload = 'metadata'
      audioWrap.appendChild(audio)
      media.appendChild(audioWrap)
    } else {
      var image = el('img')
      image.src = url + '&thumb=1'
      image.alt = asset.title || '作品'
      image.loading = 'lazy'
      image.addEventListener('click', function () { openViewer(asset) })
      image.addEventListener('error', function () { showMissing(media) })
      media.appendChild(image)
    }
    var overlay = el('div', asset.kind === 'video' || asset.kind === 'audio' ? 'overlay top' : 'overlay')
    var preview = el('button', '', '查看')
    preview.type = 'button'
    preview.addEventListener('click', function () { openViewer(asset) })
    overlay.appendChild(preview)
    var download = el('a', '', '下载')
    download.href = url + '&download=1'
    overlay.appendChild(download)
    if (asset.kind === 'image') {
      var reference = el('button', 'push', '参考')
      reference.type = 'button'
      reference.title = '用作参考图'
      reference.addEventListener('click', function () {
        state.referenceId = asset.id
        switchTab('draw')
        renderReference()
        toast('已设为参考图')
      })
      overlay.appendChild(reference)
    }
    media.appendChild(overlay)
    card.appendChild(media)
    var body = el('div', 'meta')
    body.appendChild(el('div', 'title', asset.prompt || asset.title || '未命名'))
    body.appendChild(el('div', 'sub', (KIND_TEXT[asset.kind] || 'FILE') + ' · ' + fmtBytes(asset.bytes) + ' · ' + fmtTime(asset.createdAt)))
    if (manageable) {
      var row = el('div', 'chips')
      if (asset.prompt && (asset.kind === 'image' || asset.kind === 'video')) {
        var reuse = el('button', 'chip', '复用提示词')
        reuse.type = 'button'
        reuse.addEventListener('click', function () {
          switchTab(asset.kind === 'video' ? 'video' : 'draw')
          q('promptInput').value = asset.prompt || ''
          q('promptCount').textContent = String((asset.prompt || '').length)
          if (asset.kind === 'image' && asset.negativePrompt) q('negativeInput').value = asset.negativePrompt
          toast('已填入编辑框')
          q('promptInput').focus()
        })
        row.appendChild(reuse)
      }
      var remove = el('button', 'chip', '删除')
      remove.type = 'button'
      remove.addEventListener('click', async function () {
        if (!window.confirm('删除后无法恢复，确定删除这份作品？')) return
        try {
          await api('/studio-api/assets?id=' + encodeURIComponent(asset.id), { method: 'DELETE' })
          delete state.selectedWorkIds[asset.id]
          state.works = state.works.filter(function (item) { return item.id !== asset.id })
          state.worksTotal = Math.max(0, state.worksTotal - 1)
          state.results = state.results.filter(function (item) { return item.id !== asset.id })
          renderWorks()
          renderResults()
          loadStats()
          toast('已删除')
        } catch (error) {
          q('worksHint').textContent = error.message
        }
      })
      row.appendChild(remove)
      body.appendChild(row)
    }
    card.appendChild(body)
    return card
  }

  /* ---------- 作品列表（分页 / 批量删除 / 批量导入画布） ---------- */

  async function loadStorageStats() {
    var box = q('storageStatsText')
    if (!box) return
    try {
      var payload = await api('/studio-api/assets/stats')
      var st = (payload && payload.stats) || {}
      var baseBytes = st.bytes || 0
      var thumbBytes = st.thumbBytes || 0
      var renderBytes = st.renderCacheBytes || 0
      var cacheTotal = thumbBytes + renderBytes
      box.textContent =
        '素材库：' + (st.total || 0) + ' 份（' + fmtBytes(baseBytes) + '） · 可清理衍生缓存：' +
        fmtBytes(cacheTotal) + '（缩略图 ' + (st.thumbCount || 0) + ' 张 / 分片缓存 ' + (st.renderCacheCount || 0) + ' 段）'
    } catch (error) {
      box.textContent = '统计磁盘占用失败：' + error.message
    }
  }

  async function cleanupStorageCache() {
    var btn = q('cleanupCacheBtn')
    if (btn) btn.disabled = true
    try {
      var res = await api('/studio-api/assets/cleanup', {
        method: 'POST',
        body: JSON.stringify({ clearThumbs: true, clearRenderCache: true }),
      })
      toast('已清理 ' + (res.removedFiles || 0) + ' 个缓存文件，释放 ' + fmtBytes(res.freedBytes || 0))
      await loadStorageStats()
    } catch (error) {
      toast('清理缓存失败：' + error.message, true)
    } finally {
      if (btn) btn.disabled = false
    }
  }

  async function loadWorks(append) {
    if (!append) loadStorageStats()
    if (state.worksLoading) return
    state.worksLoading = true
    var hint = q('worksHint')
    hint.textContent = append ? '加载中…' : ''
    if (!append) {
      state.worksOffset = 0
      state.selectedWorkIds = {}
    }
    var params = new URLSearchParams()
    if (state.worksKind) params.set('kind', state.worksKind)
    var keyword = q('searchInput').value.trim()
    if (keyword) params.set('query', keyword)
    params.set('limit', String(WORKS_PAGE_SIZE))
    params.set('offset', String(append ? state.works.length : 0))
    try {
      var payload = await api('/studio-api/assets?' + params.toString())
      var rows = payload.items || []
      state.works = append ? state.works.concat(rows) : rows
      state.worksTotal = typeof payload.total === 'number' ? payload.total : state.works.length
      state.worksOffset = state.works.length
      hint.textContent = '已显示 ' + state.works.length + ' / ' + state.worksTotal + ' 项'
      renderWorks()
    } catch (error) {
      hint.textContent = error.message
    } finally {
      state.worksLoading = false
    }
  }

  function renderWorks() {
    var host = q('worksGrid')
    clear(host)
    q('worksEmpty').hidden = state.works.length > 0
    state.works.forEach(function (asset) { host.appendChild(assetCard(asset, true)) })
    var moreBtn = q('worksMoreBtn')
    if (moreBtn) {
      var remain = Math.max(0, state.worksTotal - state.works.length)
      moreBtn.hidden = remain <= 0
      moreBtn.textContent = '加载更多（剩余 ' + remain + ' 项）'
    }
    updateWorksBatchBar()
  }

  async function batchDeleteWorks() {
    var ids = selectedWorkIdList()
    if (!ids.length) return
    if (!window.confirm('删除后无法恢复，确定批量删除已选的 ' + ids.length + ' 份作品？')) return
    try {
      var payload = await api('/studio-api/assets/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: ids }),
      })
      ids.forEach(function (id) { delete state.selectedWorkIds[id] })
      state.works = state.works.filter(function (item) { return ids.indexOf(item.id) < 0 })
      state.results = state.results.filter(function (item) { return ids.indexOf(item.id) < 0 })
      state.worksTotal = Math.max(0, state.worksTotal - (payload.deleted || 0))
      renderWorks()
      renderResults()
      await loadOverview()
      toast('已删除 ' + (payload.deleted || 0) + ' 份作品')
    } catch (error) {
      toast(error.message, true)
    }
  }

  async function openImportCanvasModal(singleId) {
    state.singleImportId = typeof singleId === 'string' ? singleId : ''
    var ids = state.singleImportId ? [state.singleImportId] : selectedWorkIdList()
    if (!ids.length) return
    var modal = q('importCanvasModal')
    var select = q('importCanvasProject')
    var hint = q('importCanvasHint')
    clear(select)
    hint.textContent = '正在读取画布项目…'
    q('importCanvasConfirm').disabled = true
    modal.hidden = false
    try {
      var payload = await api('/canvas-api/projects')
      var items = payload.items || []
      if (!items.length) {
        hint.textContent = '尚未创建画布项目，请先到「视频创作画布」新建一个项目。'
        return
      }
      items.forEach(function (project) {
        var opt = el('option', '', project.title + '（' + ((project.stats && project.stats.total) || 0) + ' 个镜头）')
        opt.value = project.id
        select.appendChild(opt)
      })
      hint.textContent = '将把已选的 ' + ids.length + ' 份素材按网格排列追加到所选画布项目。'
      q('importCanvasConfirm').disabled = false
    } catch (error) {
      hint.textContent = '读取画布项目失败：' + error.message
    }
  }

  async function confirmImportToCanvas() {
    var ids = state.singleImportId ? [state.singleImportId] : selectedWorkIdList()
    var projectId = q('importCanvasProject').value
    if (!ids.length || !projectId) return
    var btn = q('importCanvasConfirm')
    btn.disabled = true
    var imported = 0
    try {
      for (var index = 0; index < ids.length; index += 1) {
        var col = index % 4
        var row = Math.floor(index / 4)
        await api('/canvas-api/shots/from-asset', {
          method: 'POST',
          body: JSON.stringify({
            projectId: projectId,
            assetId: ids[index],
            x: 100 + col * 340,
            y: 100 + row * 560,
          }),
        })
        imported += 1
      }
      q('importCanvasModal').hidden = true
      if (state.singleImportId) state.singleImportId = ''
      else state.selectedWorkIds = {}
      renderWorks()
      toast('已导入 ' + imported + ' 份素材到画布项目')
    } catch (error) {
      toast('已导入 ' + imported + ' 份，随后失败：' + error.message, true)
    } finally {
      btn.disabled = false
    }
  }

  /* ---------- 概览与配音 ---------- */

  function loadStats() {
    var assets = (state.overview && state.overview.assets) || {}
    var jobs = (state.overview && state.overview.jobs) || {}
    q('statAssets').textContent = String(assets.total || 0)
    q('statBytes').textContent = fmtBytes(assets.bytes || 0)
    q('statQueue').textContent = String((jobs.queued || 0) + (jobs.running || 0))
  }

  async function loadOverview() {
    try {
      state.overview = await api('/studio-api/overview')
    } catch (error) {
      q('drawError').textContent = error.message
      return
    }
    renderModelSelect()
    applyProfile(state.profile && state.profile.id)
    renderVideoModelSelect()
    applyVideoProfile(state.videoProfile && state.videoProfile.id)
    renderSpeechModelSelect()
    syncModeUI()
    loadStats()
  }

  function renderSpeechVoices() {
    var select = q('speechModelSelect')
    var voiceSelect = q('speechVoiceSelect')
    if (!select || !voiceSelect) return
    var prev = voiceSelect.value || ''
    var profiles = (state.overview && state.overview.speechProfiles) || []
    var profile = profiles.filter(function (row) { return row.id === select.value })[0] || null
    var isMiniMax = profile ? /minimax/i.test(String(profile.providerLabel || '') + ' ' + String(profile.model || '')) : true
    var list = isMiniMax ? MINIMAX_VOICES : OPENAI_VOICES
    clear(voiceSelect)
    list.forEach(function (pair) {
      var opt = el('option', '', pair[1])
      opt.value = pair[0]
      if (pair[0] === prev) opt.selected = true
      voiceSelect.appendChild(opt)
    })
  }

  function renderSpeechModelSelect() {
    var select = q('speechModelSelect')
    var hint = q('speechCapabilityHint')
    if (!select) return
    select.textContent = ''
    if (hint) hint.textContent = ''
    var profiles = (state.overview && state.overview.speechProfiles) || []
    if (!profiles.length) {
      var opt = el('option', '', '尚未配置语音合成模型')
      opt.value = ''
      select.appendChild(opt)
      select.disabled = true
      q('speechGenerateBtn').disabled = true
      if (hint) hint.appendChild(el('span', 'tag warn', '请先在「系统设置 → 模型 → 语音合成」添加'))
      renderSpeechVoices()
      return
    }
    select.disabled = false
    q('speechGenerateBtn').disabled = false
    profiles.forEach(function (row) {
      var opt = el('option', '', (row.providerLabel || '语音服务') + ' · ' + row.model)
      opt.value = row.id
      select.appendChild(opt)
    })
    if (hint) hint.appendChild(el('span', 'tag ok', '可用模型 ' + profiles.length + ' 个'))
    renderSpeechVoices()
  }

  async function generateSpeech() {
    var text = (q('speechText').value || '').trim()
    if (!text) {
      toast('请先填写台词', true)
      return
    }
    var btn = q('speechGenerateBtn')
    var status = q('speechStatus')
    btn.disabled = true
    status.textContent = '正在合成配音…'
    try {
      var payload = await api('/studio-api/speech', {
        method: 'POST',
        body: JSON.stringify({
          text: text,
          profileId: q('speechModelSelect').value || undefined,
          voice: q('speechVoiceSelect').value || undefined,
          speed: Number(q('speechSpeedSelect').value || 1),
        }),
      })
      status.textContent = '已生成并存入素材库'
      toast('配音生成成功')
      await loadSpeechWorks()
      await loadOverview()
      if (payload && payload.asset && payload.asset.url) {
        var player = q('speechList').querySelector('audio')
        if (player) player.play().catch(function () {})
      }
    } catch (error) {
      status.textContent = error.message
      toast(error.message, true)
    } finally {
      btn.disabled = false
    }
  }

  async function loadSpeechWorks() {
    var list = q('speechList')
    var hint = q('speechListHint')
    if (!list) return
    list.textContent = ''
    try {
      var payload = await api('/studio-api/assets?kind=audio&limit=20')
      var items = payload.items || []
      if (hint) hint.textContent = '共 ' + (payload.total || items.length) + ' 条'
      if (!items.length) {
        list.appendChild(el('div', 'empty', '还没有配音素材，在左侧输入台词即可生成。'))
        return
      }
      items.forEach(function (item) {
        var card = el('div', 'job')
        var head = el('div', 'row')
        head.appendChild(el('strong', '', item.title || '配音素材'))
        head.appendChild(el('span', 'meta', item.model || ''))
        card.appendChild(head)
        var audio = el('audio')
        audio.controls = true
        audio.preload = 'metadata'
        audio.src = item.url || ('/studio-api/asset?id=' + encodeURIComponent(item.id))
        audio.style.width = '100%'
        audio.style.marginTop = '8px'
        card.appendChild(audio)
        var foot = el('div', 'row')
        foot.style.marginTop = '6px'
        var dl = el('a', 'chip', '下载')
        dl.href = (item.url || ('/studio-api/asset?id=' + encodeURIComponent(item.id))) + '&download=1'
        foot.appendChild(dl)
        var sendBtn = el('button', 'chip', '导入画布')
        sendBtn.type = 'button'
        sendBtn.addEventListener('click', function () { openImportCanvasModal(item.id) })
        foot.appendChild(sendBtn)
        card.appendChild(foot)
        list.appendChild(card)
      })
    } catch (error) {
      if (hint) hint.textContent = error.message
    }
  }

  function switchTab(name) {
    document.querySelectorAll('.switch button').forEach(function (button) {
      button.classList.toggle('active', button.dataset.tab === name)
    })
    q('tab-draw').hidden = !(name === 'draw' || name === 'video')
    q('tab-speech').hidden = name !== 'speech'
    q('tab-works').hidden = name !== 'works'
    if (name === 'draw' || name === 'video') {
      state.mode = name === 'video' ? 'video' : 'image'
      syncModeUI()
      return
    }
    if (name === 'speech') loadSpeechWorks()
    if (name === 'works') loadWorks(false)
  }

  function bind() {
    document.querySelectorAll('.switch button').forEach(function (button) {
      button.addEventListener('click', function () { switchTab(button.dataset.tab) })
    })
    q('modelSelect').addEventListener('change', function (event) { applyProfile(event.target.value) })
    q('videoModelSelect').addEventListener('change', function (event) { applyVideoProfile(event.target.value) })
    q('sizeSelect').addEventListener('change', function (event) {
      state.sizeId = event.target.value
      updateSummary()
    })
    q('generateBtn').addEventListener('click', generate)
    if (q('speechModelSelect')) q('speechModelSelect').addEventListener('change', renderSpeechVoices)
    if (q('speechGenerateBtn')) q('speechGenerateBtn').addEventListener('click', generateSpeech)
    if (q('speechText')) {
      q('speechText').addEventListener('input', function () {
        q('speechCount').textContent = String((q('speechText').value || '').length)
      })
    }
    q('refPick').addEventListener('click', function () { q('refFile').click() })
    q('refFile').addEventListener('change', function (event) { uploadReference(event.target.files[0]) })
    q('refClear').addEventListener('click', function () {
      state.referenceId = ''
      q('refFile').value = ''
      renderReference()
    })
    q('promptInput').addEventListener('input', function (event) {
      q('promptCount').textContent = String(event.target.value.length)
    })
    q('optimizeBtn').addEventListener('click', async function () {
      var button = q('optimizeBtn')
      var status = q('optimizeStatus')
      var prompt = q('promptInput').value.trim()
      if (!prompt) {
        status.textContent = '请先填写提示词'
        return
      }
      button.disabled = true
      status.textContent = '正在改写…'
      try {
        var payload = await api('/studio-api/optimize', {
          method: 'POST',
          body: JSON.stringify({ prompt: prompt, negativePrompt: q('negativeInput').value.trim() }),
        })
        q('promptInput').value = payload.prompt
        q('promptCount').textContent = String(payload.prompt.length)
        if (payload.negativePrompt) q('negativeInput').value = payload.negativePrompt
        status.textContent = '已改写'
      } catch (error) {
        status.textContent = error.message
      } finally {
        button.disabled = false
      }
    })
    q('worksRefresh').addEventListener('click', function () { loadWorks(false) })
    if (q('cleanupCacheBtn')) q('cleanupCacheBtn').addEventListener('click', cleanupStorageCache)
    if (q('worksMoreBtn')) q('worksMoreBtn').addEventListener('click', function () { loadWorks(true) })
    if (q('worksSelectAllBtn')) {
      q('worksSelectAllBtn').addEventListener('click', function () {
        var allPicked = state.works.length > 0 && state.works.every(function (item) { return Boolean(state.selectedWorkIds[item.id]) })
        if (allPicked) {
          state.selectedWorkIds = {}
        } else {
          state.works.forEach(function (item) { state.selectedWorkIds[item.id] = true })
        }
        renderWorks()
      })
    }
    if (q('worksBatchDeleteBtn')) q('worksBatchDeleteBtn').addEventListener('click', batchDeleteWorks)
    if (q('worksImportCanvasBtn')) q('worksImportCanvasBtn').addEventListener('click', openImportCanvasModal)
    if (q('importCanvasCancel')) q('importCanvasCancel').addEventListener('click', function () { q('importCanvasModal').hidden = true })
    if (q('importCanvasConfirm')) q('importCanvasConfirm').addEventListener('click', confirmImportToCanvas)
    document.querySelectorAll('#kindRow .chip').forEach(function (button) {
      button.addEventListener('click', function () {
        state.worksKind = button.dataset.kind || ''
        document.querySelectorAll('#kindRow .chip').forEach(function (item) {
          item.classList.toggle('active', item === button)
        })
        loadWorks(false)
      })
    })
    var timer = 0
    q('searchInput').addEventListener('input', function () {
      window.clearTimeout(timer)
      timer = window.setTimeout(function () { loadWorks(false) }, 300)
    })
    q('viewerClose').addEventListener('click', closeViewer)
    q('viewer').addEventListener('click', function (event) {
      if (event.target === q('viewer')) closeViewer()
    })
    q('viewerRef').addEventListener('click', function () {
      if (!state.viewer) return
      state.referenceId = state.viewer.id
      closeViewer()
      switchTab('draw')
      renderReference()
      toast('已设为参考图')
    })
    q('viewerVideoBtn').addEventListener('click', function () {
      if (!state.viewer) return
      state.referenceId = state.viewer.id
      closeViewer()
      switchTab('video')
      renderReference()
      toast('已设为首帧参考图')
    })
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        if (!q('viewer').hidden) closeViewer()
        if (q('importCanvasModal') && !q('importCanvasModal').hidden) q('importCanvasModal').hidden = true
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault()
        generate()
      }
    })
  }

  initTheme()
  bind()
  renderSpeechTemplates()
  renderStudioPills()
  renderReference()
  renderResults()
  renderJobs([])
  loadOverview().then(refreshJobs)
})()
