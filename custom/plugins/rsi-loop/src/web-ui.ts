import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const CSS_CONTENT = readFileSync(join(import.meta.dirname, 'web-ui.css'), 'utf8')

/** 渲染「评测与进化」工作台完整 HTML 页面（与宿主浅/暗主题实时同步）。 */
export function renderRsiHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>评测与进化 · WuLi Agent</title>
  <style>${CSS_CONTENT}</style>
</head>
<body>
  <div class="wrap">
    <div class="topbar">
      <div>
        <h1>评测与进化</h1>
        <p>双时序记忆演化 · 五维轨迹自动评测 · 受控 RSI 门禁晋升与一键回滚</p>
      </div>
      <div class="actions">
        <span id="toast" class="toast"></span>
        <span id="llmBadge" class="badge muted">检测模型…</span>
        <select id="domainSelect" aria-label="切换评测领域" style="border:1px solid var(--line-strong);background:var(--surface);color:var(--text);border-radius:8px;padding:7px 10px;font-size:13px;">
          <option value="text2sql">Text2SQL</option>
          <option value="code-repair">代码修复 (pass@1)</option>
        </select>
        <button id="refreshBtn" type="button">刷新</button>
        <button id="demoBtn" type="button">演示闭环</button>
        <button id="realBtn" class="primary" type="button" disabled>运行真实 LLM 进化</button>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi">
        <div class="label">当前生效版本</div>
        <div class="val mono" id="kpiVersion">—</div>
        <div class="sub" id="kpiVersionSub">尚未运行评测</div>
      </div>
      <div class="kpi">
        <div class="label">Hidden Val 成功率</div>
        <div class="val" id="kpiSuccess">—</div>
        <div class="sub" id="kpiToolAcc">工具准确率 —</div>
      </div>
      <div class="kpi">
        <div class="label">死循环率 / 冗余步数</div>
        <div class="val" id="kpiLoop">—</div>
        <div class="sub" id="kpiRedundant">平均冗余 — 步</div>
      </div>
      <div class="kpi">
        <div class="label">有效规则 / 反思教训</div>
        <div class="val" id="kpiMem">0 / 0</div>
        <div class="sub" id="kpiIter">RSI 迭代 0 轮</div>
      </div>
    </div>

    <div class="tabs">
      <button class="tab active" data-tab="overview" type="button">进化与版本</button>
      <button class="tab" data-tab="memory" type="button">双时序记忆</button>
      <button class="tab" data-tab="evals" type="button">评测跑批明细</button>
      <button class="tab" data-tab="audit" type="button">RSI 门禁审计</button>
    </div>

    <section id="tab-overview">
      <div class="card">
        <div class="card-head">
          <h2>成功率进化趋势（Hidden Val）</h2>
        </div>
        <div id="chartBox" class="chart-box empty">暂无版本数据，点击右上角「运行 Text2SQL 演示进化」立即生成。</div>
      </div>
      <div class="card">
        <div class="card-head"><h2>版本注册表（支持一键回滚）</h2></div>
        <div id="versionsBox" class="empty">暂无版本记录</div>
      </div>
    </section>

    <section id="tab-memory" class="hidden">
      <div class="card">
        <div class="card-head"><h2>新增 / 覆盖双时序业务规则</h2></div>
        <div class="form-row">
          <input id="factTopic" placeholder="主题键，如 net_revenue_formula" />
          <input id="factContent" placeholder="规则内容（同主题键会自动将旧规则标为 expired 并保留演化链）" />
          <button id="addFactBtn" class="primary" type="button">写入规则</button>
        </div>
        <div id="memorySvgBox" style="margin:12px 0;overflow-x:auto;"></div>
        <div id="timelinesBox" class="timeline empty">暂无双时序规则</div>
      </div>
      <div class="card">
        <div class="card-head"><h2>情景反思教训（Reflexion）</h2></div>
        <div id="reflectionsBox" class="empty">暂无反思记录</div>
      </div>
    </section>

    <section id="tab-evals" class="hidden">
      <div class="card">
        <div class="card-head"><h2>从真实 Session JSONL 回流轨迹</h2></div>
        <div class="form-row" style="grid-template-columns:1fr auto;">
          <input id="sessionPath" placeholder="输入服务器或本机 Session JSONL 文件路径" />
          <button id="importSessionBtn" type="button">解析并回流</button>
        </div>
        <div class="form-row" style="grid-template-columns:1fr auto;margin-top:8px;">
          <textarea id="sessionText" rows="2" placeholder="或直接粘贴 JSONL 对话/工具调用日志，自动分类错误并沉淀教训…" style="border:1px solid var(--line-strong);background:var(--bg);color:var(--text);border-radius:8px;padding:7px 10px;font-size:12.5px;"></textarea>
          <button id="importTextBtn" type="button">粘贴回流</button>
        </div>
        <div id="importResult" class="sub"></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>五维评测历史（Train / Hidden Val）</h2></div>
        <div id="evalsBox" class="empty">暂无评测记录</div>
      </div>
    </section>

    <div id="diffModal" class="modal-backdrop hidden">
      <div class="card" style="width:min(680px,100%);max-height:85vh;overflow:auto;margin:0;">
        <div class="card-head">
          <h2 id="diffTitle">版本 Prompt / 规则 Diff</h2>
          <button id="closeDiffBtn" class="sm" type="button">关闭</button>
        </div>
        <div id="diffBody" class="timeline"></div>
      </div>
    </div>

    <section id="tab-audit" class="hidden">
      <div class="card">
        <div class="card-head"><h2>门禁晋升与自动回滚审计</h2></div>
        <div id="auditBox" class="empty">暂无 RSI 迭代记录</div>
      </div>
    </section>
  </div>

  <script>
    (function () {
      const qs = new URLSearchParams(location.search);
      const initTheme = qs.get('theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      document.documentElement.dataset.theme = initTheme === 'dark' ? 'dark' : 'light';
      window.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'dsh-rsi-theme') {
          document.documentElement.dataset.theme = e.data.theme === 'dark' ? 'dark' : 'light';
        }
      });

      const pct = (v) => (v * 100).toFixed(1) + '%';
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const fmtTime = (ms) => new Date(ms).toLocaleString('zh-CN', { hour12: false });
      const toast = (msg) => {
        const el = document.getElementById('toast');
        el.textContent = msg;
        if (msg) setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 3000);
      };

      document.querySelectorAll('.tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          const id = btn.dataset.tab;
          ['overview', 'memory', 'evals', 'audit'].forEach((t) => {
            document.getElementById('tab-' + t).classList.toggle('hidden', t !== id);
          });
        });
      });

      function renderChart(versions) {
        const box = document.getElementById('chartBox');
        const list = [...versions].filter((v) => v.metrics).reverse();
        if (list.length === 0) {
          box.className = 'chart-box empty';
          box.textContent = '暂无版本数据，点击右上角「运行 Text2SQL 演示进化」立即生成。';
          return;
        }
        box.className = 'chart-box';
        const w = Math.max(560, list.length * 140);
        const h = 190;
        const padX = 48, padY = 28;
        const innerW = w - padX * 2, innerH = h - padY * 2;
        const xAt = (i) => list.length === 1 ? padX + innerW / 2 : padX + (i / (list.length - 1)) * innerW;
        const yAt = (val) => padY + (1 - val) * innerH;
        const pts = list.map((v, i) => xAt(i) + ',' + yAt(v.metrics.successRate)).join(' ');
        const circles = list.map((v, i) => {
          const cx = xAt(i), cy = yAt(v.metrics.successRate);
          const color = v.status === 'rejected' ? 'var(--danger)' : 'var(--accent)';
          return '<circle cx="' + cx + '" cy="' + cy + '" r="5" fill="' + color + '" />'
            + '<text x="' + cx + '" y="' + (cy - 10) + '" text-anchor="middle" font-size="11" fill="var(--text)">' + pct(v.metrics.successRate) + '</text>'
            + '<text x="' + cx + '" y="' + (h - 6) + '" text-anchor="middle" font-size="11" fill="var(--muted)">' + esc(v.versionId) + '</text>';
        }).join('');
        box.innerHTML = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">'
          + '<line x1="' + padX + '" y1="' + padY + '" x2="' + padX + '" y2="' + (h - padY) + '" stroke="var(--line-strong)" />'
          + '<line x1="' + padX + '" y1="' + (h - padY) + '" x2="' + (w - padX) + '" y2="' + (h - padY) + '" stroke="var(--line-strong)" />'
          + '<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="' + pts + '" />'
          + circles + '</svg>';
      }

      const domainSelect = document.getElementById('domainSelect');
      const currentDomain = () => domainSelect ? domainSelect.value : 'text2sql';

      async function load() {
        const domain = currentDomain();
        const res = await fetch('/rsi-api/overview?domain=' + encodeURIComponent(domain));
        const data = await res.json();
        const llm = data.llmStatus || { ready: false };
        const badge = document.getElementById('llmBadge');
        const realBtn = document.getElementById('realBtn');
        if (llm.ready) {
          badge.className = 'badge ok';
          badge.textContent = '模型: ' + (llm.modelLabel || '已就绪');
          realBtn.disabled = false;
          realBtn.title = '使用当前默认对话模型真实运行 Text2SQL 评测与反思进化';
        } else {
          badge.className = 'badge muted';
          badge.textContent = '未配置默认模型';
          realBtn.disabled = true;
          realBtn.title = '请先在设置中配置默认对话模型与 API 密钥';
        }
        const active = data.activeVersion;
        document.getElementById('kpiVersion').textContent = active ? active.versionId : '—';
        document.getElementById('kpiVersionSub').textContent = active ? active.rulesSummary : '尚未运行评测';
        if (active && active.metrics) {
          document.getElementById('kpiSuccess').textContent = pct(active.metrics.successRate);
          document.getElementById('kpiToolAcc').textContent = '工具准确率 ' + pct(active.metrics.toolAccuracy);
          document.getElementById('kpiLoop').textContent = pct(active.metrics.loopRate);
          document.getElementById('kpiRedundant').textContent = '平均冗余 ' + active.metrics.avgRedundantSteps.toFixed(2) + ' 步';
        }
        document.getElementById('kpiMem').textContent = data.activeFacts.length + ' / ' + data.reflections.length;
        document.getElementById('kpiIter').textContent = 'RSI 迭代 ' + data.iterations.length + ' 轮';

        renderChart(data.versions);

        const vb = document.getElementById('versionsBox');
        if (!data.versions.length) {
          vb.className = 'empty'; vb.textContent = '暂无版本记录';
        } else {
          vb.className = '';
          const rows = data.versions.map((v) => {
            const isActive = active && active.versionId === v.versionId;
            const cls = v.status === 'promoted' ? 'ok' : v.status === 'rejected' ? 'danger' : v.status === 'rolled_back' ? 'warn' : 'muted';
            const m = v.metrics;
            return '<tr>'
              + '<td class="mono">' + esc(v.versionId) + (isActive ? ' <span class="badge ok">生效中</span>' : '') + '</td>'
              + '<td><span class="badge ' + cls + '">' + esc(v.status) + '</span></td>'
              + '<td>' + (m ? pct(m.successRate) + ' (' + m.passedTasks + '/' + m.totalTasks + ')' : '—') + '</td>'
              + '<td>' + (m ? pct(m.loopRate) : '—') + '</td>'
              + '<td>' + esc(v.note || v.rulesSummary) + '</td>'
              + '<td>' + (isActive ? '' : '<button class="sm" data-diff="' + esc(v.versionId) + '">对比当前</button> <button class="sm" data-rollback="' + esc(v.versionId) + '">回滚到此版本</button>') + '</td>'
              + '</tr>';
          }).join('');
          vb.innerHTML = '<table><thead><tr><th>版本</th><th>状态</th><th>Hidden Val 成功率</th><th>死循环率</th><th>说明 / 门禁结论</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
          vb.querySelectorAll('[data-diff]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (!active) return;
              const targetId = btn.dataset.diff;
              const r = await fetch('/rsi-api/versions/diff?base=' + encodeURIComponent(active.versionId) + '&target=' + encodeURIComponent(targetId));
              if (!r.ok) return toast('读取 Diff 失败');
              const d = await r.json();
              document.getElementById('diffTitle').textContent = '对比：' + d.base.versionId + ' ↔ ' + d.target.versionId;
              document.getElementById('diffBody').innerHTML =
                '<div class="tl-item"><div class="tl-meta"><strong>指标变化</strong></div><div>Δ成功率：' + ((d.deltaSuccessRate >= 0 ? '+' : '') + pct(d.deltaSuccessRate)) + ' · Δ死循环率：' + pct(d.deltaLoopRate) + ' · Δ平均Token：' + d.deltaTokens.toFixed(0) + '</div></div>'
                + '<div class="tl-item"><div class="tl-meta"><strong>' + esc(d.base.versionId) + ' promptPatch</strong></div><div>' + esc(d.base.promptPatch || '（空）') + '</div></div>'
                + '<div class="tl-item"><div class="tl-meta"><strong>' + esc(d.target.versionId) + ' promptPatch</strong></div><div>' + esc(d.target.promptPatch || '（空）') + '</div></div>'
                + '<div class="tl-item"><div class="tl-meta"><strong>工具提示对比</strong></div><div>旧：' + esc(d.base.toolHintPatch || '（空）') + '<br/>新：' + esc(d.target.toolHintPatch || '（空）') + '</div></div>';
              document.getElementById('diffModal').classList.remove('hidden');
            });
          });
          vb.querySelectorAll('[data-rollback]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const versionId = btn.dataset.rollback;
              const r = await fetch('/rsi-api/versions/rollback', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ domain: currentDomain(), versionId }),
              });
              if (r.ok) { toast('已回滚至 ' + versionId); await load(); }
            });
          });
        }

        const tb = document.getElementById('timelinesBox');
        const svgBox = document.getElementById('memorySvgBox');
        const tEntries = Object.entries(data.timelines || {});
        if (!tEntries.length) {
          tb.className = 'timeline empty'; tb.textContent = '暂无双时序规则';
          if (svgBox) svgBox.innerHTML = '';
        } else {
          if (svgBox) {
            const rowH = 38;
            const svgH = Math.max(54, tEntries.length * rowH + 16);
            const parts = [];
            tEntries.slice(0, 8).forEach(([key, list], ri) => {
              const y = 24 + ri * rowH;
              const asc = list.slice().reverse();
              parts.push('<text x="6" y="' + (y + 4) + '" font-size="11" fill="var(--muted)">' + esc(String(key).slice(0, 14)) + '</text>');
              asc.forEach((f, ci) => {
                const x = 128 + ci * 74;
                const active = !f.expiredAt && !f.invalidAt;
                const color = f.invalidAt ? 'var(--danger)' : f.expiredAt ? 'var(--warn)' : 'var(--accent)';
                if (ci > 0) parts.push('<line x1="' + (x - 62) + '" y1="' + y + '" x2="' + (x - 12) + '" y2="' + y + '" stroke="var(--line-strong)" stroke-width="2" />');
                parts.push('<circle cx="' + x + '" cy="' + y + '" r="8" fill="' + color + '" opacity="' + (active ? '1' : '0.65') + '" />');
                parts.push('<text x="' + x + '" y="' + (y + 20) + '" text-anchor="middle" font-size="9" fill="var(--muted)">' + (active ? '生效' : f.invalidAt ? '失效' : '旧版') + '</text>');
              });
            });
            svgBox.innerHTML = '<svg viewBox="0 0 640 ' + svgH + '" style="width:100%;max-height:240px;background:var(--bg);border:1px solid var(--line);border-radius:10px;">' + parts.join('') + '</svg>';
          }
          tb.className = 'timeline';
          tb.innerHTML = tEntries.map(([key, list]) => list.map((f) => {
            const expired = Boolean(f.expiredAt || f.invalidAt);
            const tag = f.invalidAt ? '<span class="badge danger">已失效</span>' : f.expiredAt ? '<span class="badge warn">已被覆盖</span>' : '<span class="badge ok">生效中</span>';
            return '<div class="tl-item ' + (expired ? 'expired' : '') + '">'
              + '<div class="tl-meta"><span class="mono">' + esc(key) + '</span>' + tag
              + '<span>来源: ' + esc(f.source) + '</span><span>写入: ' + fmtTime(f.createdAt) + '</span>'
              + (expired ? '' : '<button class="sm" style="margin-left:auto" data-inv="' + esc(f.id) + '">标为失效</button>')
              + '</div><div>' + esc(f.content) + '</div></div>';
          }).join('')).join('');
          tb.querySelectorAll('[data-inv]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const r = await fetch('/rsi-api/memory/invalidate', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: btn.dataset.inv }),
              });
              if (r.ok) { toast('已标记失效（保留历史审计链）'); await load(); }
            });
          });
        }

        const rb = document.getElementById('reflectionsBox');
        if (!data.reflections.length) {
          rb.className = 'empty'; rb.textContent = '暂无反思记录';
        } else {
          rb.className = '';
          rb.innerHTML = '<table><thead><tr><th>错误指纹</th><th>归因</th><th>纠正规则</th><th>命中/有效</th></tr></thead><tbody>'
            + data.reflections.map((r) => '<tr><td class="mono">' + esc(r.failureSignature) + '</td><td>' + esc(r.rootCause) + '</td><td>' + esc(r.lessonRule) + '</td><td>' + r.helpedCount + '/' + r.hitCount + '</td></tr>').join('')
            + '</tbody></table>';
        }

        const eb = document.getElementById('evalsBox');
        if (!data.evalRuns.length) {
          eb.className = 'empty'; eb.textContent = '暂无评测记录';
        } else {
          eb.className = '';
          eb.innerHTML = '<table><thead><tr><th>版本</th><th>切分</th><th>成功率</th><th>工具准确率</th><th>死循环率</th><th>冗余步数</th><th>平均 Token</th><th>时间</th></tr></thead><tbody>'
            + data.evalRuns.map((r) => '<tr><td class="mono">' + esc(r.versionId) + '</td><td><span class="badge muted">' + esc(r.split) + '</span></td><td>' + pct(r.summary.successRate) + '</td><td>' + pct(r.summary.toolAccuracy) + '</td><td>' + pct(r.summary.loopRate) + '</td><td>' + r.summary.avgRedundantSteps.toFixed(2) + '</td><td>' + r.summary.avgTokensPerTask.toFixed(0) + '</td><td>' + fmtTime(r.createdAt) + '</td></tr>').join('')
            + '</tbody></table>';
        }

        const ab = document.getElementById('auditBox');
        if (!data.iterations.length) {
          ab.className = 'empty'; ab.textContent = '暂无 RSI 迭代记录';
        } else {
          ab.className = 'timeline';
          ab.innerHTML = data.iterations.map((it) => {
            const cands = it.candidates.map((c) => {
              const cls = c.gate.passed ? 'ok' : 'danger';
              return '<div><span class="badge ' + cls + '">' + (c.gate.passed ? '通过' : '拒绝') + '</span> <span class="mono">' + esc(c.versionId) + '</span> · ' + esc(c.label) + ' — ' + esc(c.gate.reasons.join('；')) + '</div>';
            }).join('');
            return '<div class="tl-item"><div class="tl-meta"><span class="mono">' + esc(it.iterationId) + '</span>'
              + '<span class="badge ' + (it.outcome === 'promoted' ? 'ok' : 'danger') + '">' + esc(it.outcome) + '</span>'
              + '<span>基线: ' + esc(it.baseVersionId) + ' → 选中: ' + esc(it.selectedVersionId || '无（保持基线）') + '</span>'
              + '<span>' + fmtTime(it.createdAt) + '</span></div>'
              + '<div style="margin-bottom:6px;color:var(--muted);font-size:12px;">Train 归因梯度：' + it.gradients.length + ' 条</div>'
              + cands + '</div>';
          }).join('');
        }
      }

      domainSelect.addEventListener('change', () => load());
      document.getElementById('refreshBtn').addEventListener('click', () => load());
      document.getElementById('demoBtn').addEventListener('click', async () => {
        const btn = document.getElementById('demoBtn');
        btn.disabled = true; btn.textContent = '运行演示中…';
        try {
          const r = await fetch('/rsi-api/demo/run', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domain: currentDomain() }),
          });
          const out = await r.json();
          toast('演示完成：已晋升 ' + (out.promotedVersionId || '无'));
          await load();
        } finally {
          btn.disabled = false; btn.textContent = '演示闭环';
        }
      });
      const diffModal = document.getElementById('diffModal');
      document.getElementById('closeDiffBtn').addEventListener('click', () => {
        diffModal.classList.add('hidden');
      });
      diffModal.addEventListener('click', (e) => {
        if (e.target === diffModal) diffModal.classList.add('hidden');
      });
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !diffModal.classList.contains('hidden')) {
          diffModal.classList.add('hidden');
        }
      });
      document.getElementById('importSessionBtn').addEventListener('click', async () => {
        const filePath = document.getElementById('sessionPath').value.trim();
        const box = document.getElementById('importResult');
        if (!filePath) return toast('请填写 JSONL 文件路径');
        const r = await fetch('/rsi-api/sessions/import', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath, domain: currentDomain() }),
        });
        const out = await r.json();
        if (!r.ok) { box.textContent = out.error || '导入失败'; return; }
        box.textContent = '解析完成：步数 ' + out.imported.transcript.steps + '，工具调用 ' + out.imported.transcript.toolCalls.length + ' 次' + (out.reflectionId ? '，已自动沉淀教训 ' + out.reflectionId : '。');
        toast('轨迹已回流');
        await load();
      });
      document.getElementById('importTextBtn').addEventListener('click', async () => {
        const text = document.getElementById('sessionText').value.trim();
        const box = document.getElementById('importResult');
        if (!text) return toast('请先粘贴 JSONL 内容');
        const r = await fetch('/rsi-api/sessions/import-text', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, domain: currentDomain() }),
        });
        const out = await r.json();
        if (!r.ok) { box.textContent = out.error || '回流失败'; return; }
        const tax = Object.entries(out.errorTaxonomy || {}).map(([k, v]) => k + ':' + v).join(' / ');
        box.textContent = '回流完成：步数 ' + out.steps + '，工具调用 ' + out.toolCalls + '，失败 ' + out.failedCount + (tax ? '（' + tax + '）' : '') + (out.reflectionId ? '，已沉淀教训 ' + out.reflectionId : '');
        toast('已解析并回流轨迹');
        await load();
      });
      document.getElementById('realBtn').addEventListener('click', async () => {
        const btn = document.getElementById('realBtn');
        btn.disabled = true; btn.textContent = '真实模型进化中…';
        try {
          const r = await fetch('/rsi-api/real/run', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domain: currentDomain(), maxCandidates: 2 }),
          });
          const out = await r.json();
          if (!r.ok) return toast(out.error || '真实进化执行失败');
          toast(out.message || '真实进化完成');
          await load();
        } catch (err) {
          toast('请求失败：' + (err && err.message ? err.message : '网络异常'));
        } finally {
          btn.textContent = '运行真实 LLM 进化';
          await load();
        }
      });
      document.getElementById('addFactBtn').addEventListener('click', async () => {
        const topicKey = document.getElementById('factTopic').value.trim();
        const content = document.getElementById('factContent').value.trim();
        if (!topicKey || !content) return toast('请填写主题键和规则内容');
        const r = await fetch('/rsi-api/memory/fact', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ domain: currentDomain(), topicKey, content }),
        });
        if (r.ok) {
          document.getElementById('factContent').value = '';
          toast('规则已写入（同主题旧规则已自动归档）');
          await load();
        }
      });

      load();
    })();
  </script>
</body>
</html>`
}
