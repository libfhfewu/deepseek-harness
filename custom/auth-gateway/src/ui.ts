/**
 * 渲染独立账号密码登录页（零外部依赖，绝不出现任何第三方账号登录字样）。
 */
export function renderLoginHtml(options: { needsBootstrap: boolean; allowRegister: boolean }): string {
  const modeInit = options.needsBootstrap ? 'bootstrap' : 'login'
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#1f4e46" />
  <title>登录 · WuLi 工作台</title>
  <style>
    :root {
      --bg: #f5f4f0; --panel: #ffffff; --text: #1c1c1a; --muted: #5c5b56;
      --line: rgba(28,28,26,.12); --accent: #1f4e46; --accent-soft: rgba(31,78,70,.12);
      --danger: #b93c31; --danger-soft: rgba(185,60,49,.12);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #141413; --panel: #1c1c1a; --text: #f0eee8; --muted: #a19e96;
        --line: rgba(240,238,232,.12); --accent: #7eb5a6; --accent-soft: rgba(126,181,166,.16);
        --danger: #e58378; --danger-soft: rgba(229,131,120,.16);
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px;
      background: var(--bg); color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
    }
    .card {
      width: min(400px, 100%); background: var(--panel); border: 1px solid var(--line);
      border-radius: 16px; padding: 28px 26px; box-shadow: 0 24px 60px rgba(0,0,0,.22);
    }
    .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; }
    .mark {
      width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center;
      background: var(--accent); color: #fff; font-weight: 700; font-size: 16px;
    }
    h1 { margin: 0; font-size: 20px; font-weight: 650; }
    .sub { margin: 4px 0 0; font-size: 13px; color: var(--muted); }
    label { display: block; font-size: 12.5px; color: var(--muted); margin: 14px 0 6px; }
    input {
      width: 100%; border: 1px solid var(--line); background: var(--bg); color: var(--text);
      border-radius: 10px; padding: 10px 12px; font-size: 14px; outline: none;
    }
    input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
    button.primary {
      width: 100%; margin-top: 20px; border: none; border-radius: 10px; padding: 11px;
      background: var(--accent); color: #141413; font-weight: 650; font-size: 14px; cursor: pointer;
    }
    button.primary:disabled { opacity: .6; cursor: not-allowed; }
    .switch-row { margin-top: 14px; text-align: center; font-size: 12.5px; color: var(--muted); }
    .switch-row button { border: none; background: transparent; color: var(--accent); cursor: pointer; font-size: 12.5px; padding: 0; }
    .err {
      margin-top: 12px; padding: 9px 11px; border-radius: 8px;
      background: var(--danger-soft); color: var(--danger); font-size: 12.5px;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <div class="mark">W</div>
      <div>
        <h1 id="title">WuLi 工作台</h1>
        <p class="sub" id="subtitle">使用你的工作台账号密码登录</p>
      </div>
    </div>
    <form id="authForm">
      <label for="username">用户名</label>
      <input id="username" name="username" autocomplete="username" placeholder="3–32 位字母/数字/_.-" required />
      <div id="displayWrap" hidden>
        <label for="displayName">显示名称</label>
        <input id="displayName" name="displayName" placeholder="例如：张三" />
      </div>
      <label for="password">密码</label>
      <input id="password" name="password" type="password" autocomplete="current-password" placeholder="至少 6 位" required />
      <button id="submitBtn" class="primary" type="submit">登录</button>
      <div id="errBox" class="err" hidden></div>
    </form>
    <div class="switch-row" id="switchRow" ${options.allowRegister && !options.needsBootstrap ? '' : 'hidden'}>
      <span id="switchHint">还没有账号？</span>
      <button id="switchBtn" type="button">注册新账号</button>
    </div>
  </div>
  <script>
    (function () {
      var mode = ${JSON.stringify(modeInit)};
      var form = document.getElementById('authForm');
      var title = document.getElementById('title');
      var sub = document.getElementById('subtitle');
      var displayWrap = document.getElementById('displayWrap');
      var submitBtn = document.getElementById('submitBtn');
      var errBox = document.getElementById('errBox');
      var switchBtn = document.getElementById('switchBtn');
      var switchHint = document.getElementById('switchHint');

      function applyMode() {
        errBox.hidden = true;
        if (mode === 'bootstrap') {
          title.textContent = '初始化管理员账号';
          sub.textContent = '首次启动请创建工作台管理员账号密码';
          displayWrap.hidden = false;
          submitBtn.textContent = '创建管理员并进入';
        } else if (mode === 'register') {
          title.textContent = '注册工作台账号';
          sub.textContent = '创建独立的用户名与密码';
          displayWrap.hidden = false;
          submitBtn.textContent = '注册并登录';
          switchHint.textContent = '已有账号？';
          switchBtn.textContent = '返回登录';
        } else {
          title.textContent = 'WuLi 工作台';
          sub.textContent = '使用你的工作台账号密码登录';
          displayWrap.hidden = true;
          submitBtn.textContent = '登录';
          switchHint.textContent = '还没有账号？';
          switchBtn.textContent = '注册新账号';
        }
      }

      if (switchBtn) {
        switchBtn.addEventListener('click', function () {
          mode = mode === 'register' ? 'login' : 'register';
          applyMode();
        });
      }

      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        errBox.hidden = true;
        submitBtn.disabled = true;
        try {
          var endpoint = mode === 'login' ? '/auth/login' : '/auth/register';
          var res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: document.getElementById('username').value.trim(),
              password: document.getElementById('password').value,
              displayName: document.getElementById('displayName').value.trim(),
            }),
          });
          var data = {};
          try { data = await res.json(); } catch (_err) {}
          if (!res.ok) throw new Error(data.error || ('请求失败（' + res.status + '）'));
          var next = new URLSearchParams(location.search).get('next') || '/';
          if (!next.startsWith('/') || next.startsWith('//')) next = '/';
          location.href = next;
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        } finally {
          submitBtn.disabled = false;
        }
      });

      applyMode();
    })();
  </script>
