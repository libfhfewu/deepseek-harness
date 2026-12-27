import { readFileSync } from 'node:fs'

/** 创作中心样式表，拆为独立 CSS 文件便于维护与语法高亮。 */
const STUDIO_CSS = readFileSync(new URL('./web-ui.css', import.meta.url), 'utf8')

/** 创作中心前端脚本，拆为独立 JS 文件便于语法检查与维护。 */
const STUDIO_JS = readFileSync(new URL('./client-app.js', import.meta.url), 'utf8')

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
  <meta name="theme-color" content="#1f4e46" />
  <link rel="manifest" href="/workbench-manifest.webmanifest" />
  <title>创作中心 · WuLi Agent</title>
  <style>
${STUDIO_CSS}  </style>
</head>
<body>
  <div class="shell">
    <header class="masthead">
      <div class="brand">
        <span class="mark">创</span>
        <div>
          <h1>创作中心</h1>
          <p>图片、视频与配音生成调度台 · 模型与密钥沿用系统设置</p>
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
          <button type="button" data-tab="speech" role="tab">配音</button>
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
              <div class="prompt-pills" id="studioPromptPills"></div>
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

    <section id="tab-speech" class="console" hidden>
      <aside class="console-panel">
        <div class="panel-head">
          <strong>AI 配音台</strong>
          <span class="mode-pill">SPEECH</span>
        </div>
        <div class="panel-body">
          <div class="field">
            <div class="field-label"><span class="idx">01</span><span class="name">语音模型</span></div>
            <select id="speechModelSelect" aria-label="语音合成模型"></select>
            <div class="tags" id="speechCapabilityHint"></div>
          </div>
          <div class="field">
            <div class="field-label"><span class="idx">02</span><span class="name">台词正文</span><span class="tail" id="speechCount">0</span></div>
            <div class="prompt-pills" id="speechTemplates"></div>
            <textarea id="speechText" rows="5" maxlength="2000" placeholder="输入需要朗读的旁白或台词（最多 2000 字）…"></textarea>
          </div>
          <div class="field">
            <div class="field-label"><span class="idx">03</span><span class="name">音色</span></div>
            <select id="speechVoiceSelect" aria-label="配音音色"></select>
          </div>
          <div class="field">
            <div class="field-label"><span class="idx">04</span><span class="name">语速</span></div>
            <select id="speechSpeedSelect" aria-label="配音语速">
              <option value="0.75">0.75x 较慢</option>
              <option value="1" selected>1.0x 正常</option>
              <option value="1.25">1.25x 较快</option>
              <option value="1.5">1.5x 快速</option>
            </select>
          </div>
          <button type="button" id="speechGenerateBtn" class="primary">生成配音并存入素材库</button>
          <span class="status" id="speechStatus"></span>
        </div>
      </aside>
      <div class="stage">
        <section class="deck">
          <div class="deck-head">
            <strong>配音作品</strong>
            <span class="meta" id="speechListHint"></span>
          </div>
          <div id="speechList" class="jobs"></div>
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
        <button type="button" id="worksSelectAllBtn" class="ghost">全选当前页</button>
        <button type="button" id="worksRefresh" class="ghost">刷新</button>
        <span class="hint" id="worksHint"></span>
      </div>
      <div id="storageBar" class="storage-bar">
        <span id="storageStatsText">正在统计磁盘占用…</span>
        <button type="button" id="cleanupCacheBtn" class="chip">清理缓存</button>
      </div>
      <div id="worksBatchBar" class="batch-bar" hidden>
        <span id="worksSelectedCount">已选 0 项</span>
        <button type="button" id="worksImportCanvasBtn" class="chip">导入到画布</button>
        <button type="button" id="worksBatchDeleteBtn" class="chip danger">批量删除</button>
      </div>
      <div id="worksGrid" class="grid"></div>
      <div class="works-more">
        <button type="button" id="worksMoreBtn" class="ghost" hidden>加载更多</button>
      </div>
      <div id="worksEmpty" class="empty" hidden>还没有作品。到「图片」「视频」或「配音」标签生成第一份素材。</div>
    </section>
  </div>

  <div class="viewer" id="viewer" hidden>
    <div class="viewer-card">
      <div class="viewer-media">
        <img id="viewerImage" alt="作品预览" />
        <video id="viewerVideo" controls hidden></video>
        <audio id="viewerAudio" controls hidden></audio>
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

  <div class="viewer" id="importCanvasModal" hidden>
    <div class="viewer-card import-card">
      <div class="import-body">
        <h3>导入素材到视频画布</h3>
        <p class="hint" id="importCanvasHint"></p>
        <select id="importCanvasProject" aria-label="目标画布项目"></select>
      </div>
      <div class="viewer-foot">
        <span class="grow"></span>
        <button type="button" id="importCanvasCancel" class="ghost">取消</button>
        <button type="button" id="importCanvasConfirm" class="primary">确认导入</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast" hidden></div>

  <script>
${STUDIO_JS}
  </script>
</body>
</html>`
}
