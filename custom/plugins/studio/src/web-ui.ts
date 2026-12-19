import { readFileSync } from 'node:fs'

/** 创作中心样式表，拆为独立 CSS 文件便于维护与语法高亮。 */
const STUDIO_CSS = readFileSync(new URL('./web-ui.css', import.meta.url), 'utf8')

/**
 * 创作中心工作台（/studio）页面渲染器。
 *
 * 页面自带浅色/暗色双主题：作为独立页面打开时跟随系统偏好，嵌入主界面时由
 * 客户端插件通过 postMessage 同步主题。参数区只渲染能力描述声明的字段。
 */

/** 生成工作台页面。 */
export function renderStudioHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>创作中心 · WuLi Agent</title>
  <style>
${STUDIO_CSS}  </style>
</head>
<body>
  <div class="shell">
    <header class="masthead">
      <div class="brand">
        <span class="mark">创</span>
        <div>
          <h1>创作中心</h1>
          <p>图片与视频生成调度台 · 模型与密钥沿用系统设置</p>
        </div>
      </div>
      <div class="masthead-side">
        <div class="stats">
          <div class="stat"><b id="statAssets">0</b><span>素材</span></div>
          <div class="stat"><b id="statBytes">0 B</b><span>占用</span></div>
          <div class="stat"><b id="statQueue">0</b><span>待处理</span></div>
        </div>
        <nav class="switch" role="tablist">
          <button type="button" data-tab="draw" class="active" role="tab">图片</button>
          <button type="button" data-tab="video" role="tab">视频</button>
          <button type="button" data-tab="speech" role="tab">配音</button>
          <button type="button" data-tab="works" role="tab">作品</button>
        </nav>
      </div>
    </header>

    <section id="tab-draw" class="console">
      <aside class="console-panel">
        <div class="panel-head">
          <strong>生成参数</strong>
          <span class="mode-pill" id="modePill">IMAGE</span>
        </div>
        <div class="panel-body">
          <div class="field" id="imageModelField">
            <div class="field-label"><span class="idx">01</span><span class="name">模型</span></div>
            <select id="modelSelect" aria-label="图片模型"></select>
            <div class="tags" id="capabilityHint"></div>
          </div>
          <div class="field" id="videoModelField" hidden>
            <div class="field-label"><span class="idx">01</span><span class="name">模型</span></div>
            <select id="videoModelSelect" aria-label="视频模型"></select>
            <div class="tags" id="videoCapabilityHint"></div>
          </div>

          <div class="field">
            <div class="field-label">
              <span class="idx">02</span><span class="name">提示词</span>
              <span class="tail" id="promptCount">0</span>
            </div>
            <div class="prompt-box">
              <textarea id="promptInput" maxlength="4000" rows="4" placeholder="描述画面主体、场景、光线与风格。例如：雨夜霓虹街头，一只橘猫坐在便利店门口，赛博朋克色调，浅景深"></textarea>
              <div class="prompt-tools">
                <button type="button" id="optimizeBtn">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/></svg>
                  AI 优化提示词
                </button>
                <span class="status" id="optimizeStatus"></span>
              </div>
            </div>
          </div>

          <div class="field" id="negativeField">
            <div class="field-label"><span class="idx">03</span><span class="name">反向提示词</span></div>
            <textarea id="negativeInput" rows="2" style="min-height:62px" placeholder="需要规避的内容，例如：模糊、变形、多余手指、文字水印"></textarea>
          </div>

          <div class="field" id="ratioField">
            <div class="field-label"><span class="idx">04</span><span class="name">画面比例</span></div>
            <div class="chips" id="ratioRow"></div>
          </div>
          <div class="field" id="sizeField">
            <div class="field-label"><span class="idx">05</span><span class="name">分辨率</span></div>
            <select id="sizeSelect" aria-label="分辨率"></select>
          </div>
          <div class="field" id="countField">
            <div class="field-label"><span class="idx">06</span><span class="name">生成数量</span></div>
            <div class="chips" id="countRow"></div>
          </div>
          <div class="field" id="videoResolutionField" hidden>
            <div class="field-label"><span class="idx">04</span><span class="name">清晰度</span></div>
            <div class="chips" id="videoResolutionRow"></div>
          </div>
          <div class="field" id="videoDurationField" hidden>
            <div class="field-label"><span class="idx">05</span><span class="name">时长</span></div>
            <div class="chips" id="videoDurationRow"></div>
          </div>

          <div class="field" id="referenceField">
            <div class="field-label">
              <span class="idx">07</span><span class="name" id="referenceName">参考图</span>
            </div>
            <div class="ref-row">
              <div id="refPreview" class="ref-box">未选择</div>
              <div class="ref-copy">
                <div class="row">
                  <button type="button" id="refPick">选择图片</button>
                  <button type="button" id="refClear" class="ghost">清除</button>
                </div>
                <span class="hint" id="referenceHint">在「作品」里点开一张图，可直接用作参考图或图生视频。</span>
              </div>
            </div>
            <input type="file" id="refFile" accept="image/*" hidden />
          </div>

          <div class="submit">
            <button type="button" id="generateBtn" class="primary">开始生成</button>
            <p class="summary" id="generateSummary"></p>
            <p class="error" id="drawError" role="alert"></p>
          </div>
        </div>
      </aside>

      <div class="stage">
        <section class="block">
          <div class="block-head">
            <h2>本次结果</h2>
            <span class="meta" id="resultHint">尚未生成</span>
          </div>
          <div id="resultGrid" class="grid"></div>
        </section>
        <section class="block">
          <div class="block-head">
            <h2>任务队列</h2>
            <span class="meta" id="queueHint"></span>
          </div>
          <div id="jobList" class="jobs"></div>
        </section>
      </div>
    </section>

    <section id="tab-speech" class="console" hidden>
      <aside class="console-panel">
        <div class="panel-head">
          <strong>AI 配音台</strong>
          <span class="mode-pill">SPEECH</span>
        </div>
        <div class="panel-body">
          <div class="field">
            <div class="field-label"><span class="idx">01</span><span class="name">语音模型</span></div>
            <select id="speechModelSelect" aria-label="语音合成模型"></select>
            <div class="tags" id="speechCapabilityHint"></div>
          </div>
          <div class="field">
            <div class="field-label"><span class="idx">02</span><span class="name">台词正文</span><span class="tail" id="speechCount">0</span></div>
            <textarea id="speechText" rows="5" maxlength="2000" placeholder="输入需要朗读的旁白或台词（最多 2000 字）…"></textarea>
          </div>
          <div class="field">
            <div class="field-label"><span class="idx">03</span><span class="name">音色</span></div>
            <select id="speechVoiceSelect" aria-label="配音音色">
              <option value="">默认音色</option>
              <option value="male-qn-qingse">青涩男声 (MiniMax)</option>
              <option value="female-shaonv">少女音色 (MiniMax)</option>
              <option value="female-yujie">御姐音色 (MiniMax)</option>
              <option value="presenter_male">男播音 (MiniMax)</option>
              <option value="presenter_female">女播音 (MiniMax)</option>
              <option value="alloy">Alloy (OpenAI)</option>
              <option value="nova">Nova (OpenAI)</option>
              <option value="echo">Echo (OpenAI)</option>
            </select>
          </div>
          <div class="field">
            <div class="field-label"><span class="idx">04</span><span class="name">语速</span></div>
            <select id="speechSpeedSelect" aria-label="配音语速">
              <option value="0.75">0.75x 较慢</option>
              <option value="1" selected>1.0x 正常</option>
              <option value="1.25">1.25x 较快</option>
              <option value="1.5">1.5x 快速</option>
            </select>
          </div>
          <button type="button" id="speechGenerateBtn" class="primary">生成配音并存入素材库</button>
          <span class="status" id="speechStatus"></span>
        </div>
      </aside>
      <div class="stage">
        <section class="deck">
          <div class="deck-head">
            <strong>配音作品</strong>
            <span class="meta" id="speechListHint"></span>
          </div>
          <div id="speechList" class="jobs"></div>
        </section>
      </div>
    </section>

    <section id="tab-works" class="works" hidden>
      <div class="works-bar">
        <div class="search-box">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input id="searchInput" placeholder="按标题或提示词搜索" aria-label="搜索作品" />
        </div>
        <div class="chips" id="kindRow">
          <button type="button" class="chip active" data-kind="">全部</button>
          <button type="button" class="chip" data-kind="image">图片</button>
          <button type="button" class="chip" data-kind="video">视频</button>
          <button type="button" class="chip" data-kind="audio">音频</button>
        </div>
        <button type="button" id="worksRefresh" class="ghost">刷新</button>
        <span class="hint" id="worksHint"></span>
      </div>
      <div id="worksGrid" class="grid"></div>
      <div id="worksEmpty" class="empty" hidden>还没有作品。到「图片」或「视频」标签生成第一份素材。</div>
    </section>
  </div>

  <div class="viewer" id="viewer" hidden>
    <div class="viewer-card">
      <div class="viewer-media">
        <img id="viewerImage" alt="作品预览" />
        <video id="viewerVideo" controls hidden></video>
      </div>
      <div class="viewer-foot">
        <div class="grow"><div class="title" id="viewerTitle"></div></div>
        <button type="button" id="viewerRef">用作参考图</button>
        <button type="button" id="viewerVideoBtn">图生视频</button>
        <a id="viewerDownload" class="chip" href="#">下载</a>
        <button type="button" id="viewerClose" class="ghost">关闭</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast" hidden></div>

  <script>
    (function () {
      'use strict'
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
        worksKind: '',
        viewer: null,
        pollTimer: 0,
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

      function startPolling() {
        if (state.pollTimer) return
        state.pollTimer = window.setInterval(function () {
          if (!document.hidden) refreshJobs()
        }, 1500)
        refreshJobs()
      }

      function stopPolling() {
        if (!state.pollTimer) return
        window.clearInterval(state.pollTimer)
        state.pollTimer = 0
      }

      async function refreshJobs() {
        try {
          var payload = await api('/studio-api/jobs?limit=12')
          var items = payload.items || []
          renderJobs(items)
          var active = items.some(function (job) { return job.status === 'queued' || job.status === 'running' })
          if (!active) {
            stopPolling()
            await loadLatestAssets(items)
            loadStats()
          }
        } catch (error) {
          stopPolling()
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
            ? ['视频', job.model, job.resolution || job.size, (job.duration || 6) + 's', fmtTime(job.createdAt)]
            : ['图片', job.model, job.size, job.count + ' 张', fmtTime(job.createdAt)]
          info.appendChild(el('div', 'sub', parts.join(' · ')))
          if (job.error) info.appendChild(el('div', 'sub errored', job.error))
          row.appendChild(info)
          row.appendChild(el('span', 'badge ' + job.status, STATUS_TEXT[job.status] || job.status))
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
          job.assetIds.forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id) })
        })
        var fresh = ids.filter(function (id) {
          return !state.results.some(function (item) { return item.id === id })
        })
        if (!fresh.length) return
        var payload = await api('/studio-api/assets?limit=100')
        var map = {}
        ;(payload.items || []).forEach(function (item) { map[item.id] = item })
        fresh.forEach(function (id) {
          var asset = map[id]
          if (asset) state.results.unshift(asset)
        })
        renderResults()
      }

      function renderResults() {
        var host = q('resultGrid')
        clear(host)
        if (!state.results.length) {
          host.appendChild(el('div', 'empty', '还没有生成结果。写好提示词后点击「开始生成」，结果会实时出现在这里。'))
          q('resultHint').textContent = '尚未生成'
          return
        }
        q('resultHint').textContent = '共 ' + state.results.length + ' 份'
        state.results.forEach(function (asset) { host.appendChild(assetCard(asset, false)) })
      }

      /* ---------- 素材卡片 ---------- */

      function openViewer(asset) {
        state.viewer = asset
        var url = '/studio-api/asset?id=' + encodeURIComponent(asset.id)
        var image = q('viewerImage')
        var video = q('viewerVideo')
        if (asset.kind === 'video') {
          image.hidden = true
          image.removeAttribute('src')
          video.hidden = false
          video.src = url
        } else {
          video.hidden = true
          video.removeAttribute('src')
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
        state.viewer = null
      }

      function showMissing(media) {
        clear(media)
        media.appendChild(el('div', 'media-note', '素材文件已丢失'))
      }

      function assetCard(asset, manageable) {
        var card = el('div', 'card')
        var url = '/studio-api/asset?id=' + encodeURIComponent(asset.id)
        var media = el('div', asset.kind === 'video' ? 'media video' : 'media')
        media.appendChild(el('span', 'kind', KIND_TEXT[asset.kind] || 'FILE'))
        if (asset.kind === 'video') {
          var video = el('video')
          video.src = url
          video.controls = true
          video.preload = 'metadata'
          video.addEventListener('error', function () { showMissing(media) })
          media.appendChild(video)
        } else {
          var image = el('img')
          image.src = url
          image.alt = asset.title || '作品'
          image.loading = 'lazy'
          image.addEventListener('click', function () { openViewer(asset) })
          image.addEventListener('error', function () { showMissing(media) })
          media.appendChild(image)
        }
        var overlay = el('div', asset.kind === 'video' ? 'overlay top' : 'overlay')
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
          var remove = el('button', 'chip', '删除')
          remove.type = 'button'
          remove.addEventListener('click', async function () {
            if (!window.confirm('删除后无法恢复，确定删除这份作品？')) return
            try {
              await api('/studio-api/assets?id=' + encodeURIComponent(asset.id), { method: 'DELETE' })
              state.works = state.works.filter(function (item) { return item.id !== asset.id })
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

      /* ---------- 作品列表 ---------- */

      async function loadWorks() {
        var hint = q('worksHint')
        hint.textContent = ''
        var params = new URLSearchParams()
        if (state.worksKind) params.set('kind', state.worksKind)
        var keyword = q('searchInput').value.trim()
        if (keyword) params.set('query', keyword)
        params.set('limit', '100')
        try {
          var payload = await api('/studio-api/assets?' + params.toString())
          state.works = payload.items || []
          renderWorks()
        } catch (error) {
          hint.textContent = error.message
        }
      }

      function renderWorks() {
        var host = q('worksGrid')
        clear(host)
        q('worksEmpty').hidden = state.works.length > 0
        state.works.forEach(function (asset) { host.appendChild(assetCard(asset, true)) })
      }

      /* ---------- 概览 ---------- */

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
          loadStats()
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
        if (name === 'works') loadWorks()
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
        q('worksRefresh').addEventListener('click', loadWorks)
        document.querySelectorAll('#kindRow .chip').forEach(function (button) {
          button.addEventListener('click', function () {
            state.worksKind = button.dataset.kind || ''
            document.querySelectorAll('#kindRow .chip').forEach(function (item) {
              item.classList.toggle('active', item === button)
            })
            loadWorks()
          })
        })
        var timer = 0
        q('searchInput').addEventListener('input', function () {
          window.clearTimeout(timer)
          timer = window.setTimeout(loadWorks, 300)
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
          if (event.key === 'Escape' && !q('viewer').hidden) closeViewer()
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault()
            generate()
          }
        })
      }

      initTheme()
      bind()
      renderReference()
      renderResults()
      renderJobs([])
      loadOverview().then(refreshJobs)
    })()
  </script>
</body>
</html>`
}