</body>
</html>`
}

/** 渲染管理员账号与隔离路由管理页（纯 DOM 构建，零 innerHTML 拼接）。 */
export function renderAdminHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>账号与隔离管理 · WuLi 工作台</title>
  <style>
    :root { --bg:#141413; --panel:#1c1c1a; --text:#f0eee8; --muted:#a19e96; --line:rgba(240,238,232,.12); --accent:#7eb5a6; --danger:#e58378; }
    * { box-sizing: border-box; }
    body { margin:0; background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif; padding:24px; }
    .wrap { max-width:960px; margin:0 auto; }
    .top { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:18px; flex-wrap:wrap; }
    h1 { margin:0; font-size:22px; }
    .card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:16px; margin-bottom:14px; }
    .form-grid { display:grid; grid-template-columns:1fr 1fr 1fr 1.6fr auto; gap:8px; }
    @media (max-width:780px) { .form-grid { grid-template-columns:1fr; } }
    input, button { border-radius:8px; border:1px solid var(--line); background:var(--bg); color:var(--text); padding:8px 10px; font-size:13px; }
    button { cursor:pointer; }
    button.primary { background:var(--accent); color:#141413; border:none; font-weight:600; }
    button.danger { color:var(--danger); border-color:var(--danger); }
    .row { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 0; border-bottom:1px solid var(--line); flex-wrap:wrap; }
    .row:last-child { border-bottom:none; }
    .meta { font-size:12px; color:var(--muted); margin-top:2px; }
    .acts { display:flex; gap:6px; }
    .msg { font-size:12.5px; color:var(--accent); margin-top:8px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <div>
        <h1>账号与用户隔离管理</h1>
        <div class="meta">为不同用户绑定独立工作区上游地址（如 http://dsh-alice:3080）即可实现 100% 物理级会话、文件与模型隔离。</div>
      </div>
      <div class="acts">
        <a href="/" style="color:var(--accent);text-decoration:none;font-size:13px;padding:8px;">返回工作台</a>
        <button id="logoutBtn" type="button">退出登录</button>
      </div>
    </div>
    <div class="card">
      <form id="createForm" class="form-grid">
        <input id="newUser" placeholder="用户名（必填）" required />
        <input id="newName" placeholder="显示名称" />
        <input id="newPass" type="password" placeholder="初始密码（至少6位）" required />
        <input id="newUpstream" placeholder="独立上游地址（留空用默认）" />
        <button class="primary" type="submit">创建用户</button>
      </form>
      <div id="msgBox" class="msg"></div>
    </div>
    <div class="card" id="userList"></div>
  </div>
  <script>
    (function () {
      var listBox = document.getElementById('userList');
      var msgBox = document.getElementById('msgBox');
      function el(tag, cls, txt) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (txt !== undefined) n.textContent = String(txt);
        return n;
      }
      async function load() {
        var res = await fetch('/auth/admin/users');
        if (!res.ok) { msgBox.textContent = '加载失败：HTTP ' + res.status; return; }
        var data = await res.json();
        listBox.textContent = '';
        (data.items || []).forEach(function (u) {
          var row = el('div', 'row');
          var info = el('div');
          info.appendChild(el('strong', '', u.displayName + ' (@' + u.username + ') · ' + u.role + (u.disabled ? ' · 已禁用' : '')));
          info.appendChild(el('div', 'meta', 'ID: ' + u.userId + ' · 上游: ' + (u.upstreamUrl || '默认工作区')));
          var acts = el('div', 'acts');
          var upBtn = el('button', '', '改上游地址');
          upBtn.type = 'button';
          upBtn.addEventListener('click', async function () {
            var val = window.prompt('输入该用户独占的工作区地址（留空恢复默认）：', u.upstreamUrl || '');
            if (val === null) return;
            var r = await fetch('/auth/admin/users/' + encodeURIComponent(u.userId), {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ upstreamUrl: val }),
            });
            var out = await r.json();
            msgBox.textContent = r.ok ? '已更新上游地址' : (out.error || '更新失败');
            load();
          });
          var resetBtn = el('button', '', '重置密码');
          resetBtn.type = 'button';
          resetBtn.addEventListener('click', async function () {
            var pw = window.prompt('输入 @' + u.username + ' 的新密码（至少 6 位，重置后全端需重新登录）：', '');
            if (pw === null) return;
            if (pw.length < 6) { msgBox.textContent = '密码长度至少为 6 位'; return; }
            var r = await fetch('/auth/admin/users/' + encodeURIComponent(u.userId), {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ password: pw }),
            });
            var out = await r.json();
            msgBox.textContent = r.ok ? '已重置密码并吊销该用户在网页/桌面/小程序的全部会话' : (out.error || '重置失败');
          });
          var toggleBtn = el('button', u.disabled ? 'primary' : 'danger', u.disabled ? '启用' : '禁用');
          toggleBtn.type = 'button';
          toggleBtn.addEventListener('click', async function () {
            var r = await fetch('/auth/admin/users/' + encodeURIComponent(u.userId), {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ disabled: !u.disabled }),
            });
            var out = await r.json();
            msgBox.textContent = r.ok ? (u.disabled ? '已启用账号' : '已禁用并吊销其会话') : (out.error || '操作失败');
            load();
          });
          acts.appendChild(upBtn);
          acts.appendChild(resetBtn);
          acts.appendChild(toggleBtn);
          row.appendChild(info);
          row.appendChild(acts);
          listBox.appendChild(row);
        });
      }
      document.getElementById('createForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var r = await fetch('/auth/admin/users', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: document.getElementById('newUser').value.trim(),
            displayName: document.getElementById('newName').value.trim(),
            password: document.getElementById('newPass').value,
            upstreamUrl: document.getElementById('newUpstream').value.trim(),
          }),
        });
        var out = await r.json();
        if (!r.ok) { msgBox.textContent = out.error || '创建失败'; return; }
        msgBox.textContent = '已创建账号 @' + out.user.username;
        document.getElementById('createForm').reset();
        load();
      });
      document.getElementById('logoutBtn').addEventListener('click', async function () {
        await fetch('/auth/logout', { method: 'POST' });
        location.href = '/auth/login';
      });
      load();
    })();
  </script>
</body>
</html>`
}
