(function () {
  'use strict'

  function q(id) { return document.getElementById(id) }

  function el(tag, cls, text) {
    var node = document.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined && text !== null) node.textContent = String(text)
    return node
  }

  function clear(node) {
    if (node) node.textContent = ''
  }

  function fmtBytes(bytes) {
    var n = Number(bytes) || 0
    if (n < 1024) return n + ' B'
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB'
    return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
  }

  function fmtTime(ts) {
    if (!ts) return '未知时间'
    return new Date(ts).toLocaleString('zh-CN', { hour12: false })
  }

  var toastTimer = 0
  function toast(msg, isError) {
    var box = q('toast')
    if (!box) return
    box.textContent = msg
    box.className = 'toast' + (isError ? ' error' : '')
    box.hidden = false
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(function () { box.hidden = true }, 3600)
  }

  function nav(panelId) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'dsh-workbench-nav', panelId: panelId }, '*')
      return
    }
    var map = {
      'custom-kb': '/kb',
      'custom-studio': '/studio',
      'custom-canvas': '/canvas',
      'custom-rsi-loop': '/rsi',
      'custom-workbench': '/workbench',
    }
    if (panelId && map[panelId]) location.href = map[panelId]
  }

  function initTheme() {
    var qs = new URLSearchParams(location.search)
    var t = qs.get('theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light'
    window.addEventListener('message', function (e) {
      if (e.data && e.data.type === 'dsh-workbench-theme') {
        document.documentElement.dataset.theme = e.data.theme === 'dark' ? 'dark' : 'light'
      }
    })
  }

  async function retryStudioJob(task, btn) {
    if (!task || !task.retryPayload) return
    if (btn) btn.disabled = true
    try {
      var res = await fetch('/studio-api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(task.retryPayload),
      })
      var payload = null
      try { payload = await res.json() } catch (_err) { payload = null }
      if (!res.ok) throw new Error((payload && payload.error) || ('请求失败（' + res.status + '）'))
      toast('已重新排队任务：' + task.title.slice(0, 20))
      await loadOverview()
    } catch (error) {
      toast('重试失败：' + error.message, true)
    } finally {
      if (btn) btn.disabled = false
    }
  }

  function renderHealth(health) {
    var pills = q('healthPills')
    var dbs = q('dbList')
    clear(pills)
    clear(dbs)
    if (!health) return

    var ffBadge = el(
      'span',
      'badge ' + (health.ffmpegAvailable ? 'ok' : 'warn'),
      health.ffmpegAvailable ? 'FFmpeg ' + (health.ffmpegVersion || '正常') : 'FFmpeg 未就绪',
    )
    pills.appendChild(ffBadge)

    var storage = health.storage || {}
    pills.appendChild(
      el(
        'span',
        'badge info',
        '总占用 ' + fmtBytes(storage.totalBytes || 0) + '（素材 ' + fmtBytes(storage.assetsBytes || 0) + ' / 缓存 ' + fmtBytes(storage.cacheBytes || 0) + '）',
      ),
    )

    pills.appendChild(
      el(
        'span',
        'badge ' + (health.bridgeStatePresent ? 'ok' : 'info'),
        health.bridgeStatePresent ? 'Bridge 已配对' : 'Bridge 待机',
      ),
    )

    var backupText = health.lastBackup
      ? '最近备份 ' + fmtTime(health.lastBackup.at) + '（' + fmtBytes(health.lastBackup.bytes) + '）'
      : '暂无本地备份'
    pills.appendChild(el('span', 'badge ' + (health.lastBackup ? 'ok' : 'warn'), backupText))

    ;(health.databases || []).forEach(function (db) {
      var text = db.label + (db.exists ? ' · ' + fmtBytes(db.bytes) : ' · 未建库')
      dbs.appendChild(el('span', 'db-pill' + (db.exists ? ' ok' : ''), text))
    })
  }

  function renderTokenStats(stats) {
    var st = stats || {}
    q('tCompressed').textContent = String(st.compressedChars || 0)
    q('tSavedTokens').textContent = String(st.savedPromptTokens || 0)
    q('tLlmCache').textContent = String(st.llmCacheHits || 0)
    q('tGenCache').textContent = String(st.genCacheHits || 0)
  }

  function renderLedger(ledger) {
    var summary = q('ledgerSummary')
    var svg = q('ledgerChart')
    var mods = q('ledgerModules')
    if (!summary || !svg || !mods) return
    clear(svg)
    clear(mods)
    var totals = (ledger && ledger.totals) || { calls: 0, succeeded: 0, failed: 0, cacheHits: 0, fallbackCount: 0, avgLatencyMs: 0, inputTokens: 0, outputTokens: 0 }
    var rate = totals.calls > 0 ? Math.round((totals.succeeded / totals.calls) * 100) + '%' : '—'
    var tokSum = (totals.inputTokens || 0) + (totals.outputTokens || 0)
    summary.textContent =
      '总调用 ' + totals.calls + ' · 成功率 ' + rate + ' · 均值 ' + (totals.avgLatencyMs || 0) + 'ms' +
      (totals.fallbackCount ? ' · 熔断切换 ' + totals.fallbackCount + ' 次' : '') +
      (tokSum ? ' · 约 ' + tokSum + ' tokens' : '')

    var days = (ledger && ledger.byDay) || []
    var maxCalls = 1
    days.forEach(function (d) { if (d.calls > maxCalls) maxCalls = d.calls })
    var ns = 'http://www.w3.org/2000/svg'
    var colW = days.length ? 380 / days.length : 54
    days.forEach(function (d, idx) {
      var x = 20 + idx * colW
      var barW = Math.max(14, colW * 0.56)
      var bx = x + (colW - barW) / 2
      var okCalls = Math.max(0, d.calls - d.failed)
      var totalH = d.calls > 0 ? Math.max(6, Math.round((d.calls / maxCalls) * 68)) : 2
      var failH = d.failed > 0 ? Math.max(4, Math.round((d.failed / maxCalls) * 68)) : 0
      var okH = Math.max(0, totalH - failH)

      var okRect = document.createElementNS(ns, 'rect')
      okRect.setAttribute('x', String(bx))
      okRect.setAttribute('y', String(88 - okH - failH))
      okRect.setAttribute('width', String(barW))
      okRect.setAttribute('height', String(d.calls > 0 ? okH : 2))
      okRect.setAttribute('rx', '3')
      okRect.setAttribute('fill', d.calls > 0 ? 'var(--accent)' : 'var(--line-strong)')
      svg.appendChild(okRect)

      if (failH > 0) {
        var fRect = document.createElementNS(ns, 'rect')
        fRect.setAttribute('x', String(bx))
        fRect.setAttribute('y', String(88 - failH))
        fRect.setAttribute('width', String(barW))
        fRect.setAttribute('height', String(failH))
        fRect.setAttribute('rx', '2')
        fRect.setAttribute('fill', 'var(--danger)')
        svg.appendChild(fRect)
      }

      var label = document.createElementNS(ns, 'text')
      label.setAttribute('x', String(x + colW / 2))
      label.setAttribute('y', '104')
      label.setAttribute('text-anchor', 'middle')
      label.setAttribute('font-size', '10')
      label.setAttribute('fill', 'var(--muted)')
      label.textContent = String(d.day || '').slice(5)
      svg.appendChild(label)

      if (d.calls > 0) {
        var valTxt = document.createElementNS(ns, 'text')
        valTxt.setAttribute('x', String(x + colW / 2))
        valTxt.setAttribute('y', String(Math.max(12, 84 - totalH)))
        valTxt.setAttribute('text-anchor', 'middle')
        valTxt.setAttribute('font-size', '10')
        valTxt.setAttribute('fill', 'var(--text)')
        valTxt.textContent = String(d.calls)
        svg.appendChild(valTxt)
      }
    })

    var modRows = (ledger && ledger.byModule) || []
    if (!modRows.length) {
      mods.appendChild(el('div', 'empty', '暂无模型调用记录'))
      return
    }
    modRows.forEach(function (m) {
      var row = el('div', 'ledger-mod-row')
      row.appendChild(el('b', '', m.module))
      row.appendChild(
        el(
          'span',
          '',
          m.calls + ' 次 · 失败 ' + m.failed + ' · 缓存 ' + m.cacheHits + ' · ' + (m.avgLatencyMs || 0) + 'ms',
        ),
      )
      mods.appendChild(row)
    })
  }

  function renderAttentionAndFailed(attentionItems, failedTasks) {
    var box = q('attentionBox')
    clear(box)
    var hasAttention = attentionItems && attentionItems.length > 0
    var hasFailed = failedTasks && failedTasks.length > 0
    if (!hasAttention && !hasFailed) {
      box.className = 'empty'
      box.textContent = '一切运行平稳，当前没有待处理事项。'
      return
    }
    box.className = ''
    ;(attentionItems || []).forEach(function (a) {
      var row = el('div', 'item')
      var main = el('div', 'item-main')
      main.appendChild(el('div', 'title', a.title))
      main.appendChild(el('div', 'desc', a.detail))
      var acts = el('div', 'item-actions')
      var go = el('button', '', '前往')
      go.type = 'button'
      go.addEventListener('click', function () { nav(a.panelId) })
      acts.appendChild(go)
      row.appendChild(main)
      row.appendChild(acts)
      box.appendChild(row)
    })
    ;(failedTasks || []).slice(0, 4).forEach(function (job) {
      var row = el('div', 'item')
      var main = el('div', 'item-main')
      main.appendChild(el('div', 'title', '失败 · ' + job.title))
      main.appendChild(el('div', 'desc err', job.error || (job.kind + ' · ' + fmtTime(job.createdAt))))
      var acts = el('div', 'item-actions')
      if (job.retryPayload) {
        var retry = el('button', 'retry', '重试')
        retry.type = 'button'
        retry.addEventListener('click', function () { retryStudioJob(job, retry) })
        acts.appendChild(retry)
      }
      row.appendChild(main)
      row.appendChild(acts)
      box.appendChild(row)
    })
  }

  function renderRecentTasks(tasks) {
    var tb = q('tasksBox')
    clear(tb)
    if (!tasks || !tasks.length) {
      tb.className = 'empty'
      tb.textContent = '暂无最近创作任务'
      return
    }
    tb.className = ''
    tasks.forEach(function (job) {
      var row = el('div', 'item')
      var main = el('div', 'item-main')
      main.appendChild(el('div', 'title', job.title))
      main.appendChild(el('div', 'desc', job.kind + ' · ' + fmtTime(job.createdAt)))
      var acts = el('div', 'item-actions')
      if (job.status === 'failed' && job.retryPayload) {
        var retry = el('button', 'retry', '重试')
        retry.type = 'button'
        retry.addEventListener('click', function () { retryStudioJob(job, retry) })
        acts.appendChild(retry)
      }
      var cls = job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'danger' : 'warn'
      acts.appendChild(el('span', 'badge ' + cls, job.status))
      row.appendChild(main)
      row.appendChild(acts)
      tb.appendChild(row)
    })
  }

  async function loadOverview() {
    try {
      var res = await fetch('/workbench-api/overview')
      if (!res.ok) throw new Error('HTTP ' + res.status)
      var data = await res.json()
      var c = data.counts || {}
      q('kKb').textContent = String(c.kbDocuments || 0)
      q('kKbSub').textContent = '知识库集合 ' + (c.kbCollections || 0) + ' 个'
      q('kAssets').textContent = String(c.assets || 0)
      q('kStudioSub').textContent = '排队 ' + (c.studioRunning || 0) + ' · 失败 ' + (c.studioFailed || 0)
      q('kCanvas').textContent = String(c.canvasProjects || 0)
      q('kCanvasSub').textContent = '全局角色 ' + (c.globalSubjects || 0) + ' 个' + (c.canvasFailed ? ' · 失败 ' + c.canvasFailed : '')
      q('kMem').textContent = (c.activeFacts || 0) + ' / ' + (c.reflections || 0)
      q('kRsiSub').textContent = '生效版本 ' + (data.activeRsiVersion || '未建立')
      renderTokenStats(data.tokenStats)
      renderLedger(data.ledger)
      renderHealth(data.health)
      renderAttentionAndFailed(data.attentionItems, data.failedTasks)
      renderRecentTasks(data.recentTasks)
      q('attentionCount').textContent = String((data.attentionItems || []).length)
    } catch (error) {
      toast('刷新行动中心失败：' + error.message, true)
    }
  }

  var searchTimer = 0
  async function runOmniboxSearch(raw) {
    var host = q('searchResults')
    var query = String(raw || '').trim()
    if (!query) {
      host.hidden = true
      clear(host)
      return
    }
    try {
      var res = await fetch('/workbench-api/search?q=' + encodeURIComponent(query))
      if (!res.ok) throw new Error('HTTP ' + res.status)
      var payload = await res.json()
      var items = (payload && payload.items) || []
      clear(host)
      if (!items.length) {
        host.appendChild(el('div', 'empty', '未找到与「' + query + '」匹配的内容'))
      } else {
        items.forEach(function (it) {
          var btn = el('button', 'search-item')
          btn.type = 'button'
          var left = el('div', 'search-left')
          left.appendChild(el('span', 'badge info', it.group || '跳转'))
          left.appendChild(el('span', 'search-title', it.title))
          btn.appendChild(left)
          btn.appendChild(el('span', 'search-hint', it.hint || ''))
          btn.addEventListener('click', function () {
            host.hidden = true
            nav(it.panelId)
          })
          host.appendChild(btn)
        })
      }
      host.hidden = false
    } catch (error) {
      host.hidden = false
      clear(host)
      host.appendChild(el('div', 'empty', '搜索失败：' + error.message))
    }
  }

  function bind() {
    document.querySelectorAll('[data-nav]').forEach(function (node) {
      node.addEventListener('click', function () { nav(node.dataset.nav) })
    })
    q('paletteBtn').addEventListener('click', function () {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'dsh-open-palette' }, '*')
      } else {
        q('omniboxInput').focus()
      }
    })
    q('refreshBtn').addEventListener('click', loadOverview)
    if (q('briefingBtn')) q('briefingBtn').addEventListener('click', async function () {
      q('briefingModal').hidden = false
      q('briefingContent').textContent = '正在生成今日简报…'
      try {
        var res = await fetch('/workbench-api/briefing')
        var data = await res.json()
        q('briefingTitle').textContent = data.title || '每日简报'
        q('briefingContent').textContent = data.markdown || ''
      } catch (err) {
        q('briefingContent').textContent = '生成简报失败：' + err.message
      }
    })
    if (q('briefingCloseBtn')) q('briefingCloseBtn').addEventListener('click', function () {
      q('briefingModal').hidden = true
    })
    if (q('briefingSaveKbBtn')) q('briefingSaveKbBtn').addEventListener('click', async function () {
      try {
        var res = await fetch('/workbench-api/briefing/save-kb', { method: 'POST' })
        var data = await res.json()
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status))
        toast((data.replaced ? '已更新' : '已归档') + '到知识库「每日简报」')
      } catch (err) {
        toast('存入知识库失败：' + err.message, true)
      }
    })

    var omnibox = q('omniboxInput')
    var results = q('searchResults')
    omnibox.addEventListener('input', function () {
      window.clearTimeout(searchTimer)
      searchTimer = window.setTimeout(function () { runOmniboxSearch(omnibox.value) }, 180)
    })
    omnibox.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        results.hidden = true
        omnibox.blur()
      } else if (e.key === 'Enter' && !results.hidden) {
        var first = results.querySelector('.search-item')
        if (first) first.click()
      }
    })
    document.addEventListener('mousedown', function (e) {
      if (!results.hidden && !results.contains(e.target) && e.target !== omnibox) {
        results.hidden = true
      }
    })
  }

  initTheme()
  bind()
  loadOverview()
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/workbench-sw.js').catch(function () {})
  }
})()
