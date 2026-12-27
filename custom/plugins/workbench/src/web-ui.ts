import { readFileSync } from 'node:fs'

/** 行动中心样式表，拆为独立 CSS 文件便于维护与花括号审计。 */
const WORKBENCH_CSS = readFileSync(new URL('./web-ui.css', import.meta.url), 'utf8')

/** 行动中心前端脚本，拆为独立 JS 文件便于语法检查与维护。 */
const WORKBENCH_JS = readFileSync(new URL('./client-app.js', import.meta.url), 'utf8')

/** 渲染「行动中心 / 今日概览」独立工作台页面（对齐暖白纸感/暖石炭灰 + 森林墨绿体系）。 */
export function renderWorkbenchHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#1f4e46" />
  <link rel="manifest" href="/workbench-manifest.webmanifest" />
  <link rel="icon" type="image/svg+xml" href="/workbench-icon.svg" />
  <title>行动中心 · WuLi Agent</title>
  <style>
${WORKBENCH_CSS}  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <div>
        <h1>行动中心 · 今日概览</h1>
        <p class="sub">统一检索、失败任务直达重试、系统健康与省 Token 总账 · 随时按 <span class="kbd">Ctrl</span> + <span class="kbd">K</span> 打开全局命令面板</p>
      </div>
      <div class="top-actions">
        <button id="briefingBtn" type="button">今日简报</button>
        <button id="paletteBtn" type="button">打开命令面板 (Ctrl+K)</button>
        <button id="refreshBtn" type="button">刷新</button>
      </div>
    </div>

    <div class="omnibox-wrap">
      <input id="omniboxInput" class="omnibox" type="search" placeholder="全局搜索：知识库文档、视频项目、角色预设、创作作品或长期记忆…" autocomplete="off" />
      <div id="searchResults" class="search-results" hidden></div>
    </div>

    <div class="kpis">
      <div class="kpi" data-nav="custom-kb"><div class="label">知识库文档</div><div class="val" id="kKb">—</div><div class="note" id="kKbSub">集合 —</div></div>
      <div class="kpi" data-nav="custom-studio"><div class="label">统一素材 / 创作</div><div class="val" id="kAssets">—</div><div class="note" id="kStudioSub">排队 0 · 失败 0</div></div>
      <div class="kpi" data-nav="custom-canvas"><div class="label">视频画布项目</div><div class="val" id="kCanvas">—</div><div class="note" id="kCanvasSub">全局角色 —</div></div>
      <div class="kpi" data-nav="custom-rsi-loop"><div class="label">有效记忆 / RSI</div><div class="val" id="kMem">—</div><div class="note" id="kRsiSub">版本 —</div></div>
    </div>

    <div class="meta-grid">
      <div class="card">
        <h2>省 Token 总账</h2>
        <div class="mini-stats">
          <div class="mini-stat"><div class="k">累计压缩字符</div><div class="v" id="tCompressed">0</div></div>
          <div class="mini-stat"><div class="k">估算节省 Token</div><div class="v" id="tSavedTokens">0</div></div>
          <div class="mini-stat"><div class="k">语义缓存命中</div><div class="v" id="tLlmCache">0</div></div>
          <div class="mini-stat"><div class="k">生成缓存命中</div><div class="v" id="tGenCache">0</div></div>
        </div>
      </div>
      <div class="card">
        <h2>系统健康与存储</h2>
        <div class="health-pills" id="healthPills"></div>
        <div class="db-grid" id="dbList"></div>
      </div>
    </div>

    <div class="card ledger-card">
      <h2>
        <span>模型调用账本（近 7 天）</span>
        <span class="sub-count" id="ledgerSummary">总调用 0 · 成功率 —</span>
      </h2>
      <div class="ledger-layout">
        <svg id="ledgerChart" class="ledger-chart" viewBox="0 0 420 116" role="img" aria-label="近 7 天模型调用与失败趋势图"></svg>
        <div id="ledgerModules" class="ledger-modules"></div>
      </div>
    </div>

    <div class="grid">
      <div class="card">
        <h2>待关注事项 <span class="sub-count" id="attentionCount">0</span></h2>
        <div id="attentionBox" class="empty">正在汇总工作台状态…</div>
      </div>
      <div class="card">
        <h2>最近创作任务</h2>
        <div id="tasksBox" class="empty">暂无任务记录</div>
      </div>
    </div>
  </div>
  <div id="briefingModal" class="wb-modal" hidden>
    <div class="wb-modal-card">
      <div class="wb-modal-head">
        <h3 id="briefingTitle">每日简报</h3>
        <button id="briefingCloseBtn" type="button">关闭</button>
      </div>
      <pre id="briefingContent" class="briefing-pre"></pre>
      <div class="wb-modal-foot">
        <button id="briefingSaveKbBtn" class="retry" type="button">存入知识库</button>
      </div>
    </div>
  </div>
  <div id="toast" class="toast" hidden></div>
  <script>
${WORKBENCH_JS}
  </script>
</body>
</html>`
}
