/** 渲染「行动中心 / 今日概览」独立工作台页面（对齐暖白纸感/暖石炭灰 + 森林墨绿体系）。 */
export function renderWorkbenchHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>行动中心 · WuLi Agent</title>
  <style>
    :root {
      --bg: #f5f4f0; --surface: #fff; --surface-2: #efede7;
      --text: #1c1c1a; --muted: #5c5b56;
      --line: rgba(28,28,26,.10); --line-strong: rgba(28,28,26,.18);
      --accent: #1f4e46; --accent-soft: rgba(31,78,70,.10);
      --ok: #1f6b53; --ok-soft: rgba(31,107,83,.12);
      --warn: #a46418; --warn-soft: rgba(164,100,24,.12);
      --danger: #b93c31; --danger-soft: rgba(185,60,49,.12);
    }
    :root[data-theme="dark"] {
      --bg: #141413; --surface: #1c1c1a; --surface-2: #242421;
      --text: #f0eee8; --muted: #a19e96;
      --line: rgba(240,238,232,.09); --line-strong: rgba(240,238,232,.16);
      --accent: #7eb5a6; --accent-soft: rgba(126,181,166,.14);
      --ok: #7eb5a6; --ok-soft: rgba(126,181,166,.16);
      --warn: #dfad67; --warn-soft: rgba(223,173,103,.16);
      --danger: #e58378; --danger-soft: rgba(229,131,120,.16);
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; font-size: 14px; line-height: 1.55; }
    .wrap { max-width: 1080px; margin: 0 auto; padding: 28px 24px 64px; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 24px; font-weight: 650; letter-spacing: -.02em; }
    .sub { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
    button { border: 1px solid var(--line-strong); background: var(--surface); color: var(--text); border-radius: 8px; padding: 7px 14px; cursor: pointer; font-size: 13px; }
    button:hover { background: var(--surface-2); }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px; }
    @media (max-width: 760px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .kpi { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 16px; cursor: pointer; transition: border-color .16s ease, transform .16s ease; }
    .kpi:hover { border-color: var(--accent); transform: translateY(-1px); }
    .kpi .label { font-size: 12px; color: var(--muted); }
    .kpi .val { font-size: 24px; font-weight: 650; margin-top: 6px; }
    .kpi .note { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .grid { display: grid; grid-template-columns: 1.1fr .9fr; gap: 14px; }
    @media (max-width: 820px) { .grid { grid-template-columns: 1fr; } }
    .card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 18px; }
    .card h2 { margin: 0 0 12px; font-size: 15px; font-weight: 600; }
    .item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 12px; border: 1px solid var(--line); border-radius: 10px; margin-bottom: 8px; background: var(--bg); }
    .item:last-child { margin-bottom: 0; }
    .item .title { font-weight: 550; }
    .item .desc { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .badge { padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
    .badge.ok { background: var(--ok-soft); color: var(--ok); }
    .badge.warn { background: var(--warn-soft); color: var(--warn); }
    .badge.danger { background: var(--danger-soft); color: var(--danger); }
    .badge.info { background: var(--accent-soft); color: var(--accent); }
    .kbd { font-family: ui-monospace, monospace; font-size: 11.5px; padding: 2px 6px; border: 1px solid var(--line-strong); border-radius: 5px; background: var(--surface-2); }
    .empty { color: var(--muted); text-align: center; padding: 28px 12px; font-size: 13px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <div>
        <h1>行动中心 · 今日概览</h1>
        <p class="sub">集中处理失败/进行中任务、知识库与记忆动态 · 随时按 <span class="kbd">Ctrl</span> + <span class="kbd">K</span> 打开全局命令面板</p>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <button id="paletteBtn" type="button">打开命令面板 (Ctrl+K)</button>
        <button id="refreshBtn" type="button">刷新</button>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi" data-nav="custom-kb"><div class="label">知识库文档</div><div class="val" id="kKb">—</div><div class="note" id="kKbSub">集合 —</div></div>
      <div class="kpi" data-nav="custom-studio"><div class="label">统一素材 / 创作</div><div class="val" id="kAssets">—</div><div class="note" id="kStudioSub">排队 0 · 失败 0</div></div>
      <div class="kpi" data-nav="custom-canvas"><div class="label">视频画布项目</div><div class="val" id="kCanvas">—</div><div class="note">多模态分镜与导出</div></div>
      <div class="kpi" data-nav="custom-rsi-loop"><div class="label">有效记忆 / RSI</div><div class="val" id="kMem">—</div><div class="note" id="kRsiSub">版本 —</div></div>
    </div>

    <div class="grid">
      <div class="card">
        <h2>待关注事项</h2>
        <div id="attentionBox" class="empty">正在汇总工作台状态…</div>
      </div>
      <div class="card">
        <h2>最近创作任务</h2>
        <div id="tasksBox" class="empty">暂无任务记录</div>
      </div>
    </div>
  </div>
  <script>
    (function () {
      const qs = new URLSearchParams(location.search);
      const t = qs.get('theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light';
      window.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'dsh-workbench-theme') {
          document.documentElement.dataset.theme = e.data.theme === 'dark' ? 'dark' : 'light';
        }
      });
      const nav = (panelId) => window.parent?.postMessage({ type: 'dsh-workbench-nav', panelId }, '*');
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      document.querySelectorAll('[data-nav]').forEach((el) => el.addEventListener('click', () => nav(el.dataset.nav)));
      document.getElementById('paletteBtn').addEventListener('click', () => window.parent?.postMessage({ type: 'dsh-open-palette' }, '*'));

      async function load() {
        const res = await fetch('/workbench-api/overview');
        const data = await res.json();
        const c = data.counts;
        document.getElementById('kKb').textContent = c.kbDocuments;
        document.getElementById('kKbSub').textContent = '知识库集合 ' + c.kbCollections + ' 个';
        document.getElementById('kAssets').textContent = c.assets;
        document.getElementById('kStudioSub').textContent = '排队 ' + c.studioRunning + ' · 失败 ' + c.studioFailed;
        document.getElementById('kCanvas').textContent = c.canvasProjects;
        document.getElementById('kMem').textContent = c.activeFacts + ' / ' + c.reflections;
        document.getElementById('kRsiSub').textContent = '生效版本 ' + (data.activeRsiVersion || '未建立');

        const ab = document.getElementById('attentionBox');
        if (!data.attentionItems.length) {
          ab.className = 'empty'; ab.textContent = '一切运行平稳，当前没有待处理事项。';
        } else {
          ab.className = '';
          ab.innerHTML = data.attentionItems.map((a) =>
            '<div class="item"><div><div class="title">' + esc(a.title) + '</div><div class="desc">' + esc(a.detail) + '</div></div>'
            + '<button data-go="' + esc(a.panelId) + '">前往</button></div>'
          ).join('');
          ab.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => nav(b.dataset.go)));
        }

        const tb = document.getElementById('tasksBox');
        if (!data.recentTasks.length) {
          tb.className = 'empty'; tb.textContent = '暂无最近创作任务';
        } else {
          tb.className = '';
          tb.innerHTML = data.recentTasks.map((job) => {
            const cls = job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'danger' : 'warn';
            return '<div class="item"><div><div class="title">' + esc(job.title) + '</div><div class="desc">' + esc(job.kind) + ' · ' + new Date(job.createdAt).toLocaleString('zh-CN', { hour12: false }) + '</div></div>'
              + '<span class="badge ' + cls + '">' + esc(job.status) + '</span></div>';
          }).join('');
        }
      }
      document.getElementById('refreshBtn').addEventListener('click', load);
      load();
    })();
  </script>
</body>
</html>`
}
