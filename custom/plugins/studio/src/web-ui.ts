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
    :root, [data-theme="dark"] {
      --bg: #0a0b0e;
      --bg-glow: rgba(79, 214, 184, 0.10);
      --bg-glow-2: rgba(240, 178, 122, 0.07);
      --panel: #14161c;
      --panel-2: #1b1e26;
      --panel-3: #232833;
      --border: #272c36;
      --border-strong: #3a4150;
      --text: #e9edf5;
      --muted: #8992a6;
      --primary: #4fd6b8;
      --primary-hover: #6ae6cb;
      --primary-soft: rgba(79, 214, 184, 0.14);
      --primary-ink: #06231d;
      --accent: #f0b27a;
      --accent-soft: rgba(240, 178, 122, 0.14);
      --danger: #ff7b74;
      --danger-soft: rgba(255, 123, 116, 0.12);
      --danger-border: #5f2b28;
      --ok-text: #7ee7a4;
      --ok-bg: rgba(126, 231, 164, 0.12);
      --ok-border: #2f5c40;
      --warn-text: #f2cd6b;
      --warn-bg: rgba(242, 205, 107, 0.12);
      --warn-border: #5b4a1f;
      --shadow: 0 10px 30px rgba(0, 0, 0, 0.42);
      --shadow-lg: 0 24px 60px rgba(0, 0, 0, 0.62);
      --grid-line: rgba(255, 255, 255, 0.035);
      --radius: 14px;
      --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Source Han Serif SC", "Songti SC", "Noto Serif SC", serif;
      --sans: "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, -apple-system, "Segoe UI", sans-serif;
      --mono: "SFMono-Regular", "JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace;
      color-scheme: dark;
    }
    [data-theme="light"] {
      --bg: #f2f3f6;
      --bg-glow: rgba(11, 141, 120, 0.09);
      --bg-glow-2: rgba(201, 118, 42, 0.07);
      --panel: #ffffff;
      --panel-2: #f5f7fa;
      --panel-3: #eaedf3;
      --border: #e2e6ee;
      --border-strong: #c5ccda;
      --text: #141821;
      --muted: #6b7488;
      --primary: #0b8d78;
      --primary-hover: #076d5c;
      --primary-soft: rgba(11, 141, 120, 0.12);
      --primary-ink: #ffffff;
      --accent: #c9762a;
      --accent-soft: rgba(201, 118, 42, 0.12);
      --danger: #d93f36;
      --danger-soft: #fef2f2;
      --danger-border: #fecaca;
      --ok-text: #15803d;
      --ok-bg: #f0fdf4;
      --ok-border: #bbf7d0;
      --warn-text: #a16207;
      --warn-bg: #fefce8;
      --warn-border: #fef08a;
      --shadow: 0 8px 24px rgba(16, 24, 40, 0.08);
      --shadow-lg: 0 20px 48px rgba(16, 24, 40, 0.16);
      --grid-line: rgba(16, 24, 40, 0.035);
      --radius: 14px;
      --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Source Han Serif SC", "Songti SC", "Noto Serif SC", serif;
      --sans: "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, -apple-system, "Segoe UI", sans-serif;
      --mono: "SFMono-Regular", "JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace;
      color-scheme: light;
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { min-height: 100%; }
    body {
      margin: 0;
      font-family: var(--sans);
      font-size: 14px;
      line-height: 1.5;
      color: var(--text);
      background:
        radial-gradient(880px 420px at 8% -12%, var(--bg-glow), transparent 68%),
        radial-gradient(760px 420px at 96% -6%, var(--bg-glow-2), transparent 66%),
        var(--bg);
      background-attachment: fixed;
    }
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 0;
      background-image:
        linear-gradient(to right, var(--grid-line) 1px, transparent 1px),
        linear-gradient(to bottom, var(--grid-line) 1px, transparent 1px);
      background-size: 68px 68px;
      -webkit-mask-image: radial-gradient(76% 48% at 50% 0%, #000 8%, transparent 78%);
      mask-image: radial-gradient(76% 48% at 50% 0%, #000 8%, transparent 78%);
    }
    ::selection { background: var(--primary-soft); color: var(--text); }
    button, select, input, textarea { font: inherit; color: inherit; }
    button {
      border: 1px solid var(--border);
      background: var(--panel-2);
      border-radius: 10px;
      padding: 7px 12px;
      cursor: pointer;
      transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.16s ease;
    }
    button:hover:not(:disabled) { border-color: var(--border-strong); background: var(--panel-3); }
    button:active:not(:disabled) { transform: translateY(1px); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.primary {
      border-color: transparent;
      color: var(--primary-ink);
      font-weight: 650;
      background: linear-gradient(135deg, var(--primary), var(--primary-hover));
      box-shadow: 0 14px 30px -18px var(--primary);
    }
    button.primary:hover:not(:disabled) { filter: brightness(1.06); border-color: transparent; }
    button.ghost { background: transparent; border-color: transparent; color: var(--muted); }
    button.ghost:hover:not(:disabled) { background: var(--panel-2); color: var(--text); border-color: transparent; }
    button.danger { color: var(--danger); border-color: var(--danger-border); background: var(--danger-soft); }
    input, select, textarea {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 9px 11px;
      width: 100%;
      font-size: 13px;
      outline: none;
      transition: border-color 0.16s ease, background 0.16s ease;
    }
    input:focus, select:focus, textarea:focus { border-color: var(--primary); background: var(--panel); }
    select { appearance: none; background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%); background-position: calc(100% - 16px) 51%, calc(100% - 11px) 51%; background-size: 5px 5px, 5px 5px; background-repeat: no-repeat; padding-right: 30px; }
    textarea { resize: vertical; line-height: 1.6; }
    .shell { position: relative; z-index: 1; max-width: 1340px; margin: 0 auto; padding: 26px 24px 64px; }
    /* ---------- 页头 ---------- */
    .masthead {
      display: flex;
      align-items: flex-end;
      gap: 20px;
      flex-wrap: wrap;
      padding-bottom: 18px;
      border-bottom: 1px solid var(--border);
      animation: rise 0.45s ease-out both;
    }
    .brand { display: flex; align-items: center; gap: 13px; }
    .mark {
      width: 40px;
      height: 40px;
      border-radius: 13px;
      display: grid;
      place-items: center;
      font-family: var(--serif);
      font-size: 19px;
      color: var(--primary-ink);
      background: linear-gradient(150deg, var(--primary), var(--primary-hover) 58%, var(--accent));
      box-shadow: 0 12px 26px -16px var(--primary);
      flex: none;
    }
    .brand h1 { font-family: var(--serif); font-size: 26px; line-height: 1.15; margin: 0; font-weight: 600; letter-spacing: 0.015em; }
    .brand p { margin: 3px 0 0; font-size: 12px; color: var(--muted); letter-spacing: 0.02em; }
    .masthead-side { margin-left: auto; display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
    .stats { display: flex; align-items: center; gap: 18px; }
    .stat b { display: block; font-family: var(--mono); font-size: 17px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.2; }
    .stat span { display: block; font-size: 10px; letter-spacing: 0.2em; text-transform: uppercase; color: var(--muted); margin-top: 2px; }
    .switch { display: inline-flex; padding: 3px; gap: 2px; border-radius: 999px; border: 1px solid var(--border); background: var(--panel); }
    .switch button { border: 0; background: transparent; border-radius: 999px; padding: 7px 15px; font-size: 13px; color: var(--muted); }
    .switch button:hover:not(.active) { color: var(--text); background: var(--panel-2); }
    .switch button.active { color: var(--primary-ink); background: var(--primary); font-weight: 600; box-shadow: 0 8px 18px -12px var(--primary); }
    /* ---------- 主区 ---------- */
    .console { display: grid; grid-template-columns: minmax(0, 384px) minmax(0, 1fr); gap: 22px; align-items: start; margin-top: 22px; }
    .console-panel {
      border: 1px solid var(--border);
      border-radius: 20px;
      background: linear-gradient(180deg, var(--panel-2), var(--panel) 42%);
      box-shadow: var(--shadow);
      overflow: hidden;
      animation: rise 0.5s ease-out 0.06s both;
    }
    .panel-head { display: flex; align-items: center; gap: 8px; padding: 13px 17px; border-bottom: 1px solid var(--border); }
    .panel-head strong { font-size: 13px; font-weight: 600; letter-spacing: 0.02em; }
    .mode-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-left: auto;
      padding: 3px 10px;
      border-radius: 999px;
      font-family: var(--mono);
      font-size: 10px;
      letter-spacing: 0.14em;
      color: var(--muted);
      border: 1px solid var(--border);
      background: var(--panel);
    }
    .mode-pill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--primary); box-shadow: 0 0 0 3px var(--primary-soft); }
    [data-mode="video"] .mode-pill::before { background: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
    .panel-body { display: flex; flex-direction: column; gap: 15px; padding: 16px 17px 18px; }
    .field { display: flex; flex-direction: column; gap: 7px; }
    .field-label { display: flex; align-items: baseline; gap: 8px; }
    .field-label .idx { font-family: var(--mono); font-size: 10px; color: var(--border-strong); letter-spacing: 0.06em; }
    .field-label .name { font-size: 12px; letter-spacing: 0.06em; color: var(--muted); }
    .field-label .tail { margin-left: auto; font-family: var(--mono); font-size: 10px; color: var(--muted); }
    .tags { display: flex; flex-wrap: wrap; gap: 5px; }
    .tag {
      font-size: 11px;
      line-height: 16px;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--panel);
      color: var(--muted);
    }
    .tag.accent { color: var(--primary); border-color: var(--primary); background: var(--primary-soft); }
    .callout {
      font-size: 12px;
      line-height: 1.6;
      color: var(--warn-text);
      background: var(--warn-bg);
      border: 1px solid var(--warn-border);
      border-radius: 10px;
      padding: 8px 10px;
    }
    .prompt-box {
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--panel-2);
      padding: 4px 4px 4px 10px;
      transition: border-color 0.16s ease, background 0.16s ease;
    }
    .prompt-box:focus-within { border-color: var(--primary); background: var(--panel); }
    .prompt-box textarea { border: 0; background: transparent; padding: 6px 0 0; min-height: 104px; }
    .prompt-box textarea:focus { border: 0; background: transparent; outline: none; }
    .prompt-tools { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 0; }
    .prompt-tools button {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 999px;
      background: transparent;
      border-color: var(--border);
      color: var(--muted);
    }
    .prompt-tools button:hover:not(:disabled) { color: var(--primary); border-color: var(--primary); background: var(--primary-soft); }
    .prompt-tools svg { width: 13px; height: 13px; }
    .prompt-tools .status { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--panel-2);
      font-size: 12px;
      color: var(--muted);
    }
    .chip:hover:not(:disabled) { border-color: var(--border-strong); color: var(--text); }
    .chip.active { border-color: var(--primary); background: var(--primary-soft); color: var(--text); font-weight: 600; }
    .ratio-chip i {
      display: block;
      height: 11px;
      width: auto;
      border: 1.5px solid currentColor;
      border-radius: 2px;
      opacity: 0.65;
      aspect-ratio: 1 / 1;
    }
    .ratio-chip.active i { opacity: 1; color: var(--primary); }
    .ref-row { display: flex; align-items: center; gap: 10px; }
    .ref-box {
      width: 68px;
      height: 68px;
      border-radius: 12px;
      border: 1px dashed var(--border-strong);
      background: var(--panel-2);
      display: grid;
      place-items: center;
      color: var(--muted);
      font-size: 11px;
      overflow: hidden;
      flex: none;
    }
    .ref-box.filled { border-style: solid; border-color: var(--border); }
    .ref-box img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ref-copy { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .ref-copy .row { display: flex; gap: 6px; flex-wrap: wrap; }
    .ref-copy button { font-size: 12px; padding: 4px 10px; }
    .submit { display: flex; flex-direction: column; gap: 8px; margin-top: 2px; }
    .submit .summary { font-family: var(--mono); font-size: 10.5px; letter-spacing: 0.04em; color: var(--muted); text-align: center; min-height: 14px; }
    .submit button.primary { width: 100%; padding: 11px 16px; border-radius: 12px; font-size: 14px; letter-spacing: 0.04em; }
    .error { color: var(--danger); font-size: 12px; line-height: 1.5; min-height: 0; }
    .hint { font-size: 11.5px; line-height: 1.55; color: var(--muted); }
    /* ---------- 右侧台面 ---------- */
    .stage { display: flex; flex-direction: column; gap: 16px; }
    .block {
      border: 1px solid var(--border);
      border-radius: 20px;
      background: var(--panel);
      box-shadow: var(--shadow);
      padding: 16px 17px 18px;
    }
    .stage .block:nth-child(1) { animation: rise 0.5s ease-out 0.12s both; }
    .stage .block:nth-child(2) { animation: rise 0.5s ease-out 0.18s both; }
    .block-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 13px; }
    .block-head h2 { font-family: var(--serif); font-size: 17px; font-weight: 600; margin: 0; letter-spacing: 0.02em; }
    .block-head .meta { margin-left: auto; font-family: var(--mono); font-size: 10.5px; color: var(--muted); letter-spacing: 0.04em; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(188px, 1fr)); gap: 13px; }
    .card {
      position: relative;
      border: 1px solid var(--border);
      border-radius: 15px;
      overflow: hidden;
      background: var(--panel-2);
      display: flex;
      flex-direction: column;
      transition: transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
    }
    .card:hover { transform: translateY(-2px); border-color: var(--border-strong); box-shadow: var(--shadow); }
    .card .media {
      position: relative;
      display: grid;
      place-items: center;
      aspect-ratio: 1 / 1;
      background: var(--panel-3);
      overflow: hidden;
    }
    .card .media.video { aspect-ratio: 16 / 9; }
    .card .media img { width: 100%; height: 100%; object-fit: cover; display: block; cursor: zoom-in; }
    .card .media video { width: 100%; height: 100%; object-fit: cover; display: block; background: #000; }
    .card .media-note { font-size: 11.5px; color: var(--muted); text-align: center; padding: 0 10px; line-height: 1.6; }
    .card .kind {
      position: absolute;
      top: 8px;
      left: 8px;
      font-family: var(--mono);
      font-size: 9.5px;
      letter-spacing: 0.12em;
      padding: 2px 7px;
      border-radius: 999px;
      color: #f4f7fb;
      background: rgba(10, 12, 16, 0.62);
      backdrop-filter: blur(6px);
      pointer-events: none;
    }
    .card .overlay {
      position: absolute;
      inset: auto 0 0 0;
      display: flex;
      gap: 6px;
      padding: 22px 8px 8px;
      background: linear-gradient(to top, rgba(8, 10, 14, 0.86), transparent);
      opacity: 0;
      transition: opacity 0.18s ease;
    }
    .card:hover .overlay, .card:focus-within .overlay { opacity: 1; }
    @media (hover: none) {
      .card .overlay { opacity: 1; }
    }
    .card .overlay.top {
      inset: 8px 8px auto auto;
      padding: 0;
      background: none;
      justify-content: flex-end;
    }
    .card .overlay.top .push { margin-left: 0; }
    .card .overlay button, .card .overlay a {
      font-size: 11px;
      padding: 4px 9px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.26);
      background: rgba(255, 255, 255, 0.12);
      color: #f6f9fd;
      text-decoration: none;
      backdrop-filter: blur(6px);
      cursor: pointer;
    }
    .card .overlay button:hover, .card .overlay a:hover { background: rgba(255, 255, 255, 0.26); border-color: rgba(255, 255, 255, 0.4); }
    .card .overlay .push { margin-left: auto; }
    .card .meta { padding: 9px 11px 11px; display: flex; flex-direction: column; gap: 5px; }
    .card .title { font-size: 12.5px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .card .sub { font-family: var(--mono); font-size: 10px; letter-spacing: 0.04em; color: var(--muted); }
    .jobs { display: flex; flex-direction: column; gap: 8px; }
    .job {
      display: flex;
      align-items: center;
      gap: 12px;
      border: 1px solid var(--border);
      border-radius: 13px;
      padding: 10px 13px;
      background: var(--panel-2);
      transition: border-color 0.16s ease, background 0.16s ease;
    }
    .job:hover { border-color: var(--border-strong); background: var(--panel-3); }
    .job .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); flex: none; }
    .job .dot.running { background: var(--primary); box-shadow: 0 0 0 4px var(--primary-soft); animation: pulse 1.6s ease-in-out infinite; }
    .job .dot.queued { background: var(--warn-text); box-shadow: 0 0 0 4px var(--warn-bg); }
    .job .dot.succeeded { background: var(--ok-text); }
    .job .dot.failed { background: var(--danger); box-shadow: 0 0 0 4px var(--danger-soft); }
    .job .dot.canceled { background: var(--border-strong); }
    .job .info { flex: 1; min-width: 0; }
    .job .prompt { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .job .sub { font-family: var(--mono); font-size: 10px; letter-spacing: 0.03em; color: var(--muted); margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .job .sub.errored { color: var(--danger); font-family: var(--sans); white-space: normal; }
    .badge { font-size: 11px; padding: 2px 9px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); white-space: nowrap; }
    .badge.running, .badge.queued { color: var(--primary); border-color: var(--primary); background: var(--primary-soft); }
    .badge.succeeded { color: var(--ok-text); border-color: var(--ok-border); background: var(--ok-bg); }
    .badge.failed { color: var(--danger); border-color: var(--danger-border); background: var(--danger-soft); }
    .badge.canceled { color: var(--warn-text); border-color: var(--warn-border); background: var(--warn-bg); }
    .job .bar { position: absolute; }
    .empty {
      grid-column: 1 / -1;
      border: 1px dashed var(--border-strong);
      border-radius: 16px;
      padding: 38px 20px;
      text-align: center;
      color: var(--muted);
      font-size: 13px;
      line-height: 1.7;
      background: var(--panel-2);
    }
    /* ---------- 作品 ---------- */
    .works { animation: rise 0.5s ease-out 0.1s both; }
    .works-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 16px; }
    .search-box { position: relative; flex: 1; min-width: 220px; }
    .search-box svg { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); width: 14px; height: 14px; color: var(--muted); }
    .search-box input { padding-left: 33px; }
    .works-bar .chips { flex: none; }
    .works-bar .hint { margin-left: auto; }
    /* ---------- 查看器与提示 ---------- */
    .viewer {
      position: fixed;
      inset: 0;
      z-index: 60;
      display: grid;
      place-items: center;
      padding: 24px;
      background: rgba(6, 8, 12, 0.72);
      backdrop-filter: blur(8px);
      animation: fade 0.18s ease-out both;
    }
    .viewer-card {
      width: min(940px, 94vw);
      max-height: 92vh;
      display: flex;
      flex-direction: column;
      gap: 12px;
      border: 1px solid var(--border-strong);
      border-radius: 18px;
      background: var(--panel);
      box-shadow: var(--shadow-lg);
      padding: 14px;
    }
    .viewer-media { border-radius: 12px; overflow: hidden; background: #05070a; display: grid; place-items: center; }
    .viewer-media img, .viewer-media video { max-width: 100%; max-height: 70vh; display: block; object-fit: contain; }
    .viewer-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .viewer-foot .grow { flex: 1; min-width: 0; }
    .viewer-foot .title { font-size: 12.5px; line-height: 1.5; color: var(--muted); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .viewer-foot a {
      font-size: 13px;
      padding: 7px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--panel-2);
      color: inherit;
      text-decoration: none;
    }
    .viewer-foot a:hover { border-color: var(--border-strong); background: var(--panel-3); }
    .toast {
      position: fixed;
      right: 22px;
      bottom: 22px;
      z-index: 70;
      max-width: 360px;
      padding: 10px 14px;
      border-radius: 12px;
      border: 1px solid var(--border-strong);
      border-left: 3px solid var(--primary);
      background: var(--panel);
      box-shadow: var(--shadow-lg);
      font-size: 12.5px;
      animation: rise 0.2s ease-out both;
    }
    .toast.error { border-left-color: var(--danger); color: var(--danger); }
    @keyframes rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
    @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
    @media (max-width: 1020px) {
      .console { grid-template-columns: minmax(0, 1fr); }
      .shell { padding: 20px 16px 48px; }
      .masthead-side { width: 100%; margin-left: 0; justify-content: space-between; }
    }
    @media (max-width: 620px) {
      .brand h1 { font-size: 22px; }
      .stats { gap: 13px; }
      .grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
    }
    @media (prefers-reduced-motion: reduce) {
      * { animation: none !important; transition: none !important; }
    }
  </style>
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
        state.pollTimer = window.setInterval(refreshJobs, 1500)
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
        syncModeUI()
        loadStats()
      }

      function switchTab(name) {
        document.querySelectorAll('.switch button').forEach(function (button) {
          button.classList.toggle('active', button.dataset.tab === name)
        })
        if (name === 'draw' || name === 'video') {
          state.mode = name === 'video' ? 'video' : 'image'
          q('tab-draw').hidden = false
          q('tab-works').hidden = true
          syncModeUI()
          return
        }
        q('tab-draw').hidden = true
        q('tab-works').hidden = false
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
