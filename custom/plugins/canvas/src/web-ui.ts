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
  <meta name="theme-color" content="#1f4e46" />
  <link rel="manifest" href="/workbench-manifest.webmanifest" />
  <title>视频创作画布 · WuLi Agent</title>
  <style>
${CANVAS_CSS}  </style>
</head>
<body>
  <div class="app">
    <header class="bar">
      <div class="bar-left">
        <h1>视频创作画布</h1>
        <select id="projectSelect" title="选择项目"></select>
        <div class="pop-wrap">
          <button type="button" id="projectMenuBtn" class="ghost" aria-expanded="false">项目 ▾</button>
          <div class="pop-menu" id="projectMenu" hidden>
            <button type="button" id="newProject">新建项目</button>
            <button type="button" id="renameProject">重命名当前项目</button>
            <button type="button" id="styleLockBtn">全局风格锁（画风统一）</button>
            <button type="button" id="subjectLibraryBtn">角色库（跨项目复用）</button>
            <button type="button" id="exportSrtBtn">导出 SRT 字幕</button>
            <button type="button" id="syncKbBtn">沉淀分镜到知识库</button>
            <button type="button" id="exportProjectJson">导出项目备份（JSON）</button>
            <button type="button" id="importProjectJson">导入项目备份（JSON）</button>
            <button type="button" id="deleteProject" class="danger">删除当前项目</button>
          </div>
        </div>
      </div>

      <div class="bar-center">
        <button type="button" id="addShot" class="primary">＋ 新建节点</button>
        <button type="button" id="openTemplates" title="一键铺开常用视频创作工作流">模板</button>
        <button type="button" id="directorBtn" title="可视化选景别、运镜与光影生成镜头提示词">导演台</button>
        <button type="button" id="aiPlan" title="用一句话生成镜头序列">AI 分镜</button>
        <button type="button" id="timelineBtn" title="打开横向多轨时间线编排镜头与旁白时长">时间线</button>
        <button type="button" id="animaticBtn" title="按镜头顺序连贯预演画面与台词">预演</button>
        <button type="button" id="generateAll" title="将所有未生成的镜头加入队列">生成全部</button>
        <button type="button" id="exportFilmBtn" class="accent" title="把画布镜头合成导出 MP4 成片">导出成片</button>
      </div>

      <div class="bar-right">
        <button type="button" id="toggleDrawer" title="按镜头顺序查看分镜与生成任务">分镜</button>
        <div class="pop-wrap">
          <button type="button" id="moreMenuBtn" class="ghost" aria-expanded="false">更多 ▾</button>
          <div class="pop-menu align-right" id="moreMenu" hidden>
            <button type="button" id="generateSelected">生成选中节点</button>
            <button type="button" id="retryAllFailed">重试全部失败节点</button>
            <button type="button" id="insertAsset">从素材库插入</button>
            <button type="button" id="autoLayout">自动整理排版</button>
            <button type="button" id="tokenStatsBtn">查看省 Token 战绩</button>
            <button type="button" id="refreshStatus">刷新生成状态</button>
            <button type="button" id="deleteSelected" class="danger">删除选中节点</button>
          </div>
        </div>
        <span class="cap-pill" id="capabilityLine" title="当前模型配置"></span>
      </div>
    </header>

    <div class="viewport" id="viewport">
      <div class="world" id="world">
        <svg class="links" id="links">
          <defs>
            <marker id="arrowHead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="var(--muted)" opacity="0.85"></path>
            </marker>
            <marker id="arrowHeadActive" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="var(--primary)"></path>
            </marker>
          </defs>
          <path class="temp" id="tempLink" marker-end="url(#arrowHeadActive)" hidden></path>
        </svg>
        <div id="nodes"></div>
        <div class="guides" id="guides"></div>
      </div>

      <div class="marquee" id="marquee" hidden></div>
      <div class="multi-bar" id="multiBar" hidden>
        <span class="multi-count" id="multiCount">已选 0 个</span>
        <button type="button" id="multiChain" title="按序号把选中的节点依次连成参考链">串联连线</button>
        <button type="button" id="multiCollage" title="把选中的多张图片节点本地拼图合成为一张新节点">多图拼图</button>
        <button type="button" id="multiAlignLeft">左对齐</button>
        <button type="button" id="multiAlignTop">顶对齐</button>
        <button type="button" id="multiSpreadX">水平等距</button>
        <button type="button" id="multiGenerate" class="primary">生成选中</button>
        <button type="button" id="multiDelete" class="danger">删除</button>
      </div>
      <button type="button" class="edge-delete" id="edgeDeleteBtn" title="断开这条参考连线" hidden>×</button>
      <div class="empty" id="emptyState" hidden></div>
      <div class="menu" id="menu" hidden></div>
      <div class="menu" id="newMenu" hidden></div>

      <div class="help-badge" tabindex="0" aria-label="画布快捷键说明">
        <span>?</span>
        <div class="help-tip">
          <div><b>拖动卡片 / 空白</b>：挪动节点或平移画布</div>
          <div><b>Space + 拖拽</b>：任意位置平移视口</div>
          <div><b>滚轮 / Ctrl+滚轮</b>：缩放画布</div>
          <div><b>Shift + 拖拽</b>：框选多个节点</div>
          <div><b>拖圆点到目标</b>：建立参考连线</div>
          <div><b>双击空白</b>：快速新建图片节点</div>
          <div><b>Ctrl+Z / D / A</b>：撤销 / 复制 / 全选</div>
        </div>
      </div>

      <div class="nav-dock">
        <svg class="minimap" id="minimap" viewBox="0 0 144 90" role="img" aria-label="画布小地图：点击快速跳转视图"></svg>
        <div class="floating">
          <button type="button" id="zoomOut" title="缩小">－</button>
          <button type="button" class="zoom" id="zoomLabel" title="点击选择缩放比例">100%</button>
          <button type="button" id="zoomIn" title="放大">＋</button>
          <button type="button" id="fitView" title="适应画布（F）">适应</button>
          <div class="zoom-menu" id="zoomMenu" hidden>
            <button type="button" data-zoom="0.25">25% 总览</button>
            <button type="button" data-zoom="0.5">50%</button>
            <button type="button" data-zoom="1">100% 标准</button>
            <button type="button" data-zoom="1.5">150%</button>
            <button type="button" data-zoom="2">200% 细节</button>
            <button type="button" data-zoom="fit">适应全部（F）</button>
            <button type="button" data-zoom="selection">聚焦选中（Shift+2）</button>
          </div>
        </div>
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

      <div class="composer compact" id="composer">
        <div class="chips" id="composerChips"></div>
        <div class="composer-main">
          <textarea id="composerInput" rows="1" placeholder="描述想生成的画面；输入 @ 引用画布素材，Ctrl+Enter 直接生成…"></textarea>
          <button type="button" id="composerSend" class="primary">生成</button>
        </div>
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
        </div>
      </div>

      <div class="drawer" id="drawer" hidden>
        <div class="drawer-head">
          <div class="drawer-tabs" id="drawerTabs">
            <button type="button" data-pane="storyboard" class="on">分镜</button>
            <button type="button" data-pane="tasks">任务</button>
            <button type="button" data-pane="inspector">属性</button>
          </div>
          <button type="button" id="drawerClose" class="ghost close">收起</button>
        </div>
        <div class="drawer-pane" id="storyboardPane">
          <input id="storyboardSearch" class="story-search" placeholder="搜索镜头提示词或台词…" />
          <div class="story-summary" id="storyboardSummary" hidden></div>
          <div id="storyboardStrip" style="display:flex;flex-direction:column;gap:6px"></div>
        </div>
        <div class="drawer-pane" id="inspectorPane" hidden>
          <div id="inspectorBody"></div>
        </div>
        <div class="drawer-pane" id="tasksPane" hidden>
          <div class="task-head">
            <p class="drawer-note" id="taskSummary"></p>
            <button type="button" id="taskRetryAll" class="ghost" hidden>全部重试</button>
          </div>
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
          <button type="button" id="planAddRow" class="ghost">＋ 新增一镜</button>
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
        <div class="story-summary" id="renderPreflight" hidden></div>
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
              <option value="xfade" selected>交叉叠化（xfade 0.4s，推荐）</option>
              <option value="fade">黑场淡入淡出（0.35s）</option>
              <option value="none">无转场（硬切）</option>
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
            <input type="checkbox" id="renderKenBurns" checked /> 静态图片动态运镜（Ken Burns 缓慢推拉，零视频额度）
          </label>
          <label class="plan-check render-full">
            <input type="checkbox" id="renderLoudnorm" checked /> 自动均衡人声与 BGM 响度（loudnorm 防爆音）
          </label>
          <label class="plan-check render-full">
            <input type="checkbox" id="renderDuckBgm" checked /> BGM 人声智能闪避（有人声时自动压低背景音乐）
          </label>
          <div class="render-full render-subtitle-row">
            <label class="plan-check">
              <input type="checkbox" id="renderSubtitles" /> 烧录 ASS 动效字幕（同时归档 SRT）
            </label>
            <select id="renderSubtitleStyle" title="字幕动效样式预设">
              <option value="clean" selected>简约影视白字</option>
              <option value="box">毛玻璃黑底条</option>
              <option value="highlight">高亮金句风</option>
              <option value="vertical">竖屏安全区排版</option>
            </select>
          </div>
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
    <div class="modal" id="animaticModal" hidden>
      <div class="modal-card animatic-card">
        <div class="animatic-head">
          <h3 id="animaticTitle">分镜连贯预演</h3>
          <span class="status" id="animaticCounter">0 / 0</span>
        </div>
        <div class="animatic-stage" id="animaticStage">
          <img id="animaticImage" alt="预演画面" hidden />
          <video id="animaticVideo" controls hidden></video>
          <audio id="animaticAudio" hidden></audio>
          <div class="animatic-empty" id="animaticEmpty" hidden></div>
          <div class="animatic-sub" id="animaticSubtitle" hidden></div>
        </div>
        <div class="animatic-bar"><div class="animatic-bar-fill" id="animaticBarFill"></div></div>
        <div class="modal-actions">
          <button type="button" id="animaticPrev" class="ghost">上一镜</button>
          <button type="button" id="animaticToggle" class="primary">暂停</button>
          <button type="button" id="animaticNext" class="ghost">下一镜</button>
          <button type="button" id="animaticMute" class="ghost" title="静音/取消静音">声音开</button>
          <span class="status" id="animaticHint"></span>
          <button type="button" id="animaticExport" class="accent">导出 MP4</button>
          <button type="button" id="animaticClose" class="ghost">关闭</button>
        </div>
      </div>
    </div>
    <div class="modal" id="timelineModal" hidden>
      <div class="modal-card timeline-card">
        <div class="animatic-head">
          <h3>轻量多轨时间线</h3>
          <span class="status" id="timelineSummary"></span>
        </div>
        <div class="timeline-tracks" id="timelineTracks"></div>
        <div class="modal-actions">
          <span class="status">点击镜头块定位 · 下拉绑定旁白镜头 · 修改秒数即时保存</span>
          <button type="button" id="timelineGenAudio" class="ghost">生成全部旁白</button>
          <button type="button" id="timelineSrt" class="ghost">导出 SRT</button>
          <button type="button" id="timelineAnimatic" class="ghost">声画预演</button>
          <button type="button" id="timelineExport" class="accent">导出 MP4</button>
          <button type="button" id="timelineClose" class="ghost">关闭</button>
        </div>
      </div>
    </div>
    <div class="modal" id="directorModal" hidden>
      <div class="modal-card director-card">
        <h3>导演台 · 运镜与景别编排</h3>
        <div class="director-grid" id="directorGrid"></div>
        <label class="render-field">
          <span>主体与动作补充</span>
          <input id="directorSubject" placeholder="例如：穿风衣的女生在雨夜霓虹街头回头" />
        </label>
        <label class="render-field">
          <span>生成结果预览</span>
          <textarea id="directorPreview" rows="3"></textarea>
        </label>
        <div class="modal-actions">
          <button type="button" id="directorApplySelected" class="ghost">填入选中节点</button>
          <button type="button" id="directorCreateImage">新建图片节点</button>
          <button type="button" id="directorCreateVideo" class="primary">新建视频节点</button>
          <button type="button" id="directorClose" class="ghost">关闭</button>
        </div>
      </div>
    </div>
    <div class="modal" id="styleLockModal" hidden>
      <div class="modal-card style-card">
        <h3>项目全局风格锁（画风统一）</h3>
        <p class="drawer-note">锁定全项目的统一风格词与反向词，一键批量追加到所有图片/视频镜头，避免前后画风乱跳。</p>
        <div class="chips" id="stylePresetChips"></div>
        <label class="render-field">
          <span>全局风格关键词（自动追加去重）</span>
          <textarea id="stylePrefixInput" rows="2" placeholder="例如：电影感胶片色调，柔和轮廓光，浅景深，细节丰富"></textarea>
        </label>
        <label class="render-field">
          <span>全局反向提示词（仅图片节点）</span>
          <input id="styleNegInput" placeholder="例如：模糊、文字水印、畸形手指、低分辨率" />
        </label>
        <div class="modal-actions">
          <button type="button" id="styleClearBtn" class="ghost danger">清空锁定</button>
          <button type="button" id="styleSaveBtn" class="ghost">仅保存</button>
          <button type="button" id="styleApplyAllBtn" class="primary">保存并应用到全画布</button>
          <button type="button" id="styleCloseBtn" class="ghost">关闭</button>
        </div>
      </div>
    </div>
    <div class="modal" id="subjectLibraryModal" hidden>
      <div class="modal-card style-card">
        <h3>跨项目角色库</h3>
        <p class="drawer-note">在任意画布的主体节点点击「存入角色库」，即可在这里跨项目一键导入定妆照与外观设定。</p>
        <div class="subject-lib-list" id="subjectLibraryList"></div>
        <div class="modal-actions">
          <button type="button" id="subjectLibraryClose" class="ghost">关闭</button>
        </div>
      </div>
    </div>
    <input type="file" id="importJsonInput" accept="application/json,.json" hidden />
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
