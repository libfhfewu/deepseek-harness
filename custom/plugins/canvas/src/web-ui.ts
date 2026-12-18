/**
 * 视频创作画布（/canvas）页面渲染器。
 *
 * 一张无限画布：节点分图片、视频、音频、文本、便签、表格与主体七类，可平移缩放、
 * 框选批量、拖动摆放、拖出连线指定参考关系，节点左右两侧可接续新建并自动连线。
 * 图片节点直接排队到创作中心的图片任务队列；视频与音频节点保存参数与素材，
 * 生成能力待对应服务商接入。页面嵌入主界面时由客户端插件通过 postMessage 同步主题。
 */

/** 节点卡片宽度，用于连线定位、框选命中与自动整理。 */
const NODE_WIDTH = 280

/** 节点卡片高度兜底值；渲染后以实测高度为准，视频节点明显更高。 */
const NODE_HEIGHT = 520

/** 渲染画布页面。 */
export function renderCanvasHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>视频创作画布 · WuLi Agent</title>
  <style>
    :root, [data-theme="dark"] {
      --bg: #0a0b0e;
      --bg-soft: #101218;
      --panel: #15171d;
      --panel-2: #1d2028;
      --panel-3: #252a34;
      --border: #2a2f39;
      --border-strong: #3b4250;
      --text: #e9edf5;
      --muted: #8b93a7;
      --primary: #4fd6b8;
      --primary-hover: #3cc2a4;
      --primary-soft: rgba(79, 214, 184, 0.16);
      --primary-ink: #08231d;
      --danger: #ff7b74;
      --danger-soft: rgba(255, 123, 116, 0.14);
      --danger-border: #6c2f2b;
      --ok-text: #7ee7a4;
      --ok-bg: rgba(126, 231, 164, 0.12);
      --ok-border: #2f5c40;
      --warn-text: #f2cd6b;
      --warn-bg: rgba(242, 205, 107, 0.12);
      --warn-border: #5b4a1f;
      --note-bg: #26231a;
      --note-border: #4a4327;
      --shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
      --shadow-lg: 0 18px 44px rgba(0, 0, 0, 0.6);
      --grid: rgba(255, 255, 255, 0.05);
      --glow: rgba(79, 214, 184, 0.09);
      --vignette: rgba(0, 0, 0, 0.26);
      --radius: 10px;
      color-scheme: dark;
    }
    [data-theme="light"] {
      --bg: #f4f5f8;
      --bg-soft: #eceef3;
      --panel: #ffffff;
      --panel-2: #f2f4f8;
      --panel-3: #e8ebf1;
      --border: #e2e6ee;
      --border-strong: #c9d0dd;
      --text: #181c25;
      --muted: #667085;
      --primary: #0b8d78;
      --primary-hover: #076d5c;
      --primary-soft: rgba(11, 141, 120, 0.12);
      --primary-ink: #ffffff;
      --danger: #d93f36;
      --danger-soft: #fef2f2;
      --danger-border: #fecaca;
      --ok-text: #15803d;
      --ok-bg: #f0fdf4;
      --ok-border: #bbf7d0;
      --warn-text: #a16207;
      --warn-bg: #fefce8;
      --warn-border: #fef08a;
      --note-bg: #fff7d6;
      --note-border: #f2d98a;
      --shadow: 0 6px 20px rgba(16, 24, 40, 0.1);
      --shadow-lg: 0 16px 40px rgba(16, 24, 40, 0.18);
      --grid: rgba(16, 24, 40, 0.09);
      --glow: rgba(11, 141, 120, 0.07);
      --vignette: rgba(16, 24, 40, 0.07);
      --radius: 10px;
      color-scheme: light;
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { height: 100%; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
      overflow: hidden;
    }
    button, select, input, textarea { font: inherit; color: inherit; }
    button {
      border: 1px solid var(--border);
      background: var(--panel-2);
      border-radius: 8px;
      padding: 5px 10px;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    button:hover:not(:disabled) { border-color: var(--border-strong); background: var(--panel-3); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.primary {
      background: var(--primary);
      border-color: var(--primary);
      color: var(--primary-ink);
      font-weight: 650;
    }
    button.primary:hover:not(:disabled) { background: var(--primary-hover); border-color: var(--primary-hover); }
    button.ghost { background: transparent; border-color: transparent; color: var(--muted); }
    button.ghost:hover:not(:disabled) { color: var(--text); background: var(--panel-2); }
    button.danger { color: var(--danger); border-color: var(--danger-border); background: var(--danger-soft); }
    input, select, textarea {
      background: var(--bg-soft);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 5px 8px;
      width: 100%;
      font-size: 12px;
      outline: none;
    }
    input:focus, select:focus, textarea:focus { border-color: var(--primary); background: var(--panel-2); }
    textarea { resize: vertical; line-height: 1.55; }
    .app { display: flex; flex-direction: column; height: 100vh; }
    header.bar {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 7px 12px;
      border-bottom: 1px solid var(--border);
      background: linear-gradient(180deg, var(--panel-2), var(--panel));
      flex-wrap: wrap;
      z-index: 5;
      box-shadow: 0 1px 0 var(--border);
    }
    header.bar h1 {
      font-family: "Iowan Old Style", "Palatino Linotype", Palatino, "Source Han Serif SC", "Songti SC", "Noto Serif SC", serif;
      font-size: 15px;
      margin: 0 10px 0 2px;
      font-weight: 600;
      letter-spacing: 0.03em;
    }
    header.bar button { background: transparent; border-color: transparent; color: var(--muted); padding: 5px 9px; }
    header.bar button:hover:not(:disabled) { color: var(--text); background: var(--panel-2); border-color: transparent; }
    header.bar button.primary { color: var(--primary-ink); background: var(--primary); }
    header.bar button.primary:hover:not(:disabled) { background: var(--primary-hover); color: var(--primary-ink); }
    header.bar button.danger { color: var(--danger); background: transparent; border-color: transparent; }
    header.bar button.danger:hover:not(:disabled) { background: var(--danger-soft); }
    header.bar select { width: auto; min-width: 148px; background: var(--panel-2); border-color: transparent; }
    header.bar .spacer { margin-left: auto; }
    header.bar .status { color: var(--muted); font-size: 11px; display: flex; align-items: center; gap: 6px; }
    header.bar .status b { font-weight: 600; color: var(--text); }
    header.bar .sep { width: 1px; height: 18px; background: var(--border); margin: 0 4px; }
    header.bar .group {
      display: flex;
      align-items: center;
      gap: 1px;
      padding: 2px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--bg-soft);
    }
    header.bar .group button { border: 0; background: transparent; color: var(--text); padding: 4px 9px; border-radius: 8px; }
    header.bar .group button:hover:not(:disabled) { background: var(--panel-2); color: var(--text); border-color: transparent; }
    .viewport {
      position: relative;
      flex: 1;
      overflow: hidden;
      cursor: grab;
      background-color: var(--bg);
      background-image:
        radial-gradient(1200px 620px at 50% -18%, var(--glow), transparent 72%),
        radial-gradient(var(--grid) 1px, transparent 1px);
      background-size: auto, 24px 24px;
    }
    .viewport::after {
      content: "";
      position: absolute;
      inset: 0;
      pointer-events: none;
      background: radial-gradient(120% 90% at 50% 50%, transparent 52%, var(--vignette));
    }
    .viewport.panning { cursor: grabbing; }
    .world { position: absolute; top: 0; left: 0; transform-origin: 0 0; }
    .links { position: absolute; top: 0; left: 0; overflow: visible; pointer-events: none; }
    .links path.edge { stroke: var(--primary); stroke-width: 2; fill: none; opacity: 0.7; }
    .links path.edge.active { stroke-dasharray: 6 4; }
    .links path.temp { stroke: var(--primary); stroke-width: 2; stroke-dasharray: 5 5; fill: none; opacity: 0.9; }
    .guides { position: absolute; top: 0; left: 0; pointer-events: none; }
    .guides .guide-v { position: absolute; top: -4000px; height: 8000px; width: 1px; background: var(--primary); opacity: 0.75; }
    .guides .guide-h { position: absolute; left: -4000px; width: 8000px; height: 1px; background: var(--primary); opacity: 0.75; }
    .node {
      position: absolute;
      width: ${NODE_WIDTH}px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      overflow: visible;
    }
    .node-cap {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 0 4px;
      cursor: move;
      user-select: none;
    }
    .node-cap strong { font-size: 12px; font-weight: 600; color: var(--text); }
    .node-card {
      position: relative;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 14px;
      box-shadow: var(--shadow), inset 0 1px 0 rgba(255, 255, 255, 0.05);
      overflow: hidden;
      transition: border-color 0.15s, box-shadow 0.15s, transform 0.15s;
    }
    .node:hover .node-card { border-color: var(--border-strong); }
    .node.selected .node-card {
      border-color: var(--primary);
      box-shadow: 0 0 0 3px var(--primary-soft), var(--shadow-lg);
    }
    .node.type-note .node-card { background: var(--note-bg); border-color: var(--note-border); }
    .type-chip {
      display: inline-grid;
      place-items: center;
      width: 18px;
      height: 18px;
      border-radius: 6px;
      font-size: 10px;
      font-weight: 700;
      color: #fff;
      background: #2f8f7c;
      flex: none;
    }
    .type-chip.image { background: #2f8f7c; }
    .type-chip.video { background: #6d5bd0; }
    .type-chip.audio { background: #c26a12; }
    .type-chip.text { background: #4a6fa5; }
    .type-chip.note { background: #b58a12; }
    .type-chip.table { background: #2f7d63; }
    .type-chip.subject { background: #a4457e; }
    .badge {
      font-size: 10px;
      line-height: 16px;
      padding: 0 7px;
      border-radius: 999px;
      border: 1px solid var(--border);
      color: var(--muted);
      margin-left: auto;
      flex: none;
    }
    .badge.generating { color: var(--primary); border-color: var(--primary); background: var(--primary-soft); }
    .badge.ready { color: var(--ok-text); border-color: var(--ok-border); background: var(--ok-bg); }
    .badge.failed { color: var(--danger); border-color: var(--danger-border); background: var(--danger-soft); }
    .badge.idle { color: var(--muted); }
    .node-media {
      position: relative;
      display: grid;
      place-items: center;
      min-height: 130px;
      background: var(--bg-soft);
      color: var(--muted);
      font-size: 12px;
      line-height: 1.6;
      overflow: hidden;
      text-align: center;
      padding: 0 10px;
    }
    .node.type-image .node-media,
    .node.type-video .node-media { aspect-ratio: 16 / 9; min-height: 0; padding: 0; }
    .node-media img { width: 100%; height: 100%; object-fit: cover; display: block; cursor: zoom-in; }
    .node-media video { width: 100%; height: 100%; object-fit: contain; background: #000; display: block; }
    .node-media audio { width: 92%; }
    .node-media .media-empty { display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 12px; }
    .node-media .media-empty svg { width: 22px; height: 22px; opacity: 0.5; }
    .node-media .media-empty span { max-width: 190px; }
    .node-media.plain { display: block; padding: 12px; text-align: left; overflow: auto; aspect-ratio: auto; min-height: 130px; }
    .node-media.plain .note-text { white-space: pre-wrap; line-height: 1.65; color: var(--text); min-height: 100%; }
    .node-media.plain table { border-collapse: collapse; width: 100%; font-size: 11px; }
    .node-media.plain th, .node-media.plain td { border: 1px solid var(--border); padding: 4px 6px; text-align: left; }
    .node-media.plain th { background: var(--panel-2); font-weight: 600; }
    .node.collapsed .node-body { display: none; }
    .node-tools {
      position: absolute;
      top: 8px;
      right: 8px;
      display: none;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 999px;
      background: rgba(10, 12, 16, 0.72);
      backdrop-filter: blur(10px);
      box-shadow: 0 6px 16px rgba(0, 0, 0, 0.35);
    }
    .node.selected .node-tools { display: flex; animation: pop 0.16s ease-out both; }
    @keyframes pop {
      from { opacity: 0; transform: translateY(-4px) scale(0.96); }
      to { opacity: 1; transform: none; }
    }
    .node-tools .tool {
      width: 26px;
      height: 26px;
      padding: 0;
      display: grid;
      place-items: center;
      border: 0;
      border-radius: 50%;
      background: transparent;
      color: #f2f5fa;
    }
    .node-tools .tool svg { width: 15px; height: 15px; display: block; }
    .node-tools .tool:hover:not(:disabled) { background: rgba(255, 255, 255, 0.18); border-color: transparent; }
    .node-tools .tool.danger:hover:not(:disabled) { background: rgba(214, 62, 56, 0.85); }
    .subject-card { display: flex; align-items: center; gap: 10px; }
    .subject-avatar {
      width: 52px; height: 52px; border-radius: 50%; background: var(--panel-2);
      border: 1px solid var(--border); overflow: hidden; flex: none; display: grid; place-items: center;
      color: var(--muted); font-size: 11px;
    }
    .subject-avatar img { width: 100%; height: 100%; object-fit: cover; }
    .subject-info { min-width: 0; text-align: left; }
    .subject-info strong { display: block; font-size: 12px; }
    .subject-info span { color: var(--muted); font-size: 11px; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .media-nav {
      position: absolute;
      bottom: 6px;
      left: 0;
      right: 0;
      display: flex;
      justify-content: center;
      gap: 6px;
      pointer-events: none;
    }
    .media-nav button {
      pointer-events: auto;
      padding: 1px 7px;
      font-size: 11px;
      background: rgba(0, 0, 0, 0.55);
      color: #fff;
      border: 0;
      border-radius: 999px;
    }
    .node-progress {
      position: absolute;
      inset: 0;
      background: rgba(0, 0, 0, 0.42);
      display: grid;
      place-items: center;
      gap: 6px;
      color: #fff;
      font-size: 12px;
      text-align: center;
      padding: 8px;
    }
    .node-progress .bar {
      width: 70%;
      height: 4px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.25);
      overflow: hidden;
    }
    .node-progress .bar i {
      display: block;
      height: 100%;
      width: 40%;
      background: #fff;
      border-radius: 999px;
      animation: slide 1.1s ease-in-out infinite;
    }
    @keyframes slide {
      0% { transform: translateX(-40%); }
      100% { transform: translateX(260%); }
    }
    .node-progress button { padding: 3px 10px; font-size: 11px; }
    .node-body {
      padding: 11px 11px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      border-top: 1px solid var(--border);
      background: var(--panel);
    }
    .node-body label { font-size: 10px; letter-spacing: 0.03em; color: var(--muted); display: block; margin-bottom: 4px; }
    .node-row { display: flex; gap: 8px; }
    .node-row > div { flex: 1; min-width: 0; }
    .node-ref, .node-hint { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; }
    .node-error { color: var(--danger); font-size: 11px; line-height: 1.45; }
    .node-warn {
      color: var(--warn-text);
      background: var(--warn-bg);
      border: 1px solid var(--warn-border);
      border-radius: 8px;
      padding: 5px 7px;
      font-size: 11px;
      line-height: 1.45;
    }
    .node-actions { display: flex; gap: 6px; margin-top: 2px; }
    .node-actions button { flex: 1; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 3px 8px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--panel-2);
      font-size: 11px;
      color: var(--muted);
      cursor: pointer;
      max-width: 100%;
    }
    .chip:hover { border-color: var(--border-strong); color: var(--text); }
    .chip.on { border-color: var(--primary); background: var(--primary-soft); color: var(--text); }
    .chip.plain { cursor: default; }
    .chip .x { color: var(--danger); font-weight: 700; }
    .plus {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: var(--panel-2);
      border: 1px solid var(--border);
      color: var(--muted);
      display: grid;
      place-items: center;
      font-size: 13px;
      line-height: 1;
      cursor: pointer;
      z-index: 2;
      opacity: 0;
      transition: opacity 0.12s;
    }
    .node:hover .plus, .node.selected .plus { opacity: 1; }
    .plus:hover { color: var(--primary); border-color: var(--primary); }
    .plus.left { left: -30px; }
    .plus.right { right: -30px; }
    .dot {
      position: absolute;
      width: 11px;
      height: 11px;
      border-radius: 50%;
      background: var(--panel);
      border: 2px solid var(--primary);
      top: 50px;
      cursor: crosshair;
      z-index: 3;
    }
    .dot.in { left: -6px; }
    .dot.out { right: -6px; }
    .dot:hover { background: var(--primary); }
    .floating {
      position: absolute;
      right: 14px;
      bottom: 18px;
      display: flex;
      align-items: center;
      gap: 2px;
      padding: 4px;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 999px;
      box-shadow: var(--shadow-lg);
      z-index: 6;
    }
    .floating button { border: 0; background: transparent; padding: 4px 8px; color: var(--muted); }
    .floating button:hover:not(:disabled) { color: var(--text); background: var(--panel-2); }
    .floating .zoom { min-width: 42px; text-align: center; color: var(--muted); font-size: 11px; }
    .hint {
      position: absolute;
      left: 14px;
      top: 12px;
      color: var(--muted);
      font-size: 11px;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 4px 12px;
      pointer-events: none;
      opacity: 0.86;
      max-width: 52%;
      line-height: 1.5;
    }
    .composer {
      position: absolute;
      left: 50%;
      transform: translateX(-50%);
      bottom: 18px;
      width: min(760px, 88%);
      background: var(--panel);
      border: 1px solid var(--border-strong);
      border-radius: 18px;
      box-shadow: var(--shadow-lg);
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 7px;
      z-index: 7;
    }
    .composer:focus-within {
      border-color: var(--primary);
      box-shadow: 0 0 0 3px var(--primary-soft), var(--shadow-lg);
    }
    .composer .chips { min-height: 0; }
    .composer textarea {
      border: 0;
      background: transparent;
      resize: none;
      min-height: 42px;
      max-height: 120px;
      padding: 2px 0;
      font-size: 13px;
      line-height: 1.55;
    }
    .composer textarea:focus { outline: none; background: transparent; border: 0; }
    .composer textarea::placeholder { color: var(--muted); }
    .composer-foot { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .composer-foot select { width: auto; font-size: 11px; padding: 3px 6px; border-radius: 8px; }
    .composer-foot .spacer { margin-left: auto; }
    .composer-foot .summary { color: var(--muted); font-size: 11px; }
    .drawer {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: 320px;
      display: flex;
      flex-direction: column;
      background: var(--panel);
      border-left: 1px solid var(--border);
      box-shadow: var(--shadow-lg);
      z-index: 8;
    }
    .drawer-head {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
    }
    .drawer-tabs {
      display: inline-flex;
      gap: 2px;
      padding: 2px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--bg-soft);
    }
    .drawer-tabs button {
      border: 0;
      background: transparent;
      border-radius: 999px;
      padding: 3px 11px;
      font-size: 11.5px;
      color: var(--muted);
    }
    .drawer-tabs button:hover:not(:disabled) { color: var(--text); }
    .drawer-tabs button.on { background: var(--primary-soft); color: var(--primary); font-weight: 650; }
    .drawer-head .close { margin-left: auto; font-size: 11.5px; padding: 3px 8px; }
    .drawer-pane {
      flex: 1;
      overflow: auto;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      cursor: default;
    }
    .drawer-note { margin: 2px 2px 6px; color: var(--muted); font-size: 11.5px; }
    .strip-card {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--panel-2);
      cursor: pointer;
      transition: border-color 0.14s ease, background 0.14s ease;
    }
    .strip-card:hover { border-color: var(--border-strong); }
    .strip-card.on { border-color: var(--primary); background: var(--primary-soft); }
    .strip-card.drop { border-style: dashed; border-color: var(--primary); }
    .strip-card.dragging { opacity: 0.45; }
    .strip-seq {
      width: 20px;
      flex: none;
      text-align: center;
      font-family: "SFMono-Regular", Consolas, monospace;
      font-size: 10px;
      color: var(--muted);
    }
    .strip-thumb {
      width: 46px;
      height: 32px;
      flex: none;
      border-radius: 7px;
      overflow: hidden;
      background: var(--bg-soft);
      display: grid;
      place-items: center;
    }
    .strip-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .strip-thumb .type-chip { width: 18px; height: 18px; }
    .strip-main { flex: 1; min-width: 0; }
    .strip-title { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .strip-sub { color: var(--muted); font-size: 10px; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .strip-sub.errored { color: var(--danger); white-space: normal; }
    .strip-actions { display: flex; gap: 1px; flex: none; }
    .strip-actions button {
      border: 0;
      background: transparent;
      padding: 2px 5px;
      border-radius: 6px;
      color: var(--muted);
      font-size: 11px;
    }
    .strip-actions button:hover:not(:disabled) { background: var(--panel-3); color: var(--text); }
    .task-row {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--panel-2);
    }
    .task-row .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex: none;
      background: var(--muted);
    }
    .task-row .dot.generating { background: var(--primary); box-shadow: 0 0 0 4px var(--primary-soft); }
    .task-row .dot.failed { background: var(--danger); box-shadow: 0 0 0 4px var(--danger-soft); }
    .drawer .empty-note {
      padding: 26px 14px;
      border: 1px dashed var(--border-strong);
      border-radius: 12px;
      color: var(--muted);
      font-size: 12px;
      line-height: 1.7;
      text-align: center;
    }
    .round {
      width: 26px;
      height: 26px;
      padding: 0;
      border-radius: 50%;
      display: grid;
      place-items: center;
      font-size: 13px;
      flex: none;
    }
    .marquee {
      position: absolute;
      border: 1px solid var(--primary);
      background: var(--primary-soft);
      opacity: 0.5;
      pointer-events: none;
      z-index: 4;
    }
    .menu {
      position: absolute;
      min-width: 190px;
      background: var(--panel);
      border: 1px solid var(--border-strong);
      border-radius: 12px;
      box-shadow: var(--shadow-lg);
      padding: 5px;
      z-index: 20;
      max-height: 360px;
      overflow: auto;
    }
    .menu button {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      width: 100%;
      text-align: left;
      border: 0;
      background: transparent;
      border-radius: 7px;
      padding: 7px 10px;
      color: var(--text);
    }
    .menu button:hover:not(:disabled) { background: var(--panel-2); border-color: transparent; }
    .menu button.danger { color: var(--danger); background: transparent; border: 0; }
    .menu button.danger:hover:not(:disabled) { background: var(--danger-soft); }
    .menu .group-title { font-size: 10px; color: var(--muted); padding: 8px 10px 3px; letter-spacing: 0.06em; }
    .menu button.pending { color: var(--muted); }
    .menu button.pending .tail { font-size: 10px; opacity: 0.8; }
    .empty {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      align-content: center;
      gap: 14px;
      color: var(--muted);
      font-size: 13px;
      line-height: 1.8;
      letter-spacing: 0.02em;
      pointer-events: none;
      text-align: center;
      padding: 0 24px 60px;
    }
    .empty::before {
      content: "＋";
      display: grid;
      place-items: center;
      width: 48px;
      height: 48px;
      border-radius: 50%;
      border: 1px dashed var(--border-strong);
      color: var(--primary);
      font-size: 22px;
      line-height: 1;
      background: var(--panel);
    }
    .toast {
      position: absolute;
      left: 50%;
      top: 14px;
      transform: translateX(-50%);
      background: var(--panel);
      border: 1px solid var(--border);
      border-left: 3px solid var(--primary);
      border-radius: 8px;
      padding: 8px 12px;
      font-size: 12px;
      box-shadow: var(--shadow);
      z-index: 30;
      max-width: 70%;
    }
    .toast.error { border-left-color: var(--danger); color: var(--danger); }
    .modal { position: fixed; inset: 0; display: grid; place-items: center; background: rgba(0, 0, 0, 0.45); z-index: 40; }
    .modal-card {
      width: 340px;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
      box-shadow: var(--shadow-lg);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .modal-card h3 { margin: 0; font-size: 14px; }
    .modal-actions { display: flex; justify-content: flex-end; gap: 8px; align-items: center; }
    .modal-actions .status { margin-right: auto; color: var(--muted); font-size: 11px; }
    .picker { width: min(760px, 90vw); max-height: 78vh; }
    .modal-card.plan { width: min(620px, 92vw); max-height: 84vh; }
    .plan-row { display: flex; align-items: center; gap: 8px; }
    .plan-label { color: var(--muted); font-size: 11.5px; flex: none; }
    .plan-row .chips { flex: 1; }
    .plan-row .chips button { padding: 3px 10px; font-size: 11px; border-radius: 999px; }
    .plan-row .chips button.on { border-color: var(--primary); color: var(--primary); background: var(--primary-soft); }
    .plan-list { display: flex; flex-direction: column; gap: 6px; overflow: auto; max-height: 44vh; min-height: 92px; }
    .plan-empty {
      margin: 0;
      padding: 20px 12px;
      border: 1px dashed var(--border-strong);
      border-radius: 10px;
      color: var(--muted);
      font-size: 12px;
      line-height: 1.7;
      text-align: center;
    }
    .plan-shot {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 7px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--panel-2);
    }
    .plan-shot .seq {
      width: 18px;
      flex: none;
      text-align: center;
      font-family: "SFMono-Regular", Consolas, monospace;
      font-size: 10px;
      color: var(--muted);
    }
    .plan-shot input { flex: 1; min-width: 0; }
    .plan-shot .meta { flex: none; font-size: 10px; color: var(--muted); }
    .plan-shot .drop { border: 0; background: transparent; color: var(--muted); padding: 2px 6px; border-radius: 6px; }
    .plan-shot .drop:hover:not(:disabled) { background: var(--panel-3); color: var(--danger); }
    .plan-check { display: inline-flex; align-items: center; gap: 5px; margin-right: auto; color: var(--muted); font-size: 11.5px; }
    .plan-check input { width: auto; }
    .modal-card.critique { width: min(520px, 92vw); max-height: 82vh; }
    .critique-body { display: flex; flex-direction: column; gap: 10px; overflow: auto; max-height: 58vh; }
    .critique-score { display: flex; align-items: baseline; gap: 4px; }
    .critique-score b { font-size: 30px; font-family: Georgia, "Songti SC", serif; line-height: 1; color: var(--primary); }
    .critique-score span { color: var(--muted); font-size: 12px; }
    .critique-score .critique-badge {
      margin-left: 8px;
      padding: 1px 7px;
      border-radius: 999px;
      border: 1px solid var(--primary);
      color: var(--primary);
      font-size: 10px;
    }
    .critique-summary { margin: 0; font-size: 12.5px; line-height: 1.7; }
    .critique-block { display: flex; flex-direction: column; gap: 4px; }
    .critique-block h4 { margin: 0; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    .critique-block ul { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 3px; }
    .critique-block li { font-size: 12px; line-height: 1.65; }
    .critique-block.ok li { color: var(--ok-text); }
    .critique-block.warn li { color: var(--warn-text); }
    .critique-block.hint p { margin: 0; font-size: 12px; line-height: 1.7; padding: 8px; border-radius: 8px; background: var(--bg-soft); border: 1px solid var(--border); }
    .picker .tabs { display: flex; gap: 6px; }
    .picker .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
      gap: 10px;
      overflow: auto;
      max-height: 52vh;
      padding: 2px;
    }
    .picker .card { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; cursor: pointer; background: var(--panel-2); }
    .picker .card img { width: 100%; height: 110px; object-fit: cover; display: block; }
    .picker .card .kind { padding: 0 7px; font-size: 10px; color: var(--muted); }
    .picker .card span { display: block; padding: 3px 7px 6px; font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .preview { width: min(880px, 92vw); }
    .preview img, .preview video { width: 100%; max-height: 70vh; object-fit: contain; background: #000; border-radius: 8px; }
    @media (max-width: 900px) {
      header.bar .status { display: none; }
      .hint { display: none; }
      .composer { width: 94%; }
    }
    @media (prefers-reduced-motion: reduce) {
      * { animation: none !important; transition: none !important; }
    }
  </style>
</head>
<body>
  <div class="app">
    <header class="bar">
      <h1>视频创作画布</h1>
      <select id="projectSelect" title="选择项目"></select>
      <button type="button" id="newProject">新建项目</button>
      <button type="button" id="renameProject" class="ghost">重命名</button>
      <button type="button" id="deleteProject" class="ghost danger">删除项目</button>
      <span class="sep"></span>
      <button type="button" id="addShot" class="primary">＋ 新建节点</button>
      <button type="button" id="insertAsset">插入素材</button>
      <span class="group">
        <button type="button" id="generateSelected">生成选中</button>
        <button type="button" id="generateAll">生成全部</button>
        <button type="button" id="autoLayout">自动整理</button>
      </span>
      <button type="button" id="aiPlan" title="用一句话生成镜头序列">AI 分镜</button>
      <button type="button" id="toggleDrawer" title="按镜头顺序查看分镜与生成任务">分镜</button>
      <button type="button" id="refreshStatus" class="ghost" title="立即拉取生成结果，不会改动节点">刷新状态</button>
      <button type="button" id="deleteSelected" class="ghost danger">删除选中</button>
      <span class="spacer"></span>
      <span class="status" id="capabilityLine"></span>
    </header>
    <div class="viewport" id="viewport">
      <div class="world" id="world">
        <svg class="links" id="links">
          <path class="temp" id="tempLink" hidden></path>
        </svg>
        <div id="nodes"></div>
        <div class="guides" id="guides"></div>
      </div>
      <div class="marquee" id="marquee" hidden></div>
      <div class="empty" id="emptyState" hidden></div>
      <div class="menu" id="menu" hidden></div>
      <div class="menu" id="newMenu" hidden></div>
      <div class="hint">拖空白处平移 · 滚轮缩放 · Shift+拖拽框选 · 拖节点圆点连线 · 双击空白新建 · Delete 删除</div>
      <div class="floating">
        <button type="button" id="zoomOut">－</button>
        <span class="zoom" id="zoomLabel">100%</span>
        <button type="button" id="zoomIn">＋</button>
        <button type="button" id="fitView">适应</button>
      </div>
      <div class="composer" id="composer">
        <div class="chips" id="composerChips"></div>
        <textarea id="composerInput" rows="2" placeholder="描述你想生成的画面；输入 @ 引用画布里的素材，例如「@图片1 的动作，音色参考 @音频1」"></textarea>
        <div class="composer-foot">
          <button type="button" id="composerRef" class="round" title="引用画布素材">@</button>
          <button type="button" id="composerUpload" class="round" title="本地上传">＋</button>
          <select id="composerType" title="生成类型">
            <option value="image">图片</option>
            <option value="video">视频</option>
            <option value="audio">音频</option>
            <option value="text">文本</option>
          </select>
          <select id="composerRatio" title="画面比例">
            <option value="auto">自适应</option>
            <option value="16:9">16:9</option>
            <option value="1:1">1:1</option>
            <option value="9:16">9:16</option>
          </select>
          <select id="composerCount" title="生成数量">
            <option value="1">1 张</option>
            <option value="2">2 张</option>
            <option value="3">3 张</option>
            <option value="4">4 张</option>
          </select>
          <span class="spacer"></span>
          <span class="summary" id="composerSummary"></span>
          <button type="button" id="composerSend" class="primary">生成</button>
        </div>
      </div>
      <div class="drawer" id="drawer" hidden>
        <div class="drawer-head">
          <div class="drawer-tabs" id="drawerTabs">
            <button type="button" data-pane="storyboard" class="on">分镜</button>
            <button type="button" data-pane="tasks">任务</button>
          </div>
          <button type="button" id="drawerClose" class="ghost close">收起</button>
        </div>
        <div class="drawer-pane" id="storyboardPane">
          <div id="storyboardStrip" style="display:flex;flex-direction:column;gap:6px"></div>
        </div>
        <div class="drawer-pane" id="tasksPane" hidden>
          <p class="drawer-note" id="taskSummary"></p>
          <div id="taskList" style="display:flex;flex-direction:column;gap:6px"></div>
        </div>
      </div>

      <div class="toast" id="toast" hidden></div>
    </div>

    <div class="modal" id="titleModal" hidden>
      <div class="modal-card">
        <h3 id="titleModalTitle">项目名称</h3>
        <input id="titleInput" maxlength="60" />
        <div class="modal-actions">
          <button type="button" id="titleCancel" class="ghost">取消</button>
          <button type="button" id="titleOk" class="primary">确定</button>
        </div>
      </div>
    </div>

    <div class="modal" id="pickerModal" hidden>
      <div class="modal-card picker">
        <h3>从素材库插入</h3>
        <input id="pickerSearch" placeholder="按标题或提示词筛选" />
        <div class="tabs" id="pickerTabs">
          <button type="button" class="chip on" data-kind="image">图片</button>
          <button type="button" class="chip" data-kind="video">视频</button>
          <button type="button" class="chip" data-kind="audio">音频</button>
        </div>
        <div class="grid" id="pickerGrid"></div>
        <div class="modal-actions">
          <span class="status" id="pickerHint"></span>
          <button type="button" id="pickerClose" class="ghost">关闭</button>
        </div>
      </div>
    </div>

    <div class="modal" id="planModal" hidden>
      <div class="modal-card plan">
        <h3>AI 分镜</h3>
        <textarea id="planIdea" rows="3" placeholder="一句话描述想拍的内容，例如：雨夜霓虹街头，女孩追着一只发光的猫跑进巷子"></textarea>
        <div class="plan-row">
          <span class="plan-label">镜头数</span>
          <div class="chips" id="planCount">
            <button type="button" data-count="3">3</button>
            <button type="button" data-count="5" class="on">5</button>
            <button type="button" data-count="8">8</button>
          </div>
          <button type="button" id="planRun" class="primary">生成分镜</button>
        </div>
        <div class="plan-list" id="planList">
          <p class="plan-empty">填一句想法，生成后先列成草稿，确认后再创建节点。</p>
        </div>
        <div class="modal-actions">
          <label class="plan-check"><input type="checkbox" id="planGenerate" checked /> 创建后立即生成</label>
          <button type="button" id="planClose" class="ghost">关闭</button>
          <button type="button" id="planCreate" class="primary" disabled>创建镜头</button>
        </div>
      </div>
    </div>
    <div class="modal" id="critiqueModal" hidden>
      <div class="modal-card critique">
        <h3>镜头评审</h3>
        <div class="critique-body" id="critiqueBody"></div>
        <div class="modal-actions">
          <button type="button" id="critiqueApply" class="ghost" disabled>用建议改写提示词</button>
          <button type="button" id="critiqueClose" class="ghost">关闭</button>
        </div>
      </div>
    </div>
    <div class="modal" id="previewModal" hidden>
      <div class="modal-card preview">
        <img id="previewImage" alt="作品预览" />
        <video id="previewVideo" controls hidden></video>
        <div class="modal-actions">
          <span class="status" id="previewHint"></span>
          <button type="button" id="previewClose" class="ghost">关闭</button>
        </div>
      </div>
    </div>
    <input type="file" id="fileInput" accept="image/*,video/mp4,audio/mpeg,audio/wav" hidden />
  </div>
  <script>
    (function () {
      'use strict'
      var NODE_WIDTH = ${NODE_WIDTH}
      var NODE_HEIGHT = ${NODE_HEIGHT}
      /** 右侧分镜抽屉宽度，与样式表里的 .drawer 保持一致。 */
      var DRAWER_WIDTH = 320
      var state = {
        projects: [],
        project: null,
        shots: [],
        capability: null,
        selected: [],
        anchor: '',
        zoom: 1,
        panX: 80,
        panY: 60,
        pollTimer: 0,
        pollFails: 0,
        dragging: false,
        toastTimer: 0,
        fitted: {},
        linking: null,
        mediaIndex: {},
        nodeSizes: {},
        composer: { type: 'image', ratio: 'auto', count: 1, mentions: [] },
        pickerKind: 'image',
        drawerPane: 'storyboard',
        dragShotId: '',
        rendering: false,
        plan: { count: 5, shots: [], loading: false }
      }

      function q(id) { return document.getElementById(id) }
      function el(tag, cls, text) {
        var node = document.createElement(tag)
        if (cls) node.className = cls
        if (text !== undefined && text !== null) node.textContent = text
        return node
      }

      async function api(path, options) {
        var response = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {}))
        var payload = null
        try { payload = await response.json() } catch (error) { payload = null }
        if (!response.ok) throw new Error((payload && payload.error) || ('请求失败（' + response.status + '）'))
        return payload
      }

      function toast(message, isError) {
        var box = q('toast')
        box.textContent = message
        box.className = 'toast' + (isError ? ' error' : '')
        box.hidden = false
        window.clearTimeout(state.toastTimer)
        state.toastTimer = window.setTimeout(function () { box.hidden = true }, 4200)
      }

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
        if ((type === 'dsh-canvas-theme' || type === 'dsh-kb-theme') && event.data.theme) applyTheme(event.data.theme)
      })

      /* ---------- 视图变换 ---------- */

      function applyTransform() {
        q('world').style.transform = 'translate(' + state.panX + 'px,' + state.panY + 'px) scale(' + state.zoom + ')'
        q('zoomLabel').textContent = Math.round(state.zoom * 100) + '%'
      }

      function toWorld(clientX, clientY) {
        var rect = q('viewport').getBoundingClientRect()
        return {
          x: (clientX - rect.left - state.panX) / state.zoom,
          y: (clientY - rect.top - state.panY) / state.zoom,
        }
      }

      function zoomAt(clientX, clientY, factor) {
        var rect = q('viewport').getBoundingClientRect()
        var mx = clientX - rect.left
        var my = clientY - rect.top
        var world = toWorld(clientX, clientY)
        state.zoom = Math.min(Math.max(state.zoom * factor, 0.2), 2)
        state.panX = mx - world.x * state.zoom
        state.panY = my - world.y * state.zoom
        applyTransform()
      }

      function fitView() {
        if (!state.shots.length) {
          state.zoom = 1
          state.panX = 80
          state.panY = 60
          return applyTransform()
        }
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
        state.shots.forEach(function (shot) {
          minX = Math.min(minX, shot.x)
          minY = Math.min(minY, shot.y)
          maxX = Math.max(maxX, shot.x + NODE_WIDTH)
          maxY = Math.max(maxY, shot.y + nodeHeight(shot))
        })
        var rect = q('viewport').getBoundingClientRect()
        var scale = Math.min(rect.width / (maxX - minX + 160), rect.height / (maxY - minY + 200), 1)
        state.zoom = Math.max(scale, 0.2)
        state.panX = (rect.width - (maxX - minX) * state.zoom) / 2 - minX * state.zoom
        state.panY = (rect.height - (maxY - minY) * state.zoom) / 2 - minY * state.zoom
        applyTransform()
      }
      /* ---------- 节点类型与状态 ---------- */

      var TYPE_INFO = {
        image: { label: '图片', short: '图' },
        video: { label: '视频', short: '视' },
        audio: { label: '音频', short: '音' },
        text: { label: '文本', short: '文' },
        note: { label: '便签', short: '签' },
        table: { label: '表格', short: '表' },
        subject: { label: '主体', short: '主' }
      }

      var STATUS_TEXT = { draft: '未生成', generating: '生成中', ready: '已就绪', failed: '失败' }
      var STATUS_CLASS = { draft: 'idle', generating: 'generating', ready: 'ready', failed: 'failed' }

      /* 新建节点菜单：generative/content 可创建，pending 只给出待接入说明。 */
      var NEW_MENU = [
        { title: '生成', items: ['image', 'video', 'audio'] },
        { title: '内容', items: ['text', 'note', 'table', 'subject'] },
        {
          title: '待接入',
          pending: [
            ['3D 模型', '3D 模型查看与摆放尚未接入'],
            ['时间线', '时间线剪辑尚未接入'],
            ['导演工具箱', '导演工具箱尚未接入'],
            ['导演台', '多机位导演台尚未接入'],
            ['图层编辑', '图层级编辑尚未接入'],
            ['工作流模板', '工作流模板尚未接入']
          ]
        }
      ]

      function shotById(id) {
        for (var index = 0; index < state.shots.length; index += 1) {
          if (state.shots[index].id === id) return state.shots[index]
        }
        return null
      }

      /** 补齐旧数据缺失的字段，避免历史项目打开后渲染出错。 */
      function normalizeShot(shot) {
        if (!shot) return shot
        if (!TYPE_INFO[shot.type]) shot.type = 'image'
        if (!shot.params || typeof shot.params !== 'object') shot.params = {}
        if (typeof shot.params.videoModelId !== 'string') shot.params.videoModelId = ''
        if (!Array.isArray(shot.assetIds)) shot.assetIds = []
        if (!Array.isArray(shot.refAssetIds)) shot.refAssetIds = []
        return shot
      }

      function isSelected(id) { return state.selected.indexOf(id) >= 0 }

      function typeOf(shot) {
        return shot && TYPE_INFO[shot.type] ? shot.type : 'image'
      }

      /** 会排队到创作中心生成的节点类型：图片与视频。 */
      function isGenerative(shot) {
        var type = typeOf(shot)
        return type === 'image' || type === 'video'
      }

      function nodeName(shot) {
        return TYPE_INFO[typeOf(shot)].label + shot.seq
      }

      function paramsOf(shot) {
        return (shot && shot.params) || {}
      }

      /** 节点实际占位高度：优先用渲染后量到的值，量不到时退回估算常量。 */
      function nodeHeight(shot) {
        var measured = state.nodeSizes[shot.id]
        return measured > 0 ? measured : NODE_HEIGHT
      }

      /** 渲染后重新测量各节点高度，供框选、自动整理与适应视图使用。 */
      function measureNodes() {
        var sizes = {}
        Array.prototype.forEach.call(document.querySelectorAll('.node'), function (node) {
          var height = node.offsetHeight
          if (height > 0) sizes[node.dataset.id] = height
        })
        state.nodeSizes = sizes
      }

      function capabilityProfiles() {
        return (state.capability && state.capability.profiles) || []
      }

      /** 节点使用的图片模型：节点上选过就用它，否则用第一套配置。 */
      function profileOf(shot) {
        var profiles = capabilityProfiles()
        var wanted = shot ? paramsOf(shot).modelId : ''
        for (var index = 0; index < profiles.length; index += 1) {
          if (profiles[index].id === wanted) return profiles[index]
        }
        return profiles.length ? profiles[0] : null
      }

      function capabilitySizes(shot) {
        var profile = profileOf(shot)
        if (profile) return profile.sizes || []
        return (state.capability && state.capability.sizes) || []
      }

      function capabilityRatios(shot) {
        var seen = {}
        var values = [{ value: 'auto', label: '自适应' }]
        capabilitySizes(shot).forEach(function (size) {
          if (!size.ratio || seen[size.ratio]) return
          seen[size.ratio] = true
          values.push({ value: size.ratio, label: size.ratio })
        })
        return values
      }

      function capabilityMaxCount(shot) {
        var profile = profileOf(shot)
        var max = profile ? profile.maxCount : state.capability && state.capability.maxCount
        return Math.min(Math.max(Number(max || 1), 1), 4)
      }

      /** 视频能力，来自系统设置里的「视频生成」模型配置。 */
      function videoCapability() {
        var video = state.capability && state.capability.video
        return video || { configured: false, profiles: [], durations: [], resolutions: [] }
      }

      function videoProfiles() {
        return videoCapability().profiles || []
      }

      /** 节点使用的视频模型：节点上选过就用它，否则用第一套配置。 */
      function videoProfileOf(shot) {
        var profiles = videoProfiles()
        var wanted = shot ? paramsOf(shot).videoModelId : ''
        for (var index = 0; index < profiles.length; index += 1) {
          if (profiles[index].id === wanted) return profiles[index]
        }
        return profiles.length ? profiles[0] : null
      }

      /** 当前视频模型支持的时长档位。 */
      function videoDurations(shot) {
        var profile = videoProfileOf(shot)
        return profile && profile.durations && profile.durations.length ? profile.durations : [6, 10]
      }

      /** 当前视频模型支持的清晰度档位。 */
      function videoResolutions(shot) {
        var profile = videoProfileOf(shot)
        return profile && profile.resolutions && profile.resolutions.length ? profile.resolutions : ['768P', '1080P']
      }

      function sizesLabel(shot) {
        var sizes = capabilitySizes(shot)
        return sizes.length ? '该模型提供 ' + sizes.length + ' 档尺寸' : '未配置模型尺寸'
      }

      function mediaAsset(shot) {
        var index = state.mediaIndex[shot.id] || 0
        if (index >= shot.assetIds.length) index = Math.max(shot.assetIds.length - 1, 0)
        return shot.assetIds[index] || ''
      }

      function assetUrl(assetId) {
        return '/studio-api/asset?id=' + encodeURIComponent(assetId)
      }

      async function patchShot(id, patch) {
        try {
          var payload = await api('/canvas-api/shots/update', {
            method: 'POST',
            body: JSON.stringify(Object.assign({ id: id }, patch)),
          })
          var shot = shotById(id)
          if (shot) Object.assign(shot, payload.shot)
          return payload.shot
        } catch (error) {
          toast(error.message, true)
          return null
        }
      }

      async function patchParams(shot, patch) {
        var result = await patchShot(shot.id, { params: patch })
        if (result) refreshNodeParams(shot)
        return result
      }

      /**
       * 原地刷新一个节点的参数控件，不重建 DOM。
       *
       * 重建会让正在输入的提示词框失焦，所以改参数只同步高亮、下拉值与尺寸提示。
       * @param shot - 参数已更新的节点。
       */
      function refreshNodeParams(shot) {
        var node = document.querySelector('.node[data-id="' + shot.id + '"]')
        if (!node) return
        var params = paramsOf(shot)
        var fallback = { ratio: 'auto', resolution: '1080P' }
        Array.prototype.forEach.call(node.querySelectorAll('[data-field]'), function (control) {
          var field = control.dataset.field
          if (control.classList.contains('chips')) {
            var value = params[field] || fallback[field] || ''
            Array.prototype.forEach.call(control.querySelectorAll('.chip'), function (chip) {
              chip.classList.toggle('on', chip.dataset.value === value)
            })
            return
          }
          if (control.tagName === 'SELECT') {
            if (params[field] !== undefined) control.value = String(params[field])
            return
          }
          if (control.type === 'checkbox') control.checked = params[field] === true
        })
        // 时长存在镜头上而不是参数里，单独同步高亮。
        var durationRow = node.querySelector('.chips[data-role="duration"]')
        if (durationRow) {
          Array.prototype.forEach.call(durationRow.querySelectorAll('.chip'), function (chip) {
            chip.classList.toggle('on', Number(chip.dataset.value) === Number(shot.duration))
          })
        }
        var hint = node.querySelector('[data-role="sizes"]')
        if (hint) hint.textContent = sizesLabel(shot)
        var videoHintBox = node.querySelector('.node-hint')
        if (videoHintBox && typeOf(shot) === 'video') videoHintBox.textContent = videoHint(shot)
      }

      /**
       * 换模型后尺寸表与数量上限都会变化：重建比例 chips、数量选项与尺寸提示。
       * @param shot - 换了生成模型的节点。
       */
      function refreshModelOptions(shot) {
        var node = document.querySelector('.node[data-id="' + shot.id + '"]')
        if (!node) return
        var chips = node.querySelector('.chips[data-field="ratio"]')
        if (chips) {
          fillChips(chips, capabilityRatios(shot), paramsOf(shot).ratio || 'auto', function (value) {
            patchParams(shot, { ratio: value })
          })
        }
        var count = node.querySelector('select[data-field="count"]')
        if (count) fillCountOptions(count, shot)
      }

      /**
       * 换视频模型后时长与清晰度档位都可能不同：重建两组 chips。
       * @param shot - 换了视频模型的节点。
       */
      function refreshVideoOptions(shot) {
        var node = document.querySelector('.node[data-id="' + shot.id + '"]')
        if (!node) return
        var duration = node.querySelector('.chips[data-role="duration"]')
        if (duration) {
          fillChips(duration, durationValues(shot), String(shot.duration), function (value) {
            patchShot(shot.id, { duration: Number(value) }).then(function () { refreshNodeParams(shot) })
          })
        }
        var resolution = node.querySelector('.chips[data-field="resolution"]')
        if (resolution) {
          fillChips(resolution, resolutionValues(shot), paramsOf(shot).resolution || '', function (value) {
            patchParams(shot, { resolution: value })
          })
        }
      }

      /* ---------- 画布渲染 ---------- */

      function renderProjectSelect() {
        var select = q('projectSelect')
        select.textContent = ''
        if (!state.projects.length) {
          var empty = el('option', '', '暂无项目')
          empty.value = ''
          select.appendChild(empty)
          select.disabled = true
          return
        }
        select.disabled = false
        state.projects.forEach(function (project) {
          var option = el('option', '', project.title + '（' + project.stats.ready + '/' + project.stats.total + '）')
          option.value = project.id
          select.appendChild(option)
        })
        if (state.project) select.value = state.project.id
      }

      function renderCapability() {
        var capability = state.capability
        var line = q('capabilityLine')
        if (!capability || !capability.configured) {
          line.textContent = '未配置图片模型 · 请先在「系统设置 → 模型」中添加'
          return
        }
        var video = videoCapability()
        line.textContent =
          '图片 ' +
          capability.model +
          (capability.supportsReference ? ' · 支持参考图' : '') +
          ' ｜ 视频 ' +
          (video.configured ? video.model : '未配置')
      }

      function renderNodes() {
        var host = q('nodes')
        host.textContent = ''
        state.shots.forEach(function (shot) { host.appendChild(buildNode(shot)) })
        measureNodes()
        renderLinks()
        renderSelection()
        renderDrawer()
      }

      /** 界面用到的线性图标：统一 24 格视图，颜色跟随文字。 */
      var ICONS = {
        image: ['M3 5h18v14H3z', 'M3.5 16.5 8.5 11.5l4 4 3-3 5 5'],
        video: ['M3 6h13v12H3z', 'M16 10.5 21 7.5v9l-5-3'],
        audio: ['M4 10v4h3l4 4V6L7 10H4z'],
        text: ['M5 6h14', 'M5 12h14', 'M5 18h9'],
        note: ['M6 3h9l4 4v14H6z'],
        table: ['M3 5h18v14H3z', 'M3 10h18', 'M9 10v9', 'M15 10v9'],
        subject: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4 21c0-4 3.6-6 8-6s8 2 8 6'],
        eye: ['M2 12s3.7-6.5 10-6.5S22 12 22 12s-3.7 6.5-10 6.5S2 12 2 12Z', 'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z'],
        download: ['M12 3v11', 'M8 10.2 12 14.2l4-4', 'M4 20h16'],
        layers: ['M12 3.2 3 8l9 4.8L21 8l-9-4.8Z', 'M3 12.4 12 17.2l9-4.8'],
        wand: ['M15 3.4l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1 1-2.6Z', 'M3.4 20.6 12 12'],
        spark: ['M12 3.2l1.9 5.1 5.1 1.9-5.1 1.9L12 17.2l-1.9-5.1L5 10.2l5.1-1.9L12 3.2Z'],
        copy: ['M9 9h11v11H9z', 'M4 15H3V4h11v1'],
        trash: ['M4 7h16', 'M10 7V4h4v3', 'M6.6 7 7.5 20h9l.9-13']
      }

      /** 生成一个图标节点；名字不存在时给空图标，不抛错打断渲染。 */
      function svgIcon(name) {
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        svg.setAttribute('viewBox', '0 0 24 24')
        svg.setAttribute('fill', 'none')
        svg.setAttribute('stroke', 'currentColor')
        svg.setAttribute('stroke-width', '1.7')
        svg.setAttribute('stroke-linecap', 'round')
        svg.setAttribute('stroke-linejoin', 'round')
        ;(ICONS[name] || []).forEach(function (d) {
          var path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
          path.setAttribute('d', d)
          svg.appendChild(path)
        })
        return svg
      }

      /** 媒体占位：图标加一句说明，避免出现一张空白方块。 */
      function mediaPlaceholder(media, iconName, text) {
        var box = el('div', 'media-empty')
        box.appendChild(svgIcon(iconName))
        box.appendChild(el('span', '', text))
        media.appendChild(box)
      }

      function buildNode(shot) {
        var type = typeOf(shot)
        var node = el('div', 'node type-' + type + (isSelected(shot.id) ? ' selected' : ' collapsed'))
        node.dataset.id = shot.id
        node.dataset.type = type
        node.dataset.status = shot.status
        node.style.left = shot.x + 'px'
        node.style.top = shot.y + 'px'

        var inDot = el('div', 'dot in')
        inDot.title = '参考入口'
        node.appendChild(inDot)

        var outDot = el('div', 'dot out')
        outDot.title = '拖到另一节点，把它设为参考'
        outDot.addEventListener('mousedown', function (event) {
          event.stopPropagation()
          event.preventDefault()
          state.linking = { from: shot.id }
        })
        node.appendChild(outDot)

        node.appendChild(buildPlus(shot, 'left'))
        node.appendChild(buildPlus(shot, 'right'))

        var cap = el('div', 'node-cap')
        cap.appendChild(el('span', 'type-chip ' + type, TYPE_INFO[type].short))
        cap.appendChild(el('strong', '', nodeName(shot)))
        cap.appendChild(el('span', 'badge ' + STATUS_CLASS[shot.status], STATUS_TEXT[shot.status] || shot.status))
        node.appendChild(cap)

        var card = el('div', 'node-card')
        card.appendChild(buildMedia(shot, type))
        card.appendChild(buildBody(shot, type))
        node.appendChild(card)

        node.addEventListener('mousedown', function (event) {
          if (event.button !== 0) return
          if (event.shiftKey || event.metaKey || event.ctrlKey) {
            toggleSelection(shot.id)
            return
          }
          if (!isSelected(shot.id)) selectOnly(shot.id)
        })
        node.addEventListener('contextmenu', function (event) {
          event.preventDefault()
          var rect = q('viewport').getBoundingClientRect()
          if (!isSelected(shot.id)) selectOnly(shot.id)
          openMenu(event.clientX - rect.left, event.clientY - rect.top, shot)
        })
        cap.addEventListener('mousedown', function (event) { startDrag(event, shot) })
        return node
      }

      /** 节点两侧的接续按钮：点开后在对应方向新建节点并自动连线。 */
      function buildPlus(shot, side) {
        var button = el('button', 'plus ' + side, '＋')
        button.type = 'button'
        button.title = side === 'left' ? '在左侧新建上游节点' : '在右侧新建下游节点'
        button.addEventListener('mousedown', function (event) { event.stopPropagation() })
        button.addEventListener('click', function (event) {
          event.stopPropagation()
          var rect = q('viewport').getBoundingClientRect()
          openNewMenu(event.clientX - rect.left, event.clientY - rect.top, shot, side)
        })
        return button
      }

      /* ---------- 节点媒体区 ---------- */

      function buildMedia(shot, type) {
        var media = el('div', 'node-media')
        if (type === 'image') buildImageMedia(media, shot)
        else if (type === 'video') buildVideoMedia(media, shot)
        else if (type === 'audio') buildAudioMedia(media, shot)
        else if (type === 'table') buildTableMedia(media, shot)
        else if (type === 'subject') buildSubjectMedia(media, shot)
        else buildPlainMedia(media, shot)
        if (shot.status === 'generating') media.appendChild(buildProgress(shot))
        media.appendChild(buildTools(shot, type))
        return media
      }

      /**
       * 选中节点后浮在画面上的操作条；未选中时由 CSS 隐藏，平时只看图。
       * @param shot - 所属节点。
       * @param type - 节点类型。
       */
      function buildTools(shot, type) {
        var tools = el('div', 'node-tools')
        var assetId = mediaAsset(shot)
        var previewKind = type === 'video' ? 'video' : type === 'audio' ? 'audio' : 'image'
        if (assetId) {
          tools.appendChild(toolButton('预览', 'eye', function () { openPreview(assetId, nodeName(shot), previewKind) }))
          tools.appendChild(toolButton('下载', 'download', function () { downloadAsset(assetId, nodeName(shot)) }))
        }
        if (type === 'image') {
          tools.appendChild(toolButton('变体', 'layers', function () { variantShot(shot) }))
          tools.appendChild(toolButton('转视频', 'video', function () { videoFromShot(shot) }))
        }
        if (type === 'image' || type === 'video') {
          tools.appendChild(toolButton('AI 修图', 'wand', function (event) { openRetouchMenu(event) }))
          tools.appendChild(toolButton('评审', 'spark', function () { openCritique(shot.id) }))
        }
        tools.appendChild(toolButton('复制', 'copy', function () { duplicateShot(shot.id) }))
        tools.appendChild(toolButton('删除', 'trash', function () { deleteShots([shot.id]) }, 'danger'))
        return tools
      }

      /**
       * 画面上的小图标按钮：只显示图标，名称放在 title 与 aria-label 上。
       * @param label - 按钮名称，用于悬停提示与可访问名称。
       * @param iconName - ICONS 里的图标名。
       * @param onClick - 点击回调。
       * @param extra - 额外样式类。
       */
      function toolButton(label, iconName, onClick, extra) {
        var button = el('button', 'tool' + (extra ? ' ' + extra : ''))
        button.type = 'button'
        button.title = label
        button.setAttribute('aria-label', label)
        button.appendChild(svgIcon(iconName))
        button.addEventListener('mousedown', function (event) { event.stopPropagation() })
        button.addEventListener('click', function (event) {
          event.stopPropagation()
          onClick(event)
        })
        return button
      }

      function buildImageMedia(media, shot) {
        var assetId = mediaAsset(shot)
        if (!assetId) {
          mediaPlaceholder(
            media,
            'image',
            shot.status === 'generating' ? '正在生成画面…' : '还没有画面 · 选中后填提示词生成',
          )
          return
        }
        var image = el('img')
        image.src = assetUrl(assetId)
        image.alt = nodeName(shot)
        image.loading = 'lazy'
        image.draggable = false
        image.addEventListener('dblclick', function (event) {
          event.stopPropagation()
          openPreview(assetId, nodeName(shot))
        })
        media.appendChild(image)
        if (shot.assetIds.length > 1) media.appendChild(buildMediaNav(shot, assetId))
      }

      function buildVideoMedia(media, shot) {
        var assetId = mediaAsset(shot)
        if (!assetId) {
          mediaPlaceholder(
            media,
            'video',
            shot.status === 'generating' ? '正在生成视频…' : '还没有视频 · 选中后填提示词生成',
          )
          return
        }
        var video = el('video')
        video.src = assetUrl(assetId)
        video.controls = true
        video.preload = 'metadata'
        video.addEventListener('dblclick', function (event) {
          event.stopPropagation()
          openPreview(assetId, nodeName(shot), 'video')
        })
        media.appendChild(video)
      }

      function buildAudioMedia(media, shot) {
        var assetId = mediaAsset(shot)
        if (!assetId) {
          mediaPlaceholder(media, 'audio', '还没有配音 · 在正文写台词后生成，或上传本地音频')
          return
        }
        var audio = el('audio')
        audio.src = assetUrl(assetId)
        audio.controls = true
        audio.preload = 'metadata'
        media.appendChild(audio)
      }

      function buildPlainMedia(media, shot) {
        media.classList.add('plain')
        var text = el('div', 'note-text', shot.text || '（空）双击下方输入框开始写')
        media.appendChild(text)
      }

      function buildTableMedia(media, shot) {
        media.classList.add('plain')
        var rows = parseTable(shot.text)
        if (!rows.length) {
          media.appendChild(el('div', 'note-text', '还没有表格内容，按「列1 | 列2」每行一条填写'))
          return
        }
        var table = el('table')
        rows.forEach(function (cells, rowIndex) {
          var tr = el('tr')
          cells.forEach(function (cell) {
            tr.appendChild(el(rowIndex === 0 ? 'th' : 'td', '', cell))
          })
          table.appendChild(tr)
        })
        media.appendChild(table)
      }

      function buildSubjectMedia(media, shot) {
        var card = el('div', 'subject-card')
        var avatar = el('div', 'subject-avatar')
        var assetId = shot.refAssetIds[0] || shot.assetIds[0] || ''
        if (assetId) {
          var image = el('img')
          image.src = assetUrl(assetId)
          image.alt = shot.text || '主体'
          avatar.appendChild(image)
        } else {
          avatar.textContent = '无图'
        }
        card.appendChild(avatar)
        var info = el('div', 'subject-info')
        info.appendChild(el('strong', '', shot.text || '未命名主体'))
        info.appendChild(el('span', '', shot.prompt || '在下方填写主体外观设定'))
        card.appendChild(info)
        media.appendChild(card)
      }

      function buildMediaNav(shot, assetId) {
        var nav = el('div', 'media-nav')
        var current = shot.assetIds.indexOf(assetId) + 1
        var prev = el('button', '', '‹ ' + current + '/' + shot.assetIds.length)
        prev.type = 'button'
        prev.addEventListener('click', function (event) {
          event.stopPropagation()
          var index = state.mediaIndex[shot.id] || 0
          state.mediaIndex[shot.id] = (index + shot.assetIds.length - 1) % shot.assetIds.length
          renderNodes()
        })
        var next = el('button', '', '›')
        next.type = 'button'
        next.addEventListener('click', function (event) {
          event.stopPropagation()
          var index = state.mediaIndex[shot.id] || 0
          state.mediaIndex[shot.id] = (index + 1) % shot.assetIds.length
          renderNodes()
        })
        nav.appendChild(prev)
        nav.appendChild(next)
        return nav
      }

      function buildProgress(shot) {
        var overlay = el('div', 'node-progress')
        overlay.appendChild(el('div', '', '正在生成…'))
        var bar = el('div', 'bar')
        bar.appendChild(el('i'))
        overlay.appendChild(bar)
        var cancel = el('button', '', '取消')
        cancel.type = 'button'
        cancel.addEventListener('click', function (event) {
          event.stopPropagation()
          cancelShot(shot.id)
        })
        overlay.appendChild(cancel)
        return overlay
      }

      /** 把「列1 | 列2」文本解析为二维数组；空行忽略。 */
      function parseTable(text) {
        var rows = []
        String(text || '').split(/\\r?\\n/).forEach(function (line) {
          if (!line.trim()) return
          rows.push(line.split('|').map(function (cell) { return cell.trim() }))
        })
        return rows
      }
      /* ---------- 节点正文：字段、参数与操作 ---------- */

      function buildBody(shot, type) {
        var body = el('div', 'node-body')
        if (type === 'image') {
          promptField(body, shot, '画面提示词', '这一镜要看到的画面')
          textField(body, shot, '台词 / 旁白', '这一镜要说的话')
          imageParams(body, shot)
        } else if (type === 'video') {
          promptField(body, shot, '画面提示词', '这一镜的画面与动作')
          textField(body, shot, '台词 / 字幕', '这一镜要说的话')
          videoParams(body, shot)
          if (!videoCapability().configured) {
            body.appendChild(
              el('div', 'node-warn', '还没有配置视频模型：到「系统设置 → 模型 → 视频生成」添加后就能在这里生成'),
            )
          }
        } else if (type === 'audio') {
          promptField(body, shot, '音色描述', '例如：低沉男声，语速偏慢')
          textField(body, shot, '台词 / 字幕', '要说的话')
          audioParams(body, shot)
          body.appendChild(el('div', 'node-warn', '配音服务尚未接入：可先用「本地上传」放一段音频'))
        } else if (type === 'text') {
          textAreaField(body, shot, '文案', '写文案、分镜说明或给其他节点引用的文字', 5)
        } else if (type === 'note') {
          textAreaField(body, shot, '便签', '随手记的内容', 5)
        } else if (type === 'table') {
          textAreaField(body, shot, '表格（列1 | 列2）', '镜头 | 时长 | 备注\\n1 | 3s | 开场', 5)
        } else if (type === 'subject') {
          textField(body, shot, '主体名称', '例如：主角小满')
          promptField(body, shot, '外观设定', '服装、发型、材质等设定')
        }
        buildRefs(body, shot)
        if (shot.error) body.appendChild(el('div', 'node-error', shot.error))
        body.appendChild(buildActions(shot, type))
        return body
      }

      function promptField(parent, shot, label, placeholder) {
        parent.appendChild(el('label', '', label))
        var area = el('textarea')
        area.rows = 3
        area.value = shot.prompt
        area.placeholder = placeholder
        area.addEventListener('change', function () { patchShot(shot.id, { prompt: area.value }) })
        parent.appendChild(area)
      }

      function textField(parent, shot, label, placeholder) {
        parent.appendChild(el('label', '', label))
        var input = el('input')
        input.value = shot.text
        input.placeholder = placeholder
        input.addEventListener('change', function () { patchShot(shot.id, { text: input.value }) })
        parent.appendChild(input)
      }

      function textAreaField(parent, shot, label, placeholder, rows) {
        parent.appendChild(el('label', '', label))
        var area = el('textarea')
        area.rows = rows
        area.value = shot.text
        area.placeholder = placeholder
        area.addEventListener('change', function () { patchShot(shot.id, { text: area.value }) })
        parent.appendChild(area)
      }

      /**
       * 一排可选值，点选后写入节点参数；当前值高亮。
       * @param field - 参数名，写入 data-field 供原地刷新定位；省略则只展示不参与同步。
       */
      function chipsField(parent, label, values, current, onPick, field) {
        var box = el('div')
        box.appendChild(el('label', '', label))
        var row = el('div', 'chips')
        if (field) row.dataset.field = field
        fillChips(row, values, current, onPick)
        box.appendChild(row)
        parent.appendChild(box)
      }

      /** 重建一排 chips，带上取值与当前高亮。 */
      function fillChips(row, values, current, onPick) {
        row.textContent = ''
        values.forEach(function (item) {
          var chip = el('button', 'chip' + (item.value === current ? ' on' : ''), item.label)
          chip.type = 'button'
          chip.dataset.value = item.value
          chip.addEventListener('mousedown', function (event) { event.stopPropagation() })
          chip.addEventListener('click', function (event) {
            event.stopPropagation()
            onPick(item.value)
          })
          row.appendChild(chip)
        })
      }

      /** 按节点当前模型重建数量选项，超出上限的历史数值夹到上限。 */
      function fillCountOptions(select, shot) {
        select.textContent = ''
        var max = capabilityMaxCount(shot)
        var current = Math.min(Math.max(Number(paramsOf(shot).count || 1), 1), max)
        for (var count = 1; count <= max; count += 1) {
          var option = el('option', '', count + ' 张')
          option.value = String(count)
          if (current === count) option.selected = true
          select.appendChild(option)
        }
      }

      function countField(parent, shot) {
        var box = el('div')
        box.appendChild(el('label', '', '生成数量'))
        var select = el('select')
        select.dataset.field = 'count'
        fillCountOptions(select, shot)
        select.addEventListener('change', function () {
          patchParams(shot, { count: Number(select.value) })
        })
        box.appendChild(select)
        parent.appendChild(box)
      }

      function resolutionField(parent, shot) {
        chipsField(parent, '清晰度', resolutionValues(shot), paramsOf(shot).resolution || '', function (value) {
          patchParams(shot, { resolution: value })
        }, 'resolution')
      }

      /** 清晰度档位：来自当前视频模型，图片节点不用。 */
      function resolutionValues(shot) {
        return videoResolutions(shot).map(function (level) {
          return { value: level, label: level }
        })
      }

      /** 时长档位：来自当前视频模型，界面显示成秒数。 */
      function durationValues(shot) {
        return videoDurations(shot).map(function (seconds) {
          return { value: String(seconds), label: seconds + 's' }
        })
      }

      function ratioField(parent, shot, values) {
        chipsField(parent, '画面比例', values, paramsOf(shot).ratio || 'auto', function (value) {
          patchParams(shot, { ratio: value })
        }, 'ratio')
      }

      /** 生成时长：档位来自当前视频模型，与镜头自身的时长字段共用一份数据。 */
      function durationField(parent, shot) {
        var box = el('div')
        box.appendChild(el('label', '', '时长'))
        var row = el('div', 'chips')
        row.dataset.role = 'duration'
        fillChips(row, durationValues(shot), String(shot.duration), function (value) {
          patchShot(shot.id, { duration: Number(value) }).then(function () { refreshNodeParams(shot) })
        })
        box.appendChild(row)
        parent.appendChild(box)
      }

      function imageParams(parent, shot) {
        ratioField(parent, shot, capabilityRatios(shot))
        imageModelField(parent, shot)
        countField(parent, shot)
        var hint = el('div', 'node-ref', sizesLabel(shot))
        hint.dataset.role = 'sizes'
        parent.appendChild(hint)
      }

      /** 图片节点的生成模型下拉：列出创作中心里的每一套图片模型配置。 */
      function imageModelField(parent, shot) {
        parent.appendChild(el('label', '', '生成模型'))
        var select = el('select')
        select.dataset.field = 'modelId'
        var profiles = capabilityProfiles()
        if (!profiles.length) {
          select.disabled = true
          select.appendChild(el('option', '', '未配置模型'))
          parent.appendChild(select)
          return
        }
        var chosen = paramsOf(shot).modelId || profiles[0].id
        profiles.forEach(function (profile) {
          var option = el('option', '', profile.model + (profile.presetLabel ? ' · ' + profile.presetLabel : ''))
          option.value = profile.id
          if (profile.id === chosen) option.selected = true
          select.appendChild(option)
        })
        select.addEventListener('mousedown', function (event) { event.stopPropagation() })
        select.addEventListener('change', function () {
          // 换模型后尺寸表不同，比例回到自适应，由服务端按新模型的尺寸表解析。
          patchParams(shot, { modelId: select.value, ratio: '' }).then(function () {
            refreshModelOptions(shot)
            refreshNodeParams(shot)
          })
        })
        parent.appendChild(select)
      }

      function videoParams(parent, shot) {
        videoModelField(parent, shot)
        var row = el('div', 'node-row')
        var durationBox = el('div')
        durationField(durationBox, shot)
        row.appendChild(durationBox)
        var resolutionBox = el('div')
        resolutionField(resolutionBox, shot)
        row.appendChild(resolutionBox)
        parent.appendChild(row)
        parent.appendChild(el('div', 'node-hint', videoHint(shot)))
      }

      /** 视频参数摘要：服务商、时长与清晰度；没配模型时说明下一步。 */
      function videoHint(shot) {
        var profile = videoProfileOf(shot)
        if (!profile) return '未配置视频模型，参数会先保存'
        var resolution = paramsOf(shot).resolution || videoResolutions(shot)[0]
        return profile.providerLabel + ' · ' + shot.duration + 's · ' + resolution
      }

      /** 视频节点的生成模型下拉：列出系统设置里的每一套视频模型配置。 */
      function videoModelField(parent, shot) {
        parent.appendChild(el('label', '', '视频模型'))
        var select = el('select')
        select.dataset.field = 'videoModelId'
        var profiles = videoProfiles()
        if (!profiles.length) {
          select.disabled = true
          select.appendChild(el('option', '', '未配置视频模型'))
          parent.appendChild(select)
          return
        }
        var chosen = paramsOf(shot).videoModelId || profiles[0].id
        profiles.forEach(function (profile) {
          var option = el('option', '', profile.model + (profile.providerLabel ? ' · ' + profile.providerLabel : ''))
          option.value = profile.id
          if (profile.id === chosen) option.selected = true
          select.appendChild(option)
        })
        select.addEventListener('mousedown', function (event) { event.stopPropagation() })
        select.addEventListener('change', function () {
          patchParams(shot, { videoModelId: select.value }).then(function () {
            refreshVideoOptions(shot)
            refreshNodeParams(shot)
          })
        })
        parent.appendChild(select)
      }

      function audioParams(parent, shot) {
        var box = el('div')
        box.appendChild(el('label', '', '时长（秒）'))
        var input = el('input')
        input.type = 'number'
        input.min = '1'
        input.max = '60'
        input.value = String(shot.duration || 3)
        input.addEventListener('change', function () {
          patchShot(shot.id, { duration: Math.min(Math.max(Number(input.value) || 3, 1), 60) })
        })
        box.appendChild(input)
        parent.appendChild(box)
        var modelBox = el('div')
        modelBox.appendChild(el('label', '', '音色模型'))
        var model = el('select')
        model.setAttribute('data-field', 'speechModelId')
        var speech = state.capability && state.capability.speech
        var rows = speech && speech.profiles ? speech.profiles : []
        rows.forEach(function (row) {
          var option = el('option', '', row.providerLabel + ' · ' + row.model)
          option.value = row.id
          if ((shot.params.speechModelId || '') === row.id) option.selected = true
          model.appendChild(option)
        })
        if (!rows.length) {
          model.disabled = true
          model.appendChild(el('option', '', '未配置语音合成模型'))
        } else {
          model.addEventListener('change', function () {
            patchParams(shot, { speechModelId: model.value }).then(function () {
              refreshNodeParams(shot)
            })
          })
        }
        modelBox.appendChild(model)
        parent.appendChild(modelBox)
        parent.appendChild(el('p', 'node-hint', '台词写在节点正文，点「生成配音」朗读；导出成片时会一起混音。'))
      }

      /** 展示参考关系与 @ 引用素材；没有参考时不占位。 */
      function buildRefs(body, shot) {
        var row = el('div', 'chips')
        if (shot.refShotId) {
          var source = shotById(shot.refShotId)
          row.appendChild(el('span', 'chip plain', '参考：' + (source ? nodeName(source) : '节点已删除')))
        }
        if (shot.refAssetId) row.appendChild(el('span', 'chip plain', '以本图为参考'))
        var ids = shot.refAssetIds || []
        var nameByAsset = {}
        ids.forEach(function (assetId) {
          var owner = null
          state.shots.forEach(function (row) {
            if (row.assetIds.indexOf(assetId) >= 0) owner = row
          })
          nameByAsset[assetId] = owner ? '@' + nodeName(owner) : '@素材'
        })
        var pushed = {}
        ids.forEach(function (assetId) {
          var label = nameByAsset[assetId]
          if (pushed[label]) return
          pushed[label] = true
          row.appendChild(el('span', 'chip plain', label))
        })
        if (!row.childNodes.length) return
        body.appendChild(row)
      }

      function buildActions(shot, type) {
        var actions = el('div', 'node-actions')
        var generating = shot.status === 'generating'
        if (type === 'image') {
          var generate = el('button', 'primary', shot.assetIds.length ? '再生成一张' : '生成画面')
          generate.type = 'button'
          generate.disabled = generating
          generate.addEventListener('click', function (event) {
            event.stopPropagation()
            generateShot(shot.id)
          })
          actions.appendChild(generate)
        } else if (type === 'video') {
          var makeVideo = el('button', 'primary', shot.assetIds.length ? '再生成一条' : '生成视频')
          makeVideo.type = 'button'
          makeVideo.disabled = generating
          makeVideo.addEventListener('click', function (event) {
            event.stopPropagation()
            generateShot(shot.id)
          })
          actions.appendChild(makeVideo)
        } else if (type === 'audio') {
          var speak = el('button', 'primary', shot.assetIds.length ? '重新配音' : '生成配音')
          speak.type = 'button'
          speak.disabled = generating
          speak.addEventListener('click', function (event) {
            event.stopPropagation()
            generateShot(shot.id)
          })
          actions.appendChild(speak)
        }
        var more = el('button', 'ghost', '更多')
        more.type = 'button'
        more.addEventListener('click', function (event) {
          event.stopPropagation()
          var rect = q('viewport').getBoundingClientRect()
          openMenu(event.clientX - rect.left, event.clientY - rect.top, shot)
        })
        actions.appendChild(more)
        return actions
      }
      /* ---------- 连线与选择 ---------- */

      function renderLinks() {
        var svg = q('links')
        var temp = q('tempLink')
        while (svg.firstChild && svg.firstChild !== temp) svg.removeChild(svg.firstChild)
        state.shots.forEach(function (shot) {
          var source = shot.refShotId ? shotById(shot.refShotId) : null
          if (!source) return
          var path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
          path.setAttribute('class', 'edge' + (isSelected(shot.id) || isSelected(source.id) ? ' active' : ''))
          path.setAttribute('d', curve(source.x + NODE_WIDTH, source.y + 108, shot.x, shot.y + 108))
          svg.insertBefore(path, temp)
        })
      }

      function curve(x1, y1, x2, y2) {
        var bend = Math.max(Math.abs(x2 - x1) * 0.5, 40)
        return 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + bend) + ' ' + y1 + ', ' + (x2 - bend) + ' ' + y2 + ', ' + x2 + ' ' + y2
      }

      function renderSelection() {
        document.querySelectorAll('.node').forEach(function (node) {
          var selected = isSelected(node.dataset.id)
          node.classList.toggle('selected', selected)
          node.classList.toggle('collapsed', !selected)
        })
        measureNodes()
        renderLinks()
      }

      function selectOnly(id) {
        state.selected = [id]
        state.anchor = id
        renderSelection()
        ensureNodeVisible(id)
      }

      /**
       * 选中节点后把它从底部提示词条与顶栏下面挪出来，避免展开的参数被盖住。
       * 节点比视口还高时不做位移，否则只会换来另一个方向被裁掉。
       * @param id - 刚选中的节点标识。
       */
      function ensureNodeVisible(id) {
        var node = document.querySelector('.node[data-id="' + id + '"]')
        if (!node) return
        var viewRect = q('viewport').getBoundingClientRect()
        var rect = node.getBoundingClientRect()
        var safeRight = viewRect.right - (q('drawer').hidden ? 0 : DRAWER_WIDTH) - 24
        if (rect.right > safeRight) {
          state.panX -= rect.right - safeRight
          applyTransform()
          rect = node.getBoundingClientRect()
        }
        if (rect.height >= viewRect.height) return
        var safeTop = viewRect.top + 24
        var safeBottom = viewRect.bottom - 160
        var shift = 0
        if (rect.bottom > safeBottom) shift = safeBottom - rect.bottom
        else if (rect.top < safeTop) shift = safeTop - rect.top
        if (shift === 0) return
        state.panY += shift
        applyTransform()
      }

      function toggleSelection(id) {
        var index = state.selected.indexOf(id)
        if (index >= 0) state.selected.splice(index, 1)
        else state.selected.push(id)
        renderSelection()
      }

      function clearSelection() {
        state.selected = []
        state.anchor = ''
        renderSelection()
      }

      /* ---------- 拖拽：节点 / 框选 / 连线 ---------- */

      /** 拖动时与其他节点对齐的判定阈值（世界坐标像素）。 */
      var SNAP_GAP = 6

      /**
       * 找出一组自身边缘与目标边缘中最近的一对吸附点。
       * @param own - 拖动中的节点自身的三条对齐线。
       * @param targets - 其它节点的对齐线。
       * @returns 需要施加的位移与参考线位置；没有可吸附对象时为 null。
       */
      function nearestSnap(own, targets) {
        var best = null
        own.forEach(function (value) {
          targets.forEach(function (target) {
            var diff = target - value
            if (Math.abs(diff) > SNAP_GAP) return
            if (best && Math.abs(best.diff) <= Math.abs(diff)) return
            best = { diff: diff, line: target }
          })
        })
        return best
      }

      /** 显示对齐参考线：竖直落在世界横坐标上，水平落在世界纵坐标上。 */
      function renderGuides(guides) {
        var host = q('guides')
        host.textContent = ''
        if (!guides) return
        if (guides.x !== null) {
          var vertical = el('div', 'guide-v')
          vertical.style.left = guides.x + 'px'
          host.appendChild(vertical)
        }
        if (guides.y !== null) {
          var horizontal = el('div', 'guide-h')
          horizontal.style.top = guides.y + 'px'
          host.appendChild(horizontal)
        }
      }

      /**
       * 把拖动位移吸附到其它节点的左中右与上中下对齐位置。
       * @param shot - 拖动中的主节点。
       * @param origin - 主节点按下时的坐标，避免用位移后的值反复累加。
       * @param dx - 本轮未吸附的横向位移。
       * @param dy - 本轮未吸附的纵向位移。
       * @param ids - 本次一起移动的节点；它们不参与吸附目标。
       * @returns 吸附后的位移与命中的参考线。
       */
      function snapDrag(shot, origin, dx, dy, ids) {
        var xs = []
        var ys = []
        state.shots.forEach(function (other) {
          if (ids.indexOf(other.id) >= 0) return
          var height = nodeHeight(other)
          xs.push(other.x, other.x + NODE_WIDTH / 2, other.x + NODE_WIDTH)
          ys.push(other.y, other.y + height / 2, other.y + height)
        })
        var height = nodeHeight(shot)
        var ownX = [origin.x + dx, origin.x + dx + NODE_WIDTH / 2, origin.x + dx + NODE_WIDTH]
        var ownY = [origin.y + dy, origin.y + dy + height / 2, origin.y + dy + height]
        var hitX = nearestSnap(ownX, xs)
        var hitY = nearestSnap(ownY, ys)
        return {
          dx: dx + (hitX ? hitX.diff : 0),
          dy: dy + (hitY ? hitY.diff : 0),
          x: hitX ? hitX.line : null,
          y: hitY ? hitY.line : null,
        }
      }

      function startDrag(event, shot) {
        if (event.button !== 0) return
        event.stopPropagation()
        var start = toWorld(event.clientX, event.clientY)
        state.dragging = true
        var ids = state.selected.length && isSelected(shot.id) ? state.selected.slice() : [shot.id]
        var origins = {}
        ids.forEach(function (id) {
          var row = shotById(id)
          if (row) origins[id] = { x: row.x, y: row.y }
        })
        var moved = false
        function move(moveEvent) {
          var point = toWorld(moveEvent.clientX, moveEvent.clientY)
          var dx = Math.round(point.x - start.x)
          var dy = Math.round(point.y - start.y)
          if (Math.abs(dx) > 0 || Math.abs(dy) > 0) moved = true
          var snapping = null
          if (!moveEvent.shiftKey && origins[shot.id]) {
            snapping = snapDrag(shot, origins[shot.id], dx, dy, ids)
            dx = snapping.dx
            dy = snapping.dy
          }
          ids.forEach(function (id) {
            var row = shotById(id)
            var node = document.querySelector('.node[data-id="' + id + '"]')
            if (!row || !node || !origins[id]) return
            row.x = origins[id].x + dx
            row.y = origins[id].y + dy
            node.style.left = row.x + 'px'
            node.style.top = row.y + 'px'
          })
          renderGuides(snapping)
          renderLinks()
        }
        function up() {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
          state.dragging = false
          renderGuides(null)
          if (!moved) return
          var items = ids.map(function (id) {
            var row = shotById(id)
            return row ? { id: id, x: row.x, y: row.y } : null
          }).filter(Boolean)
          if (!items.length) return
          api('/canvas-api/shots/positions', { method: 'POST', body: JSON.stringify({ items: items }) }).catch(function (error) {
            toast(error.message, true)
          })
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      }

      function bindViewport() {
        var viewport = q('viewport')
        viewport.addEventListener('mousedown', function (event) {
          var target = event.target
          if (target !== viewport && target.id !== 'links' && target.tagName !== 'svg') return
          closeMenu()
          if (event.shiftKey) return startMarquee(event)
          if (event.button !== 0) return
          clearSelection()
          viewport.classList.add('panning')
          var startX = event.clientX
          var startY = event.clientY
          var originX = state.panX
          var originY = state.panY
          function move(moveEvent) {
            state.panX = originX + moveEvent.clientX - startX
            state.panY = originY + moveEvent.clientY - startY
            applyTransform()
          }
          function up() {
            viewport.classList.remove('panning')
            window.removeEventListener('mousemove', move)
            window.removeEventListener('mouseup', up)
          }
          window.addEventListener('mousemove', move)
          window.addEventListener('mouseup', up)
        })
        viewport.addEventListener('wheel', function (event) {
          if (event.target.closest && event.target.closest('.drawer')) return
          event.preventDefault()
          zoomAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.08 : 1 / 1.08)
        }, { passive: false })
        viewport.addEventListener('dblclick', function (event) {
          var target = event.target
          if (target !== viewport && target.id !== 'links' && target.tagName !== 'svg') return
          var point = toWorld(event.clientX, event.clientY)
          createNodeAt('image', point.x - NODE_WIDTH / 2, point.y - 40)
        })
        viewport.addEventListener('contextmenu', function (event) {
          var target = event.target
          var onCanvas = target === viewport || target.id === 'links' || target.tagName === 'svg'
          if (!onCanvas) return
          event.preventDefault()
          var rect = viewport.getBoundingClientRect()
          openMenu(event.clientX - rect.left, event.clientY - rect.top, null)
        })

        window.addEventListener('mousemove', function (event) {
          if (!state.linking) return
          var from = shotById(state.linking.from)
          if (!from) return
          var point = toWorld(event.clientX, event.clientY)
          var temp = q('tempLink')
          temp.hidden = false
          temp.setAttribute('d', curve(from.x + NODE_WIDTH, from.y + 108, point.x, point.y))
        })
        window.addEventListener('mouseup', function (event) {
          if (!state.linking) return
          var fromId = state.linking.from
          state.linking = null
          q('tempLink').hidden = true
          var node = event.target.closest ? event.target.closest('.node') : null
          if (!node || node.dataset.id === fromId) return
          patchShot(node.dataset.id, { refShotId: fromId, refAssetId: '' }).then(function () { renderNodes() })
        })
      }

      function startMarquee(event) {
        var viewport = q('viewport')
        var rect = viewport.getBoundingClientRect()
        var box = q('marquee')
        var startX = event.clientX - rect.left
        var startY = event.clientY - rect.top
        box.hidden = false
        box.style.left = startX + 'px'
        box.style.top = startY + 'px'
        box.style.width = '0px'
        box.style.height = '0px'
        clearSelection()
        function move(moveEvent) {
          var x = moveEvent.clientX - rect.left
          var y = moveEvent.clientY - rect.top
          var left = Math.min(x, startX)
          var top = Math.min(y, startY)
          box.style.left = left + 'px'
          box.style.top = top + 'px'
          box.style.width = Math.abs(x - startX) + 'px'
          box.style.height = Math.abs(y - startY) + 'px'
          var topLeft = toWorld(rect.left + left, rect.top + top)
          var bottomRight = toWorld(rect.left + left + Math.abs(x - startX), rect.top + top + Math.abs(y - startY))
          var hits = []
          state.shots.forEach(function (shot) {
            var overlaps = shot.x < bottomRight.x && shot.x + NODE_WIDTH > topLeft.x
              && shot.y < bottomRight.y && shot.y + nodeHeight(shot) > topLeft.y
            if (overlaps) hits.push(shot.id)
          })
          state.selected = hits
          renderSelection()
        }
        function up() {
          box.hidden = true
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      }

      /* ---------- 右键菜单与新建节点菜单 ---------- */

      function closeMenu() {
        q('menu').hidden = true
        q('newMenu').hidden = true
      }

      function placeMenu(menu, x, y) {
        menu.hidden = false
        menu.style.left = '0px'
        menu.style.top = '0px'
        var rect = q('viewport').getBoundingClientRect()
        var width = menu.offsetWidth || 180
        var height = menu.offsetHeight || 140
        menu.style.left = Math.max(Math.min(x, rect.width - width - 8), 4) + 'px'
        menu.style.top = Math.max(Math.min(y, rect.height - height - 8), 4) + 'px'
      }

      /**
       * 下载节点当前素材；走浏览器下载，不经过画布接口。
       * @param assetId - 素材标识。
       * @param label - 下载文件名。
       */
      function downloadAsset(assetId, label) {
        var link = document.createElement('a')
        link.href = assetUrl(assetId)
        link.download = safeFileName(label)
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        toast('已开始下载 ' + label)
      }

      /**
       * 以本节点这一帧为参考，在右侧新建图片节点并立即排队生成。
       * @param shot - 来源节点。
       */
      async function variantShot(shot) {
        var assetId = mediaAsset(shot)
        if (!assetId) {
          toast('这个节点还没有图片，先生成一张', true)
          return
        }
        var created = await createNodeAt('image', shot.x + NODE_WIDTH + 80, shot.y, {
          prompt: shot.prompt,
          text: shot.text,
          params: { ratio: paramsOf(shot).ratio, modelId: paramsOf(shot).modelId },
        })
        if (!created) return
        await patchShot(created.id, { refAssetId: assetId, refShotId: '' })
        await generateShot(created.id)
      }

      /**
       * 把本节点接成右侧的视频节点，首帧自动引用本节点。
       * @param shot - 来源节点。
       */
      async function videoFromShot(shot) {
        var created = await createNodeAt('video', shot.x + NODE_WIDTH + 80, shot.y, {
          prompt: shot.prompt,
          text: shot.text,
          refShotId: shot.id,
        })
        if (created) toast('已创建视频节点：本节点作为首帧参考，确认参数后点「生成视频」')
      }

      /**
       * 修图工具入口：这些能力依赖第三方修图服务，未接入前列出并说明。
       * @param event - 触发按钮的点击事件，用来定位菜单。
       */
      function openRetouchMenu(event) {
        var menu = q('menu')
        menu.textContent = ''
        menu.appendChild(el('div', 'group-title', 'AI 修图'))
        ;['消除笔', '裁剪与旋转', '标注', '宫格切分', '多图融合', '智能多尺寸', '智能打光', '图片调色'].forEach(function (label) {
          menuItem(menu, label, function () {
            toast('「' + label + '」需要接入对应修图服务后才能使用')
          }, { tail: '待接入', pending: true })
        })
        var rect = q('viewport').getBoundingClientRect()
        placeMenu(menu, event.clientX - rect.left, event.clientY - rect.top)
      }

      function menuItem(menu, label, action, options) {
        var opts = options || {}
        var button = el('button', opts.danger ? 'danger' : '', label)
        button.type = 'button'
        if (opts.tail) {
          button.appendChild(el('span', 'tail', opts.tail))
          if (opts.pending) button.className = 'pending'
        }
        button.addEventListener('click', function () {
          closeMenu()
          action()
        })
        menu.appendChild(button)
        return button
      }

      function openMenu(x, y, shot) {
        var menu = q('menu')
        menu.textContent = ''
        if (shot) {
          var type = typeOf(shot)
          if (type === 'image') {
            menuItem(menu, shot.assetIds.length ? '再生成一张' : '生成画面', function () { generateShot(shot.id) })
          }
          if (type === 'video') {
            menuItem(menu, shot.assetIds.length ? '再生成一条视频' : '生成视频', function () { generateShot(shot.id) })
          }
          menuItem(menu, '复制节点', function () { duplicateShot(shot.id) })
          if (type === 'image' && shot.assetIds.length) {
            menuItem(menu, '以当前画面为参考重生一张', function () {
              patchShot(shot.id, { refAssetId: mediaAsset(shot), refShotId: '' }).then(function () {
                generateShot(shot.id)
              })
            })
            menuItem(menu, '查看大图', function () { openPreview(mediaAsset(shot), nodeName(shot)) })
          }
          if ((type === 'video' || type === 'audio') && shot.assetIds.length) {
            menuItem(menu, '播放', function () {
              openPreview(mediaAsset(shot), nodeName(shot), type === 'video' ? 'video' : 'audio')
            })
          }
          if (shot.refShotId || shot.refAssetId || shot.refAssetIds.length) {
            menuItem(menu, '取消参考关系', function () {
              patchShot(shot.id, { refShotId: '', refAssetId: '', refAssetIds: [] }).then(function () { renderNodes() })
            })
          }
          if (state.selected.length > 1) {
            menu.appendChild(el('div', 'group-title', '对齐选中 ' + state.selected.length + ' 个'))
            menuItem(menu, '左对齐', function () { alignSelection('left') })
            menuItem(menu, '水平居中', function () { alignSelection('centerX') })
            menuItem(menu, '右对齐', function () { alignSelection('right') })
            menuItem(menu, '顶对齐', function () { alignSelection('top') })
            menuItem(menu, '垂直居中', function () { alignSelection('centerY') })
            menuItem(menu, '底对齐', function () { alignSelection('bottom') })
            menuItem(menu, '水平等距', function () { alignSelection('spreadX') })
            menuItem(menu, '垂直等距', function () { alignSelection('spreadY') })
          }
          menuItem(menu, '删除节点', function () { deleteShots([shot.id]) }, { danger: true })
        } else {
          menuItem(menu, '新建节点…', function () { openNewMenu(x, y, null, '') })
          menuItem(menu, '从资产库插入', function () { openPicker(state.pickerKind) })
          menuItem(menu, '本地上传', function () { pickFile() })
          menuItem(menu, '自动整理', autoLayout)
          menuItem(menu, '导出分镜清单', exportStoryboard)
          menuItem(menu, '导出成片（mp4）', exportFilm)
          menuItem(menu, '适应画布', fitView)
          menuItem(menu, '全选节点', function () {
            state.selected = state.shots.map(function (row) { return row.id })
            renderSelection()
          })
        }
        placeMenu(menu, x, y)
      }

      /**
       * 新建节点菜单：既用于画布空白处，也用于节点左右两侧的接续按钮。
       * @param x - 菜单在视口内的横坐标。
       * @param y - 菜单在视口内的纵坐标。
       * @param anchor - 接续来源节点；为 null 时按单击位置落点。
       * @param side - 接续方向：right 表示新节点引用 anchor，left 表示 anchor 引用新节点。
       */
      function openNewMenu(x, y, anchor, side) {
        var menu = q('newMenu')
        menu.textContent = ''
        NEW_MENU.forEach(function (group) {
          menu.appendChild(el('div', 'group-title', group.title))
          if (group.items) {
            group.items.forEach(function (type) {
              menuItem(menu, TYPE_INFO[type].label, function () { createFromMenu(type, x, y, anchor, side) })
            })
          }
          if (group.pending) {
            group.pending.forEach(function (entry) {
              menuItem(menu, entry[0], function () {
                toast(entry[1] + '，先记录下来，等模型接入后再补')
              }, { tail: '待接入', pending: true })
            })
          }
        })
        menu.appendChild(el('div', 'group-title', '素材'))
        menuItem(menu, '从资产库选择', function () { openPicker('image') })
        menuItem(menu, '本地上传', function () { pickFile() })
        placeMenu(menu, x, y)
      }

      /** 菜单选型后按落点或接续关系创建节点。 */
      function createFromMenu(type, menuX, menuY, anchor, side) {
        if (!state.project) {
          toast('请先新建项目', true)
          return
        }
        if (anchor && side === 'right') {
          return createNodeAt(type, anchor.x + NODE_WIDTH + 80, anchor.y, { refShotId: anchor.id })
        }
        if (anchor && side === 'left') {
          return createNodeAt(type, anchor.x - NODE_WIDTH - 80, anchor.y, { linkUpstream: anchor.id })
        }
        var point = toWorld(q('viewport').getBoundingClientRect().left + menuX, q('viewport').getBoundingClientRect().top + menuY)
        return createNodeAt(type, point.x, point.y, {})
      }
      /* ---------- 数据操作 ---------- */

      async function refreshProjects() {
        try {
          var payload = await api('/canvas-api/projects')
          state.projects = payload.items || []
          renderProjectSelect()
        } catch (error) {
          toast(error.message, true)
        }
      }

      async function openProject(id) {
        try {
          var bundle = await api('/canvas-api/project?id=' + encodeURIComponent(id))
          state.project = bundle.project
          state.shots = bundle.shots.map(normalizeShot)
          state.capability = bundle.capability
          state.selected = state.selected.filter(function (selectedId) {
            return state.shots.some(function (shot) { return shot.id === selectedId })
          })
          renderCapability()
          renderProjectSelect()
          renderNodes()
          renderEmpty()
          renderComposer()
          autoFit(bundle.project.id)
          schedulePolling()
        } catch (error) {
          toast(error.message, true)
        }
      }

      function autoFit(projectId) {
        if (state.fitted[projectId] || !state.shots.length) return
        state.fitted[projectId] = true
        fitView()
      }

      function renderEmpty() {
        var empty = q('emptyState')
        if (state.project && state.shots.length > 0) {
          empty.hidden = true
          return
        }
        empty.hidden = false
        empty.textContent = state.project
          ? '这张画布还没有节点。点「＋ 新建节点」，或在空白处双击。'
          : '还没有项目。点「新建项目」开始一张视频创作画布。'
      }

      async function askTitle(title, value) {
        return new Promise(function (resolve) {
          var modal = q('titleModal')
          var input = q('titleInput')
          q('titleModalTitle').textContent = title
          input.value = value || ''
          modal.hidden = false
          input.focus()
          input.select()
          function finish(result) {
            modal.hidden = true
            q('titleOk').removeEventListener('click', accept)
            q('titleCancel').removeEventListener('click', cancel)
            input.removeEventListener('keydown', key)
            resolve(result)
          }
          function accept() { finish(input.value.trim() || null) }
          function cancel() { finish(null) }
          function key(event) {
            if (event.key === 'Enter') {
              event.preventDefault()
              accept()
            } else if (event.key === 'Escape') {
              cancel()
            }
          }
          q('titleOk').addEventListener('click', accept)
          q('titleCancel').addEventListener('click', cancel)
          input.addEventListener('keydown', key)
        })
      }

      async function createProject() {
        var title = await askTitle('新建项目名称', '新视频项目')
        if (title === null) return
        try {
          var payload = await api('/canvas-api/projects', { method: 'POST', body: JSON.stringify({ title: title }) })
          await refreshProjects()
          await openProject(payload.project.id)
          toast('项目已创建，双击空白或点「＋ 新建节点」开始')
        } catch (error) {
          toast(error.message, true)
        }
      }

      function firstSizeId() {
        var sizes = capabilitySizes()
        return sizes.length ? sizes[0].id : ''
      }

      /** 各类型节点的初始参数；与服务端默认值保持一致。 */
      function initialParams(type, overrides) {
        var base = {
          ratio: type === 'image' ? 'auto' : '16:9',
          resolution: type === 'image' ? '' : '1080P',
          count: 1,
          modelId: '',
          videoModelId: '',
          mentions: [],
        }
        return Object.assign(base, overrides || {})
      }

      /**
       * 新建节点并落到画布上。
       * @param type - 节点类型。
       * @param x - 世界坐标横坐标。
       * @param y - 世界坐标纵坐标。
       * @param options - 初始提示词、文本、参数与参考关系。
       * @returns 新节点；失败时为 null。
       */
      async function createNodeAt(type, x, y, options) {
        if (!state.project) {
          toast('请先新建项目', true)
          return null
        }
        var opts = options || {}
        try {
          var payload = await api('/canvas-api/shots', {
            method: 'POST',
            body: JSON.stringify({
              projectId: state.project.id,
              type: type,
              x: Math.round(x),
              y: Math.round(y),
              prompt: opts.prompt || '',
              text: opts.text || '',
              size: type === 'image' ? firstSizeId() : '',
              duration: opts.duration || (type === 'video' ? 6 : type === 'audio' ? 5 : 3),
              params: initialParams(type, opts.params),
              refShotId: opts.refShotId || '',
              refAssetIds: opts.refAssetIds || [],
            }),
          })
          var shot = normalizeShot(payload.shot)
          state.shots.push(shot)
          state.selected = [shot.id]
          if (opts.linkUpstream) await patchShot(opts.linkUpstream, { refShotId: shot.id })
          renderNodes()
          renderEmpty()
          renderComposer()
          refreshProjects()
          return shot
        } catch (error) {
          toast(error.message, true)
          return null
        }
      }

      function addShotAtRight() {
        var rect = q('viewport').getBoundingClientRect()
        openNewMenu(rect.width / 2 - 90, 76, null, '')
      }

      async function generateShot(id) {
        try {
          var payload = await api('/canvas-api/shots/generate', { method: 'POST', body: JSON.stringify({ id: id }) })
          var shot = shotById(id)
          if (shot) Object.assign(shot, payload.shot)
          renderNodes()
          schedulePolling()
          return true
        } catch (error) {
          toast(error.message, true)
          return false
        }
      }

      async function generateSelected() {
        var ids = state.selected.length ? state.selected.slice() : state.shots.map(function (row) { return row.id })
        var queued = 0
        for (var index = 0; index < ids.length; index += 1) {
          var shot = shotById(ids[index])
          if (!shot || !isGenerative(shot) || !shot.prompt.trim() || shot.status === 'generating') continue
          if (await generateShot(shot.id)) queued += 1
        }
        toast(queued ? '已排队 ' + queued + ' 个图片或视频节点' : '没有可生成的节点（缺提示词、不是图片或视频节点，或正在生成中）')
      }

      async function generateAll() {
        if (!state.project) return
        try {
          var payload = await api('/canvas-api/projects/generate', {
            method: 'POST',
            body: JSON.stringify({ id: state.project.id }),
          })
          var extra = payload.result.deferred ? '（含 ' + payload.result.deferred + ' 个等待参考镜头完成）' : ''
          toast('已排队 ' + payload.result.queued + ' 个节点，跳过 ' + payload.result.skipped + ' 个' + extra)
          await openProject(state.project.id)
        } catch (error) {
          toast(error.message, true)
        }
      }

      async function cancelShot(id) {
        try {
          var payload = await api('/canvas-api/shots/cancel', { method: 'POST', body: JSON.stringify({ id: id }) })
          var shot = shotById(id)
          if (shot) Object.assign(shot, payload.shot)
          renderNodes()
          schedulePolling()
          toast('已取消本次生成')
        } catch (error) {
          toast(error.message, true)
        }
      }

      async function duplicateShot(id) {
        try {
          var payload = await api('/canvas-api/shots/duplicate', { method: 'POST', body: JSON.stringify({ id: id }) })
          state.shots.push(normalizeShot(payload.shot))
          state.selected = [payload.shot.id]
          renderNodes()
          renderEmpty()
          refreshProjects()
        } catch (error) {
          toast(error.message, true)
        }
      }

      async function deleteShots(ids) {
        if (!ids.length) return
        if (!window.confirm('删除选中的 ' + ids.length + ' 个节点？')) return
        try {
          for (var index = 0; index < ids.length; index += 1) {
            await api('/canvas-api/shots?id=' + encodeURIComponent(ids[index]), { method: 'DELETE' })
          }
          state.shots = state.shots.filter(function (shot) { return ids.indexOf(shot.id) < 0 })
          state.selected = []
          renderNodes()
          renderEmpty()
          renderComposer()
          refreshProjects()
        } catch (error) {
          toast(error.message, true)
        }
      }

      async function autoLayout() {
        if (!state.shots.length) return
        var perRow = 4
        var rows = Math.ceil(state.shots.length / perRow)
        var rowTops = []
        var cursor = 60
        for (var row = 0; row < rows; row += 1) {
          rowTops.push(cursor)
          var tallest = 0
          for (var index = row * perRow; index < Math.min((row + 1) * perRow, state.shots.length); index += 1) {
            tallest = Math.max(tallest, nodeHeight(state.shots[index]))
          }
          cursor += tallest + 48
        }
        var items = state.shots.map(function (shot, position) {
          var rowIndex = Math.floor(position / perRow)
          var col = position % perRow
          var order = rowIndex % 2 === 0 ? col : perRow - 1 - col
          return { id: shot.id, x: 60 + order * (NODE_WIDTH + 48), y: rowTops[rowIndex] }
        })
        try {
          var payload = await api('/canvas-api/shots/positions', { method: 'POST', body: JSON.stringify({ items: items }) })
          var byId = {}
          payload.shots.forEach(function (shot) { byId[shot.id] = shot })
          state.shots = state.shots.map(function (shot) { return byId[shot.id] || shot })
          renderNodes()
          fitView()
        } catch (error) {
          toast(error.message, true)
        }
      }

      var ALIGN_LABEL = {
        left: '左对齐',
        centerX: '水平居中',
        right: '右对齐',
        top: '顶对齐',
        centerY: '垂直居中',
        bottom: '底对齐',
        spreadX: '水平等距',
        spreadY: '垂直等距',
      }

      /**
       * 把选中的多个节点按边或中心对齐，或把它们等距分布。
       * @param mode - left / centerX / right / top / centerY / bottom / spreadX / spreadY。
       */
      async function alignSelection(mode) {
        var rows = state.selected.map(shotById).filter(Boolean)
        if (rows.length < 2) return
        var minX = Math.min.apply(null, rows.map(function (row) { return row.x }))
        var maxX = Math.max.apply(null, rows.map(function (row) { return row.x + NODE_WIDTH }))
        var minY = Math.min.apply(null, rows.map(function (row) { return row.y }))
        var maxY = Math.max.apply(null, rows.map(function (row) { return row.y + nodeHeight(row) }))
        var items = rows.map(function (row) {
          var x = row.x
          var y = row.y
          if (mode === 'left') x = minX
          else if (mode === 'centerX') x = (minX + maxX) / 2 - NODE_WIDTH / 2
          else if (mode === 'right') x = maxX - NODE_WIDTH
          else if (mode === 'top') y = minY
          else if (mode === 'centerY') y = (minY + maxY) / 2 - nodeHeight(row) / 2
          else if (mode === 'bottom') y = maxY - nodeHeight(row)
          return { id: row.id, x: Math.round(x), y: Math.round(y) }
        })
        if (mode === 'spreadX' || mode === 'spreadY') spreadItems(items, mode)
        try {
          var payload = await api('/canvas-api/shots/positions', { method: 'POST', body: JSON.stringify({ items: items }) })
          var byId = {}
          payload.shots.forEach(function (row) { byId[row.id] = row })
          state.shots = state.shots.map(function (row) { return byId[row.id] || row })
          renderNodes()
          toast('已按「' + ALIGN_LABEL[mode] + '」调整 ' + items.length + ' 个节点')
        } catch (error) {
          toast(error.message, true)
        }
      }

      /**
       * 等距分布：首尾节点保持不动，中间节点平均分配剩余间隙。
       * @param items - 待调整的坐标项，函数直接原地改写。
       * @param mode - spreadX 按横轴、spreadY 按纵轴分布。
       */
      function spreadItems(items, mode) {
        var horizontal = mode === 'spreadX'
        var order = items.slice().sort(function (a, b) { return horizontal ? a.x - b.x : a.y - b.y })
        var first = order[0]
        var last = order[order.length - 1]
        var span = horizontal
          ? last.x + NODE_WIDTH - first.x
          : last.y + nodeHeight(shotById(last.id)) - first.y
        var used = 0
        order.forEach(function (item) {
          used += horizontal ? NODE_WIDTH : nodeHeight(shotById(item.id))
        })
        var gap = (span - used) / (order.length - 1)
        var cursor = horizontal ? first.x : first.y
        order.forEach(function (item) {
          if (horizontal) {
            item.x = Math.round(cursor)
            cursor += NODE_WIDTH + gap
          } else {
            item.y = Math.round(cursor)
            cursor += nodeHeight(shotById(item.id)) + gap
          }
        })
      }

      /* ---------- 分镜导出 ---------- */

      /** 把当前画布按序号导出为 Markdown 分镜表并下载。 */
      function exportStoryboard() {
        if (!state.project || !state.shots.length) {
          toast('这张画布还没有节点', true)
          return
        }
        var lines = [
          '# ' + state.project.title,
          '',
          '| # | 类型 | 提示词 | 台词 / 正文 | 时长 | 参考 | 素材 | 状态 |',
          '| --- | --- | --- | --- | --- | --- | --- | --- |',
        ]
        state.shots.slice().sort(function (a, b) { return a.seq - b.seq }).forEach(function (shot) {
          var refs = []
          if (shot.refShotId) {
            var source = shotById(shot.refShotId)
            refs.push('参考 ' + (source ? nodeName(source) : '已删除节点'))
          }
          if (shot.refAssetId) refs.push('以本图为参考')
          if (shot.refAssetIds && shot.refAssetIds.length) refs.push('@ 素材 ' + shot.refAssetIds.length + ' 个')
          var timed = typeOf(shot) === 'video' || typeOf(shot) === 'audio'
          lines.push('| ' + [
            shot.seq,
            TYPE_INFO[typeOf(shot)].label,
            markdownCell(shot.prompt),
            markdownCell(shot.text),
            timed ? shot.duration + 's' : '-',
            markdownCell(refs.join('、')),
            shot.assetIds.length,
            STATUS_TEXT[shot.status] || shot.status,
          ].join(' | ') + ' |')
        })
        downloadText(lines.join('\\n'), safeFileName(state.project.title) + '-分镜.md')
      }

      /** 表格单元格文本：竖线转义、换行转 br 标签，避免破坏 Markdown 表格。 */
      function markdownCell(text) {
        return String(text || '').replace(/\\|/g, '\\\\|').replace(/\\r?\\n/g, '<br>')
      }

      /** 去掉文件名里不能落盘或不该出现的字符。 */
      function safeFileName(title) {
        return String(title || '未命名项目').replace(/[\\\\/:*?"<>|]/g, '-').trim() || '未命名项目'
      }

      /**
       * 用 Blob 下载文本文件。
       * @param text - 文件内容。
       * @param filename - 下载后的文件名。
       */
      function downloadText(text, filename) {
        var blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
        var url = URL.createObjectURL(blob)
        var link = document.createElement('a')
        link.href = url
        link.download = filename
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        window.setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
        toast('已导出 ' + filename)
      }

      /* ---------- 素材库、本地上传与预览 ---------- */

      function openPicker(kind) {
        if (!state.project) {
          toast('请先新建项目', true)
          return
        }
        state.pickerKind = kind || 'image'
        renderPickerTabs()
        q('pickerModal').hidden = false
        q('pickerHint').textContent = ''
        loadPicker('')
      }

      function renderPickerTabs() {
        var buttons = q('pickerTabs').querySelectorAll('button')
        Array.prototype.forEach.call(buttons, function (button) {
          button.classList.toggle('on', button.dataset.kind === state.pickerKind)
        })
      }

      async function loadPicker(keyword) {
        var grid = q('pickerGrid')
        grid.textContent = ''
        try {
          var params = new URLSearchParams({ kind: state.pickerKind, limit: '60' })
          if (keyword) params.set('query', keyword)
          var payload = await api('/studio-api/assets?' + params.toString())
          var items = payload.items || []
          if (!items.length) {
            q('pickerHint').textContent = '素材库里还没有' + (state.pickerKind === 'image' ? '图片' : state.pickerKind === 'video' ? '视频' : '音频') + '，先用「本地上传」放一个进来'
            return
          }
          items.forEach(function (asset) {
            var card = el('div', 'card')
            if (state.pickerKind === 'image') {
              var image = el('img')
              image.src = asset.url
              image.alt = asset.title || '素材'
              image.loading = 'lazy'
              card.appendChild(image)
            } else {
              card.appendChild(el('div', 'kind', state.pickerKind === 'video' ? '视频' : '音频'))
            }
            card.appendChild(el('span', '', asset.prompt || asset.title || '未命名'))
            card.addEventListener('click', function () { insertAsset(asset.id) })
            grid.appendChild(card)
          })
        } catch (error) {
          q('pickerHint').textContent = error.message
        }
      }

      async function insertAsset(assetId) {
        var rect = q('viewport').getBoundingClientRect()
        var point = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
        try {
          var payload = await api('/canvas-api/shots/from-asset', {
            method: 'POST',
            body: JSON.stringify({
              projectId: state.project.id,
              assetId: assetId,
              x: Math.round(point.x - NODE_WIDTH / 2),
              y: Math.round(point.y - 80),
            }),
          })
          state.shots.push(normalizeShot(payload.shot))
          state.selected = [payload.shot.id]
          q('pickerModal').hidden = true
          renderNodes()
          renderEmpty()
          refreshProjects()
        } catch (error) {
          toast(error.message, true)
        }
      }

      function pickFile() {
        if (!state.project) {
          toast('请先新建项目', true)
          return
        }
        q('fileInput').value = ''
        q('fileInput').click()
      }

      function readBase64(file) {
        return new Promise(function (resolve, reject) {
          var reader = new FileReader()
          reader.onload = function () {
            var result = String(reader.result || '')
            var mark = result.indexOf(',')
            resolve(mark >= 0 ? result.slice(mark + 1) : result)
          }
          reader.onerror = function () { reject(new Error('读取本地文件失败')) }
          reader.readAsDataURL(file)
        })
      }

      async function uploadFile(file) {
        var rect = q('viewport').getBoundingClientRect()
        var point = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
        try {
          var contentBase64 = await readBase64(file)
          var payload = await api('/canvas-api/shots/upload', {
            method: 'POST',
            body: JSON.stringify({
              projectId: state.project.id,
              filename: file.name,
              contentBase64: contentBase64,
              x: Math.round(point.x - NODE_WIDTH / 2),
              y: Math.round(point.y - 80),
            }),
          })
          state.shots.push(normalizeShot(payload.shot))
          state.selected = [payload.shot.id]
          renderNodes()
          renderEmpty()
          renderComposer()
          refreshProjects()
          toast('已上传「' + file.name + '」')
        } catch (error) {
          toast(error.message, true)
        }
      }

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
          for (var index = 0; index < state.plan.shots.length; index += 1) {
            var shot = state.plan.shots[index]
            var node = await createNodeAt(shot.type, origin.x + index * (NODE_WIDTH + 80), origin.y, {
              prompt: shot.prompt,
              duration: shot.duration,
              refShotId: shot.ref ? created[shot.ref - 1] : '',
            })
            if (node) created.push(node.id)
          }
          if (created.length === 0) {
            toast('没有创建出节点', true)
            return
          }
          closePlan()
          state.plan.shots = []
          toast('已创建 ' + created.length + ' 个镜头')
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

      /* ---------- 成片导出 ---------- */

      /**
       * 把有素材的图片与视频镜头按序号拼成一条成片，完成后直接预览。
       * 拼接在服务端进行，期间只发一次请求，避免重复触发。
       */
      async function exportFilm() {
        if (!state.project) {
          toast('请先新建画布', true)
          return
        }
        if (state.rendering) {
          toast('成片正在拼接，请稍候')
          return
        }
        state.rendering = true
        toast('正在拼接成片，镜头多时需要几分钟…')
        try {
          var payload = await api('/canvas-api/render', {
            method: 'POST',
            body: JSON.stringify({ id: state.project.id }),
          })
          toast('成片已存入素材库')
          openPreview(payload.asset.id, '成片', 'video')
        } catch (error) {
          toast(error.message, true)
        } finally {
          state.rendering = false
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

      /* ---------- 轮询：生成中节点的结果回流 ---------- */

      function schedulePolling() {
        var generating = state.shots.some(function (shot) { return shot.status === 'generating' })
        if (generating && !state.pollTimer) {
          state.pollTimer = window.setInterval(pollProject, 1800)
        }
        if (!generating && state.pollTimer) {
          window.clearInterval(state.pollTimer)
          state.pollTimer = 0
        }
      }

      async function pollProject() {
        if (!state.project) return
        // 拖动中的坐标还没提交，此时套用服务端坐标会把节点弹回原位。
        if (state.dragging) return
        try {
          var bundle = await api('/canvas-api/project?id=' + encodeURIComponent(state.project.id))
          state.pollFails = 0
          state.shots = bundle.shots.map(normalizeShot)
          state.capability = bundle.capability
          renderCapability()
          var editing = document.activeElement
          var typing = editing && (editing.tagName === 'TEXTAREA' || editing.tagName === 'INPUT')
          if (typing) syncNodes()
          else renderNodes()
          if (!bundle.shots.some(function (shot) { return shot.status === 'generating' })) {
            window.clearInterval(state.pollTimer)
            state.pollTimer = 0
            refreshProjects()
          }
        } catch (error) {
          // 单次失败不能让结果回流永久停摆，连续失败才停并明确告知。
          state.pollFails = (state.pollFails || 0) + 1
          if (state.pollFails >= 3) {
            window.clearInterval(state.pollTimer)
            state.pollTimer = 0
            toast('刷新生成状态失败：' + error.message, true)
          }
        }
      }

      /**
       * 原地同步一个节点的渲染结果，保留用户正在输入的焦点。
       *
       * 状态变化时重建媒体区（进度遮罩、翻页、成品图）、错误文案与操作区，
       * 状态未变时只补迟到的成品图，避免视频反复重载。
       * @param shot - 最新的节点数据。
       */
      function syncNode(shot) {
        var node = document.querySelector('.node[data-id="' + shot.id + '"]')
        if (!node) return
        var type = typeOf(shot)
        var badge = node.querySelector('.badge')
        if (badge) {
          badge.className = 'badge ' + STATUS_CLASS[shot.status]
          badge.textContent = STATUS_TEXT[shot.status] || shot.status
        }
        if (node.dataset.status !== shot.status) {
          node.dataset.status = shot.status
          var media = node.querySelector('.node-media')
          if (media && media.parentNode) media.parentNode.replaceChild(buildMedia(shot, type), media)
          var actions = node.querySelector('.node-actions')
          if (actions) actions.parentNode.replaceChild(buildActions(shot, type), actions)
          var error = node.querySelector('.node-error')
          var body = node.querySelector('.node-body')
          if (shot.error) {
            if (error) error.textContent = shot.error
            else if (body) {
              // 操作区刚被替换过，这里必须重新查询，否则 insertBefore 找不到参考节点。
              var anchor = body.querySelector('.node-actions')
              var box = el('div', 'node-error', shot.error)
              if (anchor) body.insertBefore(box, anchor)
              else body.appendChild(box)
            }
          } else if (error) {
            error.parentNode.removeChild(error)
          }
          return
        }
        var media = node.querySelector('.node-media')
        var assetId = mediaAsset(shot)
        if (media && assetId && !media.querySelector('img') && !media.querySelector('video')) {
          media.textContent = ''
          var image = el('img')
          image.src = assetUrl(assetId)
          image.addEventListener('dblclick', function () { openPreview(assetId, nodeName(shot)) })
          media.appendChild(image)
        }
      }

      function syncNodes() {
        state.shots.forEach(syncNode)
        measureNodes()
        renderLinks()
        renderDrawer()
      }

      /* ---------- 分镜条与任务面板 ---------- */

      /** 按镜头序号排序的镜头副本，序号相同时保持创建顺序。 */
      function orderedShots() {
        return state.shots.slice().sort(function (left, right) {
          if (left.seq !== right.seq) return left.seq - right.seq
          return left.createdAt - right.createdAt
        })
      }

      /** 分镜卡上的一句话说明：优先台词，其次提示词。 */
      function shotLine(shot) {
        var line = String(shot.text || shot.prompt || '').split('\\n')[0].trim()
        return line || '未填写内容'
      }

      function setDrawer(open) {
        q('drawer').hidden = !open
        q('toggleDrawer').classList.toggle('on', open)
        if (open) renderDrawer()
      }

      function setDrawerPane(pane) {
        state.drawerPane = pane === 'tasks' ? 'tasks' : 'storyboard'
        q('storyboardPane').hidden = state.drawerPane !== 'storyboard'
        q('tasksPane').hidden = state.drawerPane !== 'tasks'
        Array.prototype.forEach.call(q('drawerTabs').querySelectorAll('button'), function (button) {
          button.classList.toggle('on', button.dataset.pane === state.drawerPane)
        })
        renderDrawer()
      }

      function renderDrawer() {
        if (q('drawer').hidden) return
        if (state.drawerPane === 'tasks') renderTasks()
        else renderStoryboard()
      }

      /** 按 seq 排列镜头卡：点击定位，上下箭头或拖拽调整镜头顺序。 */
      function renderStoryboard() {
        var host = q('storyboardStrip')
        host.textContent = ''
        var items = orderedShots()
        if (!items.length) {
          host.appendChild(el('div', 'empty-note', '还没有镜头。在画布上双击或点「＋ 新建节点」开始第一个镜头。'))
          return
        }
        items.forEach(function (shot, index) {
          var type = typeOf(shot)
          var info = TYPE_INFO[type] || TYPE_INFO.image
          var card = el('div', 'strip-card' + (isSelected(shot.id) ? ' on' : ''))
          card.dataset.id = shot.id
          card.draggable = true
          card.appendChild(el('span', 'strip-seq', ('0' + (index + 1)).slice(-2)))
          var thumb = el('div', 'strip-thumb')
          var assetId = mediaAsset(shot)
          if (assetId && type !== 'audio') {
            var image = el('img')
            image.src = assetUrl(assetId)
            image.alt = shotLine(shot)
            image.loading = 'lazy'
            thumb.appendChild(image)
          } else {
            thumb.appendChild(el('span', 'type-chip ' + type, info.short))
          }
          card.appendChild(thumb)
          var main = el('div', 'strip-main')
          main.appendChild(el('div', 'strip-title', shotLine(shot)))
          var bits = [info.label]
          if (type === 'video') bits.push((shot.duration || 6) + 's')
          bits.push(STATUS_TEXT[shot.status] || shot.status)
          main.appendChild(el('div', 'strip-sub', bits.join(' · ')))
          card.appendChild(main)
          var actions = el('div', 'strip-actions')
          actions.appendChild(orderButton(shot.id, index, items.length, -1, '↑', '上移'))
          actions.appendChild(orderButton(shot.id, index, items.length, 1, '↓', '下移'))
          card.appendChild(actions)
          card.addEventListener('click', function () {
            selectOnly(shot.id)
            renderDrawer()
          })
          card.addEventListener('dragstart', function (event) {
            state.dragShotId = shot.id
            card.classList.add('dragging')
            if (event.dataTransfer) {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', shot.id)
            }
          })
          card.addEventListener('dragend', function () {
            state.dragShotId = ''
            card.classList.remove('dragging')
          })
          card.addEventListener('dragover', function (event) {
            if (!state.dragShotId || state.dragShotId === shot.id) return
            event.preventDefault()
            card.classList.add('drop')
          })
          card.addEventListener('dragleave', function () { card.classList.remove('drop') })
          card.addEventListener('drop', function (event) {
            event.preventDefault()
            card.classList.remove('drop')
            moveShotBefore(state.dragShotId, shot.id)
          })
          host.appendChild(card)
        })
      }

      function orderButton(id, index, total, delta, label, title) {
        var button = el('button', '', label)
        button.type = 'button'
        button.title = title
        button.disabled = delta < 0 ? index === 0 : index === total - 1
        button.addEventListener('click', function (event) {
          event.stopPropagation()
          moveShotBy(id, delta)
        })
        return button
      }

      /** 把 movedId 插到 targetId 之前，再提交新的镜头顺序。 */
      function moveShotBefore(movedId, targetId) {
        if (!movedId || movedId === targetId) return
        var items = orderedShots()
        var from = -1
        var to = -1
        items.forEach(function (shot, index) {
          if (shot.id === movedId) from = index
          if (shot.id === targetId) to = index
        })
        if (from < 0 || to < 0) return
        var moved = items.splice(from, 1)[0]
        items.splice(to, 0, moved)
        commitOrder(items)
      }

      function moveShotBy(id, delta) {
        var items = orderedShots()
        var index = -1
        items.forEach(function (shot, position) { if (shot.id === id) index = position })
        var next = index + delta
        if (index < 0 || next < 0 || next >= items.length) return
        var moved = items.splice(index, 1)[0]
        items.splice(next, 0, moved)
        commitOrder(items)
      }

      /**
       * 本地先按新顺序改写 seq 并重绘，再逐个提交；失败时重新拉取服务端顺序。
       * @param items - 已按目标顺序排好的镜头。
       */
      async function commitOrder(items) {
        items.forEach(function (shot, index) { shot.seq = index + 1 })
        renderDrawer()
        try {
          for (var index = 0; index < items.length; index += 1) {
            await api('/canvas-api/shots/update', {
              method: 'POST',
              body: JSON.stringify({ id: items[index].id, seq: items[index].seq }),
            })
          }
          toast('已更新镜头顺序')
        } catch (error) {
          toast(error.message, true)
          if (state.project) await openProject(state.project.id)
        }
      }

      /** 任务面板只列进行中与失败的任务，其他状态留在节点上看。 */
      function renderTasks() {
        var host = q('taskList')
        host.textContent = ''
        var generating = state.shots.filter(function (shot) { return shot.status === 'generating' })
        var failed = state.shots.filter(function (shot) { return shot.status === 'failed' })
        q('taskSummary').textContent = generating.length || failed.length
          ? generating.length + ' 个生成中 · ' + failed.length + ' 个失败'
          : '当前没有进行中的生成任务'
        var items = generating.concat(failed).sort(function (left, right) { return left.seq - right.seq })
        if (!items.length) {
          host.appendChild(el('div', 'empty-note', '生成任务会出现在这里，可以取消或重试。'))
          return
        }
        items.forEach(function (shot) {
          var row = el('div', 'task-row')
          row.dataset.id = shot.id
          row.appendChild(el('span', 'dot ' + shot.status))
          var main = el('div', 'strip-main')
          main.appendChild(el('div', 'strip-title', nodeName(shot) + ' · ' + shotLine(shot)))
          main.appendChild(el('div', 'strip-sub' + (shot.error ? ' errored' : ''), shot.error || (STATUS_TEXT[shot.status] || shot.status)))
          row.appendChild(main)
          var actions = el('div', 'strip-actions')
          var locate = el('button', '', '定位')
          locate.type = 'button'
          locate.addEventListener('click', function () {
            selectOnly(shot.id)
            renderDrawer()
          })
          actions.appendChild(locate)
          if (shot.status === 'generating') {
            var cancel = el('button', '', '取消')
            cancel.type = 'button'
            cancel.addEventListener('click', function () { cancelShot(shot.id) })
            actions.appendChild(cancel)
          } else {
            var retry = el('button', '', '重试')
            retry.type = 'button'
            retry.addEventListener('click', function () { generateShot(shot.id) })
            actions.appendChild(retry)
          }
          row.appendChild(actions)
          host.appendChild(row)
        })
      }

      /* ---------- 底部提示词条 ---------- */

      function composerSummary() {
        var type = state.composer.type
        var ratio = state.composer.ratio === 'auto' ? '自适应' : state.composer.ratio
        if (type === 'image') return ratio + ' · ' + state.composer.count + ' 张'
        if (type === 'video') {
          var durations = videoDurations(null)
          var resolutions = videoResolutions(null)
          var profile = videoProfileOf(null)
          return (profile ? profile.model + ' · ' : '') + (resolutions[resolutions.length - 1] || '1080P') + ' · ' + (durations[0] || 6) + 's'
        }
        if (type === 'audio') return '待接入配音'
        return '文本节点'
      }

      function renderComposer() {
        var chips = q('composerChips')
        chips.textContent = ''
        state.composer.mentions.forEach(function (id) {
          var shot = shotById(id)
          var chip = el('button', 'chip on', shot ? '@' + nodeName(shot) : '@已删除节点')
          chip.type = 'button'
          chip.title = '点击移除引用'
          chip.addEventListener('click', function (event) {
            event.stopPropagation()
            dropMention(id)
          })
          chips.appendChild(chip)
        })
        var upload = el('button', 'chip', '＋ 上传素材')
        upload.type = 'button'
        upload.addEventListener('click', pickFile)
        chips.appendChild(upload)
        q('composerSummary').textContent = composerSummary()
        q('composerType').value = state.composer.type
        q('composerRatio').value = state.composer.ratio
        q('composerCount').value = String(state.composer.count)
      }

      /**
       * 按节点显示名解析提示词里的 @ 引用，例如「@图片1 的动作」。
       * @param text - 提示词原文。
       * @returns 按出现顺序去重的节点 id；认不出的名字忽略。
       */
      function parseMentions(text) {
        var found = []
        var pattern = /@([^@\\s]+)/g
        var match = pattern.exec(String(text || ''))
        while (match) {
          var name = match[1]
          for (var index = 0; index < state.shots.length; index += 1) {
            var shot = state.shots[index]
            if (nodeName(shot) !== name) continue
            if (found.indexOf(shot.id) < 0) found.push(shot.id)
            break
          }
          match = pattern.exec(text)
        }
        return found
      }

      /** 让引用 chip 与输入框里的 @ 文本保持一致：删词即取消引用，手打 @图片1 也算引用。 */
      function syncComposerMentions() {
        var next = parseMentions(q('composerInput').value)
        var current = state.composer.mentions
        var same = next.length === current.length && next.every(function (id, index) { return id === current[index] })
        if (same) return
        state.composer.mentions = next
        renderComposer()
      }

      /**
       * 移除一条引用，并删掉提示词里对应的 @ 名字。
       * @param id - 要取消引用的节点标识。
       */
      function dropMention(id) {
        var shot = shotById(id)
        state.composer.mentions = state.composer.mentions.filter(function (row) { return row !== id })
        if (shot) {
          var input = q('composerInput')
          var token = new RegExp('@' + nodeName(shot) + '\\\\s?', 'g')
          input.value = input.value.replace(token, '')
        }
        renderComposer()
      }

      /** @ 引用菜单：列出可以引用的节点，点选后写入提示词。 */
      function openMentionMenu() {
        var menu = q('menu')
        menu.textContent = ''
        var candidates = state.shots.filter(function (shot) {
          return shot.type !== 'note' && shot.type !== 'table'
        })
        if (!candidates.length) {
          menuItem(menu, '画布还没有可引用的节点', function () {
            toast('先在画布上建一个图片、视频或文本节点')
          }, { tail: '空', pending: true })
        }
        candidates.forEach(function (shot) {
          menuItem(menu, nodeName(shot), function () { insertMention(shot) })
        })
        var composer = q('composer').getBoundingClientRect()
        var viewRect = q('viewport').getBoundingClientRect()
        placeMenu(menu, composer.left - viewRect.left + 12, Math.max(composer.top - viewRect.top - 240, 8))
      }

      function insertMention(shot) {
        var input = q('composerInput')
        var prefix = input.value && !/\\s$/.test(input.value) ? ' ' : ''
        input.value = input.value + prefix + '@' + nodeName(shot) + ' '
        syncComposerMentions()
        input.focus()
      }

      async function sendComposer() {
        var input = q('composerInput')
        var text = input.value.trim()
        if (!text) {
          toast('先写点提示词', true)
          return
        }
        if (!state.project) {
          toast('请先新建项目', true)
          return
        }
        var type = state.composer.type
        var rect = q('viewport').getBoundingClientRect()
        var point = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 3)
        var refAssetIds = []
        var mentionIds = parseMentions(text)
        mentionIds.forEach(function (id) {
          var shot = shotById(id)
          if (!shot) return
          var assetId = shot.assetIds[shot.assetIds.length - 1] || shot.refAssetIds[0]
          if (assetId) refAssetIds.push(assetId)
        })
        var shot = await createNodeAt(type, point.x - NODE_WIDTH / 2, point.y, {
          prompt: type === 'text' ? '' : text,
          text: type === 'text' ? text : '',
          params: {
            ratio: state.composer.ratio,
            count: state.composer.count,
            resolution: type === 'image' ? '' : '1080P',
            mentions: mentionIds,
          },
          refAssetIds: refAssetIds,
          refShotId: mentionIds.length === 1 ? mentionIds[0] : '',
        })
        if (!shot) return
        input.value = ''
        state.composer.mentions = []
        renderComposer()
        if (isGenerative(shot)) {
          await generateShot(shot.id)
        } else {
          toast('已创建' + TYPE_INFO[type].label + '节点')
        }
      }

      /* ---------- 绑定 ---------- */

      function bind() {
        q('projectSelect').addEventListener('change', function (event) {
          if (event.target.value) openProject(event.target.value)
        })
        q('newProject').addEventListener('click', createProject)
        q('renameProject').addEventListener('click', async function () {
          if (!state.project) return
          var title = await askTitle('重命名项目', state.project.title)
          if (title === null) return
          try {
            var payload = await api('/canvas-api/projects/rename', {
              method: 'POST',
              body: JSON.stringify({ id: state.project.id, title: title }),
            })
            state.project = payload.project
            await refreshProjects()
          } catch (error) {
            toast(error.message, true)
          }
        })
        q('deleteProject').addEventListener('click', async function () {
          if (!state.project) return
          if (!window.confirm('删除项目「' + state.project.title + '」及其全部节点？')) return
          try {
            await api('/canvas-api/projects?id=' + encodeURIComponent(state.project.id), { method: 'DELETE' })
            state.project = null
            state.shots = []
            state.selected = []
            await refreshProjects()
            if (state.projects.length) await openProject(state.projects[0].id)
            else {
              renderNodes()
              renderEmpty()
            }
          } catch (error) {
            toast(error.message, true)
          }
        })
        q('addShot').addEventListener('click', addShotAtRight)
        q('insertAsset').addEventListener('click', function () { openPicker(state.pickerKind) })
        q('generateSelected').addEventListener('click', generateSelected)
        q('generateAll').addEventListener('click', generateAll)
        q('autoLayout').addEventListener('click', autoLayout)
        q('refreshStatus').addEventListener('click', function () {
          pollProject()
          toast('已重新拉取生成状态')
        })
        q('deleteSelected').addEventListener('click', function () { deleteShots(state.selected.slice()) })
        q('fitView').addEventListener('click', fitView)
        q('toggleDrawer').addEventListener('click', function () { setDrawer(q('drawer').hidden) })
        q('aiPlan').addEventListener('click', openPlan)
        q('planClose').addEventListener('click', closePlan)
        q('planRun').addEventListener('click', runPlan)
        q('planCreate').addEventListener('click', createPlanShots)
        q('critiqueClose').addEventListener('click', closeCritique)
        q('critiqueApply').addEventListener('click', applyCritique)
        Array.prototype.forEach.call(q('planCount').querySelectorAll('button'), function (button) {
          button.addEventListener('click', function () {
            state.plan.count = Number(button.getAttribute('data-count')) || 5
            Array.prototype.forEach.call(q('planCount').querySelectorAll('button'), function (other) {
              other.classList.toggle('on', other === button)
            })
          })
        })
        q('drawerClose').addEventListener('click', function () { setDrawer(false) })
        Array.prototype.forEach.call(q('drawerTabs').querySelectorAll('button'), function (button) {
          button.addEventListener('click', function () { setDrawerPane(button.dataset.pane) })
        })
        q('zoomIn').addEventListener('click', function () {
          var rect = q('viewport').getBoundingClientRect()
          zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1.15)
        })
        q('zoomOut').addEventListener('click', function () {
          var rect = q('viewport').getBoundingClientRect()
          zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1 / 1.15)
        })

        q('pickerClose').addEventListener('click', function () { q('pickerModal').hidden = true })
        q('previewClose').addEventListener('click', function () { q('previewModal').hidden = true })
        var pickerTimer = 0
        q('pickerSearch').addEventListener('input', function (event) {
          var keyword = event.target.value.trim()
          window.clearTimeout(pickerTimer)
          pickerTimer = window.setTimeout(function () { loadPicker(keyword) }, 300)
        })
        Array.prototype.forEach.call(q('pickerTabs').querySelectorAll('button'), function (button) {
          button.addEventListener('click', function () {
            state.pickerKind = button.dataset.kind
            renderPickerTabs()
            loadPicker(q('pickerSearch').value.trim())
          })
        })
        q('previewModal').addEventListener('click', function (event) {
          if (event.target === q('previewModal')) q('previewModal').hidden = true
        })

        q('composerType').addEventListener('change', function (event) {
          state.composer.type = event.target.value
          renderComposer()
        })
        q('composerRatio').addEventListener('change', function (event) {
          state.composer.ratio = event.target.value
          renderComposer()
        })
        q('composerCount').addEventListener('change', function (event) {
          state.composer.count = Number(event.target.value)
          renderComposer()
        })
        q('composerSend').addEventListener('click', sendComposer)
        q('composerRef').addEventListener('click', openMentionMenu)
        q('composerUpload').addEventListener('click', pickFile)
        q('composerInput').addEventListener('keydown', function (event) {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault()
            sendComposer()
          }
        })
        q('composerInput').addEventListener('input', function (event) {
          syncComposerMentions()
          if (event.target.value.slice(-1) === '@') openMentionMenu()
        })
        q('fileInput').addEventListener('change', function (event) {
          var file = event.target.files && event.target.files[0]
          if (file) uploadFile(file)
        })

        document.addEventListener('mousedown', function (event) {
          if (q('menu').hidden && q('newMenu').hidden) return
          var target = event.target
          if (q('menu').contains(target) || q('newMenu').contains(target)) return
          closeMenu()
        })

        window.addEventListener('keydown', function (event) {
          var editing = document.activeElement
          if (editing && (editing.tagName === 'TEXTAREA' || editing.tagName === 'INPUT')) return
          if (!q('titleModal').hidden || !q('pickerModal').hidden || !q('previewModal').hidden) return
          if (event.key === 'Escape') {
            closeMenu()
            if (!q('critiqueModal').hidden) {
              closeCritique()
              return
            }
            if (!q('planModal').hidden) {
              closePlan()
              return
            }
            if (!q('drawer').hidden) {
              setDrawer(false)
              return
            }
            clearSelection()
            return
          }
          if ((event.key === 'Delete' || event.key === 'Backspace') && state.selected.length) {
            event.preventDefault()
            deleteShots(state.selected.slice())
            return
          }
          if (event.key === 'f' || event.key === 'F') {
            fitView()
            return
          }
          if ((event.ctrlKey || event.metaKey) && (event.key === 'd' || event.key === 'D')) {
            event.preventDefault()
            state.selected.slice().forEach(function (id) { duplicateShot(id) })
            return
          }
          if ((event.ctrlKey || event.metaKey) && (event.key === 'a' || event.key === 'A')) {
            event.preventDefault()
            state.selected = state.shots.map(function (row) { return row.id })
            renderSelection()
          }
        })
      }

      async function boot() {
        initTheme()
        bind()
        bindViewport()
        applyTransform()
        renderComposer()
        await refreshProjects()
        if (state.projects.length) await openProject(state.projects[0].id)
        else renderEmpty()
      }

      boot()
    })()
  </script>
</body>
</html>`
}
