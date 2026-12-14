/**
 * 知识库可视化管理台（/kb）前端页面渲染器。
 * 支持浅色/暗色双主题自适应（跟随主界面或手动切换）、拖拽上传、路径导入、
 * 目录树精读、在线混合检索调试以及界面内直接配置 Embedding/Rerank 与一键全库向量化。
 */

export function renderKbStudioHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>知识库管理台 · DeepSeek Harness</title>
  <style>
    :root, [data-theme="light"] {
      --bg: #f7f8fa;
      --panel: #ffffff;
      --panel-2: #f1f3f7;
      --border: #e3e7ef;
      --text: #181c25;
      --muted: #667085;
      --primary: #3b6ef6;
      --primary-hover: #2958db;
      --primary-soft: #edf2ff;
      --danger: #d93f36;
      --danger-soft: #fef2f2;
      --danger-border: #fecaca;
      --ok-text: #15803d;
      --ok-bg: #f0fdf4;
      --ok-border: #bbf7d0;
      --warn-text: #a16207;
      --warn-bg: #fefce8;
      --warn-border: #fef08a;
      --shadow: 0 6px 20px rgba(16, 24, 40, 0.08);
      --radius: 10px;
    }
    [data-theme="dark"] {
      --bg: #111318;
      --panel: #171a22;
      --panel-2: #202532;
      --border: #2c3345;
      --text: #e6ebf5;
      --muted: #8e98b0;
      --primary: #4f7cff;
      --primary-hover: #3d69eb;
      --primary-soft: #1d2742;
      --danger: #ff8b85;
      --danger-soft: #2a1618;
      --danger-border: #5c282b;
      --ok-text: #7ee787;
      --ok-bg: #12281a;
      --ok-border: #265432;
      --warn-text: #f2cc60;
      --warn-bg: #2b2311;
      --warn-border: #5c491a;
      --shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      height: 100vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    header {
      height: 52px;
      padding: 0 18px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-shrink: 0;
      gap: 12px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 600;
      font-size: 14px;
      min-width: 0;
    }
    .badge {
      font-size: 12px;
      padding: 3px 9px;
      border-radius: 999px;
      background: var(--panel-2);
      border: 1px solid var(--border);
      color: var(--muted);
      white-space: nowrap;
    }
    .badge.ok { color: var(--ok-text); border-color: var(--ok-border); background: var(--ok-bg); }
    .badge.warn { color: var(--warn-text); border-color: var(--warn-border); background: var(--warn-bg); cursor: pointer; }
    .header-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    a.btn-link, button {
      font: inherit;
      font-size: 13px;
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--panel);
      color: var(--text);
      cursor: pointer;
      text-decoration: none;
      transition: background 0.15s, border-color 0.15s;
    }
    button:hover, a.btn-link:hover { background: var(--panel-2); }
    button.primary {
      background: var(--primary);
      border-color: var(--primary);
      color: #fff;
      font-weight: 500;
    }
    button.primary:hover { background: var(--primary-hover); }
    button.danger { color: var(--danger); border-color: var(--danger-border); background: var(--danger-soft); }
    button.danger:hover { filter: brightness(0.96); }
    button.chip {
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--panel-2);
    }
    button:disabled { opacity: 0.55; cursor: not-allowed; }

    .layout {
      flex: 1;
      display: grid;
      grid-template-columns: 256px 1fr;
      min-height: 0;
    }
    aside {
      background: var(--panel);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .aside-head {
      padding: 14px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .aside-title {
      font-size: 12px;
      color: var(--muted);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .create-row { display: flex; gap: 6px; }
    input[type="text"], input[type="password"], input[type="number"], select {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 10px;
      font: inherit;
      font-size: 13px;
      outline: none;
    }
    input:focus, select:focus { border-color: var(--primary); }
    .create-row input { flex: 1; min-width: 0; }
    .col-list {
      flex: 1;
      overflow-y: auto;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .col-item {
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid transparent;
      cursor: pointer;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .col-item:hover { background: var(--panel-2); }
    .col-item.active {
      background: var(--primary-soft);
      border-color: var(--primary);
    }
    .col-name { font-size: 14px; font-weight: 500; word-break: break-all; }
    .col-meta { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .col-del { padding: 3px 7px; font-size: 11px; opacity: 0.75; }
    .col-del:hover { opacity: 1; }

    main {
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow: hidden;
    }
    .tabs {
      display: flex;
      gap: 6px;
      padding: 10px 20px 0;
      border-bottom: 1px solid var(--border);
      background: var(--panel);
      flex-shrink: 0;
    }
    .tab {
      padding: 9px 14px;
      font-size: 13px;
      color: var(--muted);
      border: none;
      background: transparent;
      border-bottom: 2px solid transparent;
      border-radius: 0;
      cursor: pointer;
    }
    .tab:hover { color: var(--text); background: transparent; }
    .tab.active {
      color: var(--primary);
      border-bottom-color: var(--primary);
      font-weight: 600;
    }
    .content {
      flex: 1;
      overflow-y: auto;
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
    }
    .card h3 {
      margin: 0 0 12px;
      font-size: 14px;
      font-weight: 600;
    }
    .hint { font-size: 12px; color: var(--muted); line-height: 1.6; margin: 0 0 12px; }
    .dropzone {
      border: 2px dashed var(--border);
      border-radius: var(--radius);
      padding: 26px 18px;
      text-align: center;
      cursor: pointer;
      transition: border-color 0.15s, background 0.15s;
    }
    .dropzone.dragover {
      border-color: var(--primary);
      background: var(--primary-soft);
    }
    .dropzone p { margin: 6px 0; color: var(--muted); font-size: 13px; }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .row input.grow { flex: 1; min-width: 240px; }
    .form-grid {
      display: grid;
      grid-template-columns: 140px 1fr;
      gap: 10px 12px;
      align-items: center;
      margin-bottom: 14px;
    }
    .form-grid label { font-size: 13px; color: var(--muted); }
    .form-grid input { width: 100%; }
    .log-box {
      margin-top: 12px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 12px;
      color: var(--text);
      white-space: pre-wrap;
      max-height: 200px;
      overflow-y: auto;
      display: none;
    }
    .doc-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px 16px;
      margin-bottom: 12px;
    }
    .doc-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    .doc-title { font-size: 14px; font-weight: 600; }
    .doc-sub { font-size: 12px; color: var(--muted); margin-top: 4px; word-break: break-all; }
    .toc-list {
      margin-top: 12px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .toc-item {
      font-size: 12px;
      padding: 5px 8px;
      border-radius: 6px;
      color: var(--text);
      cursor: pointer;
      display: flex;
      justify-content: space-between;
    }
    .toc-item:hover { background: var(--panel-2); }
    .section-viewer {
      margin-top: 12px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      font-size: 13px;
      line-height: 1.65;
      white-space: pre-wrap;
      max-height: 360px;
      overflow-y: auto;
    }
    .hit-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px 16px;
      margin-bottom: 12px;
    }
    .hit-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      margin-bottom: 8px;
      font-size: 12px;
      color: var(--muted);
    }
    .hit-body {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 13px;
      line-height: 1.65;
      white-space: pre-wrap;
      max-height: 280px;
      overflow-y: auto;
    }
    .empty { color: var(--muted); font-size: 13px; text-align: center; padding: 32px 12px; }
    .toast {
      position: fixed;
      right: 20px;
      bottom: 20px;
      background: var(--panel);
      border: 1px solid var(--primary);
      color: var(--text);
      padding: 10px 16px;
      border-radius: 8px;
      font-size: 13px;
      display: none;
      z-index: 999;
      box-shadow: var(--shadow);
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span>知识库管理台</span>
      <span id="modeBadge" class="badge" title="点击前往模型设置">加载中...</span>
    </div>
    <div class="header-actions">
      <button id="btnToggleTheme" title="切换浅色/暗色主题">切换主题</button>
      <button id="btnRefresh">刷新</button>
      <a id="btnOpenChat" class="btn-link" href="/" target="_blank">打开对话工作台 ↗</a>
    </div>
  </header>

  <div class="layout">
    <aside>
      <div class="aside-head">
        <div class="aside-title">
          <span>知识库集合</span>
          <span id="totalCollections">0 个</span>
        </div>
        <div class="create-row">
          <input id="newColName" type="text" placeholder="新知识库名称（如 notes）" />
          <button id="btnCreateCol" class="primary">新建</button>
        </div>
      </div>
      <div id="colList" class="col-list"></div>
    </aside>

    <main>
      <div class="tabs">
        <button class="tab active" data-tab="ingest">导入与解析</button>
        <button class="tab" data-tab="docs">文档与目录树</button>
        <button class="tab" data-tab="search">在线检索调试</button>
        <button class="tab" data-tab="settings">模型设置与向量化</button>
      </div>

      <div class="content">
        <!-- Tab 1: 导入与解析 -->
        <section id="tab-ingest">
          <div class="card">
            <h3>方式一：拖拽或选择本地文件上传解析</h3>
            <div class="row" style="margin-bottom: 12px;">
              <span style="font-size:13px;color:var(--muted);">目标知识库：</span>
              <select id="uploadCollectionSelect"></select>
              <span style="font-size:12px;color:var(--muted);">支持 .md / .txt / .pdf / .docx（保留表格与标题）/ .json / 常见代码</span>
            </div>
            <div id="dropzone" class="dropzone">
              <div style="font-size:24px;">⬆️</div>
              <p><strong>点击选择文件</strong>，或将本地文档直接拖拽到这里（支持多选）</p>
              <p>自动解析结构化正文、构建目录树与父子切片；已配置 Embedding 时自动同步向量化</p>
              <input id="fileInput" type="file" multiple style="display:none;" />
            </div>
            <div id="uploadLog" class="log-box"></div>
          </div>

          <div class="card">
            <h3>方式二：导入本机文件夹或文件路径（增量扫描）</h3>
            <div class="row">
              <input id="ingestPathInput" class="grow" type="text" placeholder="输入绝对路径，例如 D:\\我的笔记 或 D:\\docs\\报告.docx" />
              <label style="font-size:12px;color:var(--muted);display:flex;align-items:center;gap:4px;">
                <input id="ingestForceCheck" type="checkbox" /> 强制重建
              </label>
              <button id="btnIngestPath" class="primary">开始导入</button>
            </div>
            <div id="pathLog" class="log-box"></div>
          </div>
        </section>

        <!-- Tab 2: 文档与目录树 -->
        <section id="tab-docs" style="display:none;">
          <div id="docsContainer"></div>
        </section>

        <!-- Tab 3: 在线检索调试 -->
        <section id="tab-search" style="display:none;">
          <div class="card">
            <h3>混合检索测试（FTS5 关键词 + 向量语义 RRF + 可选 Rerank + 父块回溯）</h3>
            <div class="row">
              <input id="searchQueryInput" class="grow" type="text" placeholder="输入自然语言问题或关键词，回车立即检索..." />
              <select id="searchScopeSelect">
                <option value="">全部知识库</option>
              </select>
              <input id="searchTopK" type="number" min="1" max="20" value="5" style="width:72px;" title="返回条数 TopK" />
              <label style="font-size:12px;color:var(--muted);display:flex;align-items:center;gap:4px;">
                <input id="searchExpandParent" type="checkbox" checked /> 展开完整父块
              </label>
              <button id="btnSearch" class="primary">检索</button>
            </div>
          </div>
          <div id="searchResults"></div>
        </section>

        <!-- Tab 4: 模型设置与一键全库向量化 -->
        <section id="tab-settings" style="display:none;">
          <div class="card">
            <h3>1. Embedding 语义向量模型（开启混合检索的核心）</h3>
            <p class="hint">配置任意 OpenAI 兼容的 Embedding 接口（点击下方预设可一键填入地址与推荐模型），保存后立即生效，无需重启。</p>
            <div class="row" style="margin-bottom: 14px;">
              <span style="font-size:12px;color:var(--muted);">一键预设：</span>
              <button class="chip" data-preset="siliconflow">硅基流动 (BGE-M3 + Reranker)</button>
              <button class="chip" data-preset="ollama">本地 Ollama (离线)</button>
              <button class="chip" data-preset="zhipu">智谱 AI</button>
              <button class="chip" data-preset="dashscope">通义千问 (百炼)</button>
              <button class="chip" data-preset="openai">OpenAI</button>
            </div>
            <div class="form-grid">
              <label for="cfgEmbBaseUrl">Embedding 地址</label>
              <input id="cfgEmbBaseUrl" type="text" placeholder="例如 https://api.siliconflow.cn/v1" />

              <label for="cfgEmbApiKey">Embedding Key</label>
              <input id="cfgEmbApiKey" type="password" placeholder="输入 API Key（留空保持当前已保存密钥，Ollama 可不填）" />

              <label for="cfgEmbModel">Embedding 模型</label>
              <input id="cfgEmbModel" type="text" placeholder="例如 BAAI/bge-m3 或 nomic-embed-text" />
            </div>

            <h3 style="margin-top: 18px;">2. Reranker 精排模型（可选，进一步提升 Top-5 准确度）</h3>
            <div class="form-grid">
              <label for="cfgRerankBaseUrl">Rerank 地址</label>
              <input id="cfgRerankBaseUrl" type="text" placeholder="例如 https://api.siliconflow.cn/v1/rerank（可选）" />

              <label for="cfgRerankApiKey">Rerank Key</label>
              <input id="cfgRerankApiKey" type="password" placeholder="输入 API Key（留空保持当前已保存密钥）" />

              <label for="cfgRerankModel">Rerank 模型</label>
              <input id="cfgRerankModel" type="text" placeholder="例如 BAAI/bge-reranker-v2-m3（可选）" />
            </div>

            <div class="row">
              <button id="btnSaveSettings" class="primary">保存配置</button>
              <button id="btnTestSettings">测试连接</button>
              <span id="savedKeyHint" style="font-size:12px;color:var(--muted);"></span>
            </div>
            <div id="settingsLog" class="log-box"></div>
          </div>

          <div class="card">
            <h3>3. 一键全库向量化（为已导入文档补算/重算向量）</h3>
            <p class="hint">修改或首次配置 Embedding 后，点击下方按钮即可将现有文档全部向量化，立即开启混合检索。</p>
            <div class="row">
              <select id="reembedScopeSelect">
                <option value="">全部知识库</option>
              </select>
              <label style="font-size:12px;color:var(--muted);display:flex;align-items:center;gap:4px;">
                <input id="reembedForceCheck" type="checkbox" /> 强制全量重算
              </label>
              <button id="btnReembed" class="primary">一键向量化</button>
              <span id="reembedStats" style="font-size:12px;color:var(--muted);"></span>
            </div>
            <div id="reembedLog" class="log-box"></div>
          </div>
        </section>
      </div>
    </main>
  </div>

  <div id="toast" class="toast"></div>

  <script>
    const PRESETS = {
      siliconflow: {
        embeddingBaseUrl: 'https://api.siliconflow.cn/v1',
        embeddingModel: 'BAAI/bge-m3',
        rerankBaseUrl: 'https://api.siliconflow.cn/v1/rerank',
        rerankModel: 'BAAI/bge-reranker-v2-m3',
      },
      ollama: {
        embeddingBaseUrl: 'http://127.0.0.1:11434/v1',
        embeddingModel: 'bge-m3',
        rerankBaseUrl: '',
        rerankModel: '',
      },
      zhipu: {
        embeddingBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        embeddingModel: 'embedding-3',
        rerankBaseUrl: '',
        rerankModel: '',
      },
      dashscope: {
        embeddingBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        embeddingModel: 'text-embedding-v3',
        rerankBaseUrl: '',
        rerankModel: '',
      },
      openai: {
        embeddingBaseUrl: 'https://api.openai.com/v1',
        embeddingModel: 'text-embedding-3-small',
        rerankBaseUrl: '',
        rerankModel: '',
      },
    };

    const state = {
      collections: [],
      selectedCollection: '',
      activeTab: 'ingest',
    };

    const $ = (id) => document.getElementById(id);

    function applyTheme(theme) {
      const normalized = theme === 'dark' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', normalized);
      const btn = $('btnToggleTheme');
      if (btn) btn.textContent = normalized === 'dark' ? '切换浅色' : '切换暗色';
    }

    // 初始化主题：优先 URL ?theme=...，其次系统偏好
    (function initTheme() {
      const qs = new URLSearchParams(location.search);
      const fromUrl = qs.get('theme');
      if (fromUrl === 'dark' || fromUrl === 'light') {
        applyTheme(fromUrl);
      } else {
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        applyTheme(prefersDark ? 'dark' : 'light');
      }
      window.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'dsh-kb-theme') {
          applyTheme(event.data.theme);
        }
      });
    })();

    $('btnToggleTheme').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });

    function showToast(msg) {
      const el = $('toast');
      el.textContent = msg;
      el.style.display = 'block';
      clearTimeout(el._timer);
      el._timer = setTimeout(() => { el.style.display = 'none'; }, 3200);
    }

    function escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    async function api(url, options) {
      const res = await fetch(url, options);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    }

    function switchTab(tab) {
      state.activeTab = tab;
      document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
      ['ingest', 'docs', 'search', 'settings'].forEach(t => {
        $('tab-' + t).style.display = t === tab ? 'block' : 'none';
      });
      if (tab === 'docs') refreshDocuments().catch(err => showToast(err.message));
    }

    function fillSettingsForm(settings) {
      if (!settings) return;
      $('cfgEmbBaseUrl').value = settings.embeddingBaseUrl || '';
      $('cfgEmbModel').value = settings.embeddingModel || '';
      $('cfgEmbApiKey').value = '';
      $('cfgRerankBaseUrl').value = settings.rerankBaseUrl || '';
      $('cfgRerankModel').value = settings.rerankModel || '';
      $('cfgRerankApiKey').value = '';

      const hints = [];
      if (settings.hasEmbeddingApiKey) hints.push('Embedding Key 已保存 (' + settings.embeddingApiKeyMasked + ')');
      if (settings.hasRerankApiKey) hints.push('Rerank Key 已保存 (' + settings.rerankApiKeyMasked + ')');
      $('savedKeyHint').textContent = hints.join(' · ');
    }

    async function refreshOverview() {
      const data = await api('/kb-api/overview');
      const caps = data.capabilities;
      const badge = $('modeBadge');
      if (caps.embeddingEnabled && caps.rerankEnabled) {
        badge.textContent = '混合检索 + Rerank (' + caps.embeddingModel + ')';
        badge.className = 'badge ok';
      } else if (caps.embeddingEnabled) {
        badge.textContent = '混合检索 (' + caps.embeddingModel + ')';
        badge.className = 'badge ok';
      } else {
        badge.textContent = '仅关键词模式 · 点击配置向量模型';
        badge.className = 'badge warn';
      }

      fillSettingsForm(data.settings);

      state.collections = data.collections || [];
      $('totalCollections').textContent = state.collections.length + ' 个';

      let totalChunks = 0;
      let totalEmbedded = 0;
      for (const c of state.collections) {
        totalChunks += c.chunkCount;
        totalEmbedded += c.embeddedChunkCount;
      }
      $('reembedStats').textContent = '当前共 ' + totalChunks + ' 个切片，已向量化 ' + totalEmbedded + ' 个';

      if (state.selectedCollection && !state.collections.some(c => c.name === state.selectedCollection)) {
        state.selectedCollection = '';
      }
      if (!state.selectedCollection && state.collections.length > 0) {
        state.selectedCollection = state.collections[0].name;
      }

      renderCollections();
      renderSelects();
      if (state.activeTab === 'docs') {
        await refreshDocuments();
      }
    }

    function renderCollections() {
      const list = $('colList');
      if (state.collections.length === 0) {
        list.innerHTML = '<div class="empty">暂无知识库<br/>在上方输入名称新建一个</div>';
        return;
      }
      list.innerHTML = state.collections.map(c => {
        const active = c.name === state.selectedCollection ? 'active' : '';
        return '<div class="col-item ' + active + '" data-col="' + escapeHtml(c.name) + '">' +
          '<div><div class="col-name">' + escapeHtml(c.name) + '</div>' +
          '<div class="col-meta">' + c.documentCount + ' 篇 · ' + c.chunkCount + ' 切片（向量 ' + c.embeddedChunkCount + '）</div></div>' +
          '<button class="danger col-del" data-del-col="' + escapeHtml(c.name) + '">删</button>' +
        '</div>';
      }).join('');

      list.querySelectorAll('.col-item').forEach(el => {
        el.addEventListener('click', async (e) => {
          if (e.target.closest('[data-del-col]')) return;
          state.selectedCollection = el.getAttribute('data-col');
          renderCollections();
          renderSelects();
          if (state.activeTab === 'docs') await refreshDocuments();
        });
      });

      list.querySelectorAll('[data-del-col]').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const name = btn.getAttribute('data-del-col');
          if (!confirm('确定删除知识库「' + name + '」及其全部文档和索引吗？')) return;
          await api('/kb-api/collections?name=' + encodeURIComponent(name), { method: 'DELETE' });
          showToast('已删除知识库：' + name);
          await refreshOverview();
        });
      });
    }

    function renderSelects() {
      const uploadSel = $('uploadCollectionSelect');
      const searchSel = $('searchScopeSelect');
      const reembedSel = $('reembedScopeSelect');
      if (state.collections.length === 0) {
        uploadSel.innerHTML = '<option value="default">default（自动创建）</option>';
      } else {
        uploadSel.innerHTML = state.collections.map(c =>
          '<option value="' + escapeHtml(c.name) + '"' + (c.name === state.selectedCollection ? ' selected' : '') + '>' + escapeHtml(c.name) + '</option>'
        ).join('');
      }
      const allOptions = '<option value="">全部知识库</option>' + state.collections.map(c =>
        '<option value="' + escapeHtml(c.name) + '"' + (c.name === state.selectedCollection ? ' selected' : '') + '>' + escapeHtml(c.name) + '</option>'
      ).join('');
      searchSel.innerHTML = allOptions;
      reembedSel.innerHTML = allOptions;
    }

    async function refreshDocuments() {
      const container = $('docsContainer');
      const query = state.selectedCollection ? ('?collection=' + encodeURIComponent(state.selectedCollection)) : '';
      const data = await api('/kb-api/documents' + query);
      const docs = data.documents || [];
      if (docs.length === 0) {
        container.innerHTML = '<div class="empty">当前知识库还没有文档，请先切到「导入与解析」上传文件或导入目录。</div>';
        return;
      }

      container.innerHTML = docs.map(doc => {
        const tocHtml = (doc.toc || []).map(node => {
          const pad = Math.max(0, (node.level - 1) * 14);
          return '<div class="toc-item" data-doc="' + escapeHtml(doc.docId) + '" data-seq="' + node.startParentSeq + '" data-count="' + Math.max(1, node.parentCount) + '" style="padding-left:' + (8 + pad) + 'px">' +
            '<span>' + escapeHtml(node.title) + '</span>' +
            '<span style="color:var(--muted);">seq ' + node.startParentSeq + ' · ' + node.parentCount + ' 块</span>' +
          '</div>';
        }).join('');

        return '<div class="doc-card">' +
          '<div class="doc-head">' +
            '<div>' +
              '<div class="doc-title">' + escapeHtml(doc.title) + ' <span class="badge">' + escapeHtml(doc.collection) + '</span></div>' +
              '<div class="doc-sub">' + escapeHtml(doc.sourcePath) + ' · ' + doc.parentCount + ' 节 · ' + doc.chunkCount + ' 子切片</div>' +
            '</div>' +
            '<button class="danger" data-del-doc="' + escapeHtml(doc.docId) + '">删除</button>' +
          '</div>' +
          (tocHtml ? '<div class="toc-list">' + tocHtml + '</div>' : '') +
          '<div class="section-viewer" id="viewer-' + escapeHtml(doc.docId) + '" style="display:none;"></div>' +
        '</div>';
      }).join('');

      container.querySelectorAll('[data-del-doc]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const docId = btn.getAttribute('data-del-doc');
          if (!confirm('确定删除这篇文档吗？')) return;
          await api('/kb-api/documents?docId=' + encodeURIComponent(docId), { method: 'DELETE' });
          showToast('文档已删除');
          await refreshOverview();
        });
      });

      container.querySelectorAll('.toc-item').forEach(item => {
        item.addEventListener('click', async () => {
          const docId = item.getAttribute('data-doc');
          const seq = item.getAttribute('data-seq');
          const count = item.getAttribute('data-count');
          const viewer = $('viewer-' + docId);
          viewer.style.display = 'block';
          viewer.textContent = '加载章节内容中...';
          try {
            const res = await api('/kb-api/sections?docId=' + encodeURIComponent(docId) + '&startSeq=' + seq + '&count=' + count);
            viewer.textContent = (res.sections || []).map(s => '### ' + s.headingPath + '\\n\\n' + s.content).join('\\n\\n---\\n\\n');
          } catch (err) {
            viewer.textContent = '加载失败：' + err.message;
          }
        });
      });
    }

    function fileToBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || '');
          const idx = res.indexOf(',');
          resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
        reader.readAsDataURL(file);
      });
    }

    async function handleFilesUpload(fileList) {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;
      const collection = $('uploadCollectionSelect').value || 'default';
      const logEl = $('uploadLog');
      logEl.style.display = 'block';
      logEl.textContent = '准备上传 ' + files.length + ' 个文件到知识库 [' + collection + ']...\\n';

      for (const file of files) {
        logEl.textContent += '⏳ 正在上传并解析：' + file.name + ' ... ';
        try {
          const contentBase64 = await fileToBase64(file);
          const res = await api('/kb-api/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ collection, filename: file.name, contentBase64, force: true }),
          });
          const s = res.summary;
          if (s.failed && s.failed.length > 0) {
            logEl.textContent += '❌ 失败（' + s.failed[0].reason + '）\\n';
          } else {
            logEl.textContent += '✅ 成功（写入 ' + s.totalChunksWritten + ' 切片，向量化=' + (s.embedded ? '是' : '否') + '）\\n';
          }
        } catch (err) {
          logEl.textContent += '❌ 失败（' + err.message + '）\\n';
        }
      }
      state.selectedCollection = collection;
      await refreshOverview();
      showToast('上传解析完成');
    }

    // Tab 切换 & 点击徽章跳转模型设置
    document.querySelectorAll('.tab').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });
    $('modeBadge').addEventListener('click', () => switchTab('settings'));

    // 预设按钮
    document.querySelectorAll('[data-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-preset');
        const p = PRESETS[key];
        if (!p) return;
        $('cfgEmbBaseUrl').value = p.embeddingBaseUrl;
        $('cfgEmbModel').value = p.embeddingModel;
        $('cfgRerankBaseUrl').value = p.rerankBaseUrl;
        $('cfgRerankModel').value = p.rerankModel;
        showToast('已填入预设，请补充 API Key 后点击「保存配置」');
      });
    });

    // 保存模型配置
    $('btnSaveSettings').addEventListener('click', async () => {
      const logEl = $('settingsLog');
      logEl.style.display = 'block';
      logEl.textContent = '⏳ 正在保存配置...';
      try {
        await api('/kb-api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            embeddingBaseUrl: $('cfgEmbBaseUrl').value.trim(),
            embeddingApiKey: $('cfgEmbApiKey').value.trim(),
            embeddingModel: $('cfgEmbModel').value.trim(),
            rerankBaseUrl: $('cfgRerankBaseUrl').value.trim(),
            rerankApiKey: $('cfgRerankApiKey').value.trim(),
            rerankModel: $('cfgRerankModel').value.trim(),
          }),
        });
        logEl.textContent = '✅ 配置已保存并立即生效！可点击「测试连接」验证，或点击下方「一键向量化」为已有文档补算向量。';
        await refreshOverview();
        showToast('模型配置已保存并生效');
      } catch (err) {
        logEl.textContent = '❌ 保存失败：' + err.message;
      }
    });

    // 测试连接
    $('btnTestSettings').addEventListener('click', async () => {
      const logEl = $('settingsLog');
      logEl.style.display = 'block';
      logEl.textContent = '⏳ 正在测试 Embedding / Rerank 接口连接...';
      try {
        const res = await api('/kb-api/settings/test', { method: 'POST' });
        const r = res.report;
        const lines = [];
        if (r.embedding.configured) {
          lines.push(
            r.embedding.ok
              ? '✅ Embedding 连接成功（维度=' + r.embedding.dimension + '，耗时=' + r.embedding.latencyMs + 'ms）'
              : '❌ Embedding 连接失败：' + r.embedding.error
          );
        } else {
          lines.push('ℹ️ Embedding 未配置（当前为纯 FTS5 关键词模式）');
        }
        if (r.rerank.configured) {
          lines.push(
            r.rerank.ok
              ? '✅ Rerank 连接成功（耗时=' + r.rerank.latencyMs + 'ms）'
              : '❌ Rerank 连接失败：' + r.rerank.error
          );
        } else {
          lines.push('ℹ️ Rerank 未配置（可选）');
        }
        logEl.textContent = lines.join('\\n');
      } catch (err) {
        logEl.textContent = '❌ 测试失败：' + err.message;
      }
    });

    // 一键全库向量化
    $('btnReembed').addEventListener('click', async () => {
      const btn = $('btnReembed');
      const logEl = $('reembedLog');
      logEl.style.display = 'block';
      logEl.textContent = '⏳ 正在批量计算向量并写入 SQLite，请稍候...';
      btn.disabled = true;
      try {
        const res = await api('/kb-api/reembed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            collection: $('reembedScopeSelect').value,
            forceAll: $('reembedForceCheck').checked,
          }),
        });
        const r = res.result;
        if (r.totalTargeted === 0) {
          logEl.textContent = '✅ 所有切片均已是当前模型（' + r.model + '）的最新向量，无需重复计算。';
        } else {
          logEl.textContent = '✅ 向量化完成！处理 ' + r.embeddedCount + ' 个切片（模型=' + r.model + '，维度=' + r.dimension + '，耗时=' + r.durationMs + 'ms）。';
        }
        await refreshOverview();
        showToast('向量化完成');
      } catch (err) {
        logEl.textContent = '❌ 向量化失败：' + err.message;
      } finally {
        btn.disabled = false;
      }
    });

    // 新建知识库
    $('btnCreateCol').addEventListener('click', async () => {
      const name = $('newColName').value.trim();
      if (!name) return showToast('请先输入知识库名称');
      try {
        await api('/kb-api/collections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        });
        $('newColName').value = '';
        state.selectedCollection = name;
        await refreshOverview();
        showToast('已创建知识库：' + name);
      } catch (err) {
        showToast('创建失败：' + err.message);
      }
    });

    // 拖拽 & 点击上传
    const dropzone = $('dropzone');
    const fileInput = $('fileInput');
    dropzone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      handleFilesUpload(fileInput.files);
      fileInput.value = '';
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      handleFilesUpload(e.dataTransfer.files);
    });

    // 本地路径批量导入
    $('btnIngestPath').addEventListener('click', async () => {
      const targetPath = $('ingestPathInput').value.trim();
      if (!targetPath) return showToast('请输入文件或目录路径');
      const collection = $('uploadCollectionSelect').value || 'default';
      const force = $('ingestForceCheck').checked;
      const logEl = $('pathLog');
      logEl.style.display = 'block';
      logEl.textContent = '⏳ 正在扫描并解析：' + targetPath + ' ...';
      try {
        const res = await api('/kb-api/ingest-path', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ collection, path: targetPath, force }),
        });
        const s = res.summary;
        let msg = '✅ 导入完成（库：' + s.collection + '）\\n' +
          '扫描文件：' + s.scanned + ' | 新入库/更新：' + s.ingested + ' | 跳过未改动：' + s.skipped + ' | 写入切片：' + s.totalChunksWritten + ' | 向量化：' + (s.embedded ? '是' : '否');
        if (s.failed && s.failed.length > 0) {
          msg += '\\n失败文件：\\n' + s.failed.map(f => '- ' + f.path + ': ' + f.reason).join('\\n');
        }
        logEl.textContent = msg;
        state.selectedCollection = collection;
        await refreshOverview();
        showToast('路径导入完成');
      } catch (err) {
        logEl.textContent = '❌ 导入失败：' + err.message;
      }
    });

    // 在线检索
    async function runSearch() {
      const query = $('searchQueryInput').value.trim();
      if (!query) return showToast('请输入检索问题');
      const collection = $('searchScopeSelect').value;
      const topK = Number($('searchTopK').value) || 5;
      const expandParent = $('searchExpandParent').checked;
      const out = $('searchResults');
      out.innerHTML = '<div class="empty">检索中...</div>';
      try {
        const res = await api('/kb-api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, collection, topK, expandParent }),
        });
        if (!res.hits || res.hits.length === 0) {
          out.innerHTML = '<div class="empty">未检索到相关内容（模式：' + escapeHtml(res.mode) + '）</div>';
          return;
        }
        out.innerHTML = res.hits.map(h =>
          '<div class="hit-card">' +
            '<div class="hit-meta">' +
              '<span class="badge ok">#' + h.rank + '</span>' +
              '<strong>' + escapeHtml(h.title) + ' &gt; ' + escapeHtml(h.headingPath) + '</strong>' +
              '<span class="badge">' + escapeHtml(h.collection) + '</span>' +
              '<span class="badge">score ' + h.score + '</span>' +
              '<span class="badge">' + escapeHtml((h.matchedBy || []).join('+')) + '</span>' +
            '</div>' +
            '<div class="doc-sub" style="margin-bottom:8px;">' + escapeHtml(h.sourcePath) + '</div>' +
            '<div class="hit-body">' + escapeHtml(h.parentContent || h.snippet) + '</div>' +
          '</div>'
        ).join('');
      } catch (err) {
        out.innerHTML = '<div class="empty">检索失败：' + escapeHtml(err.message) + '</div>';
      }
    }

    $('btnSearch').addEventListener('click', runSearch);
    $('searchQueryInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runSearch();
    });
    $('btnRefresh').addEventListener('click', refreshOverview);

    if (window.self !== window.top || new URLSearchParams(location.search).get('embed') === '1') {
      const openChatBtn = $('btnOpenChat');
      if (openChatBtn) openChatBtn.style.display = 'none';
    }

    refreshOverview().catch(err => showToast('加载失败：' + err.message));
  </script>
</body>
</html>`
}
