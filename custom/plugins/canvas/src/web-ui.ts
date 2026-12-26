import { readFileSync } from 'node:fs'

/**
 * 视频创作画布（/canvas）页面渲染器。
 *
 * 一张无限画布：节点分图片、视频、音频、文本、便签、表格与主体七类，可平移缩放、
 * 框选批量、拖动摆放、拖出连线指定参考关系，节点左右两侧可接续新建并自动连线。
 * 图片、视频与音频节点均已接通创作中心能力（图片/视频走异步队列，音频走语音合成）；
 * 前端脚本已按职责拆分为 `src/ui/*.js` 六个独立模块，便于语法检查与维护。
 */

/** 节点卡片宽度，用于连线定位、框选命中与自动整理。 */
const NODE_WIDTH = 280

/** 节点卡片高度兜底值；渲染后以实测高度为准，视频节点明显更高。 */
const NODE_HEIGHT = 520

/** 画布样式表，拆为独立 CSS 文件便于维护与语法高亮。 */
const CANVAS_CSS = readFileSync(new URL('./web-ui.css', import.meta.url), 'utf8').replaceAll(
  '__NODE_WIDTH__',
  String(NODE_WIDTH),
)

/** 按固定依赖顺序加载拆分后的前端脚本模块。 */
const UI_MODULES = [
  '01-core.js',
  '02-render-nodes.js',
  '03-interactions.js',
  '04-actions.js',
  '05-modals.js',
  '06-sync-and-boot.js',
] as const

const CANVAS_JS = UI_MODULES.map((file) => readFileSync(new URL(`./ui/${file}`, import.meta.url), 'utf8')).join('\n')

/** 渲染画布页面。 */
export function renderCanvasHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>视频创作画布 · WuLi Agent</title>
  <style>
${CANVAS_CSS}  </style>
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
      <button type="button" id="openTemplates" title="一键铺开常用视频创作工作流">工作流模板</button>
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
      <div class="render-progress" id="renderProgress" hidden>
        <div class="render-progress-info">
          <span id="renderProgressText">正在导出成片…</span>
          <button type="button" id="renderCancelBtn" class="ghost danger">取消导出</button>
        </div>
        <div class="render-progress-track">
          <div class="render-progress-bar" id="renderProgressBar"></div>
        </div>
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
          <div class="story-summary" id="storyboardSummary" hidden></div>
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

    <div class="modal" id="templateModal" hidden>
      <div class="modal-card template-card">
        <h3>工作流模板</h3>
        <p class="drawer-note">一键在当前项目创建一套已连线的标准节点，再按需替换文案和提示词即可开拍。</p>
        <div class="template-grid" id="templateList"></div>
        <div class="modal-actions">
          <button type="button" id="templateClose" class="ghost">关闭</button>
        </div>
      </div>
    </div>

    <div class="modal" id="retouchModal" hidden>
      <div class="modal-card retouch-card">
        <h3 id="retouchTitle">本地修图</h3>
        <div class="retouch-preview-wrap">
          <canvas id="retouchCanvas"></canvas>
        </div>
        <div class="retouch-controls" id="retouchControls"></div>
        <div class="modal-actions">
          <span class="status" id="retouchHint">纯浏览器本地处理，零 API 费用，保存后新增为画布节点</span>
          <button type="button" id="retouchCancel" class="ghost">取消</button>
          <button type="button" id="retouchApply" class="primary">保存到画布</button>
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
    <div class="modal" id="renderModal" hidden>
      <div class="modal-card render-card">
        <h3>导出成片（mp4）</h3>
        <div class="render-grid">
          <label class="render-field">
            <span>画幅比例</span>
            <select id="renderRatio">
              <option value="16:9">16:9 横屏</option>
              <option value="9:16">9:16 竖屏</option>
              <option value="1:1">1:1 方形</option>
              <option value="4:3">4:3</option>
              <option value="3:4">3:4</option>
            </select>
          </label>
          <label class="render-field">
            <span>清晰度</span>
            <select id="renderResolution">
              <option value="720P">720P（更快）</option>
              <option value="1080P">1080P 高清</option>
            </select>
          </label>
          <label class="render-field">
            <span>镜头转场</span>
            <select id="renderTransition">
              <option value="none">无转场（硬切）</option>
              <option value="fade">淡入淡出（0.35s）</option>
            </select>
          </label>
          <label class="render-field">
            <span>全局背景音乐</span>
            <select id="renderBgm">
              <option value="">不添加 BGM</option>
            </select>
          </label>
          <label class="render-field render-full">
            <span>BGM 音量（<em id="renderBgmVolText">20%</em>）</span>
            <input type="range" id="renderBgmVolume" min="5" max="100" step="5" value="20" />
          </label>
          <label class="plan-check render-full">
            <input type="checkbox" id="renderSubtitles" /> 烧录台词字幕（使用连线音频节点正文生成 SRT）
          </label>
        </div>
        <div class="modal-actions">
          <button type="button" id="renderClose" class="ghost">取消</button>
          <button type="button" id="renderStart" class="primary">开始导出</button>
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
${CANVAS_JS}
    })()
  </script>
</body>
</html>`
}
