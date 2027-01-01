<template>
  <view :class="['shell studio-page', themeCls]">
    <!-- 顶部渐变创意头卡 -->
    <view class="studio-hero" :style="{ paddingTop: topPadPx + 'px' }">
      <view class="row-between">
        <view>
          <text class="hero-kicker">MULTI-MODAL STUDIO</text>
          <text class="hero-title">创作工坊</text>
        </view>
        <view class="hero-badge" @click="goAssets">作品归档 ›</view>
      </view>
      <text class="hero-sub">手机构思，工作区算力生图、生视频、写分镜与配音</text>

      <!-- 5 大工坊切换（紧凑单行不换行） -->
      <view class="studio-tabs">
        <view
          v-for="tab in studioTabs"
          :key="tab.value"
          :class="['st-tab', activeTab === tab.value ? 'st-tab-on' : '']"
          @click="activeTab = tab.value"
        >
          <text class="st-tab-text">{{ tab.label }}</text>
        </view>
      </view>
    </view>

    <view class="body-wrap">
      <!-- 实时创作进度与最新结果直显卡（本页直接看图 / 看视频 / 看分镜 / 听音频） -->
      <view v-if="liveTask" class="paper-card live-card">
        <view class="row-between mb10">
          <view class="live-head-left">
            <view :class="['live-dot', isActiveStatus(liveTask.status) ? 'live-pulse' : (liveTask.status === 'succeeded' ? 'live-ok' : 'live-bad')]" />
            <text class="card-title">{{ kindLabel(liveTask.kind) }} · {{ statusLabel(liveTask.status) }}</text>
          </view>
          <text
            v-if="isActiveStatus(liveTask.status)"
            class="danger-link"
            @click="stopLiveTask"
          >停止</text>
          <text v-else class="muted" @click="dismissLiveTask">关闭</text>
        </view>

        <!-- 图片直显 -->
        <view v-if="liveImageArtifact" class="live-media-wrap">
          <image
            :src="resolveFileUrl(liveImageArtifact.url)"
            mode="widthFix"
            class="live-img"
            @click="previewImage(liveImageArtifact.url)"
          />
          <view class="live-ops">
            <button class="btn-soft flex1" @click="previewImage(liveImageArtifact.url)">全屏预览</button>
            <button class="btn-accent flex1" @click="saveImage(liveImageArtifact.url)">保存相册</button>
          </view>
        </view>

        <!-- 视频直放 -->
        <view v-if="liveVideoArtifact" class="live-media-wrap">
          <video
            :src="resolveFileUrl(liveVideoArtifact.url)"
            controls
            object-fit="contain"
            class="live-video"
          />
          <view class="live-ops">
            <button class="btn-soft flex1" @click="copyTextWithToast(resolveFileUrl(liveVideoArtifact.url), '已复制视频链接')">复制链接</button>
            <button class="btn-accent flex1" @click="saveVideo(liveVideoArtifact.url)">保存视频</button>
          </view>
        </view>

        <!-- 音频直放 -->
        <view v-if="liveAudioArtifact" class="live-audio-bar">
          <view class="play-btn" @click="toggleAudio(liveAudioArtifact.url)">
            <text class="play-icon">{{ playingUrl === resolveFileUrl(liveAudioArtifact.url) ? '■' : '▶' }}</text>
          </view>
          <view class="audio-main">
            <text class="audio-name ellipsis">{{ liveAudioArtifact.title }}</text>
            <text class="muted block">{{ playingUrl === resolveFileUrl(liveAudioArtifact.url) ? '正在播放…' : '点击立即试听' }}</text>
          </view>
          <text class="text-link" @click="copyTextWithToast(resolveFileUrl(liveAudioArtifact.url), '已复制链接')">复制</text>
        </view>

        <!-- 分镜 / 说明 Markdown 正文 -->
        <view v-if="liveTask.resultText" class="live-md">
          <MdView :content="liveTask.resultText" :streaming="isActiveStatus(liveTask.status)" />
        </view>
        <text v-else-if="liveTask.error" class="err-copy">{{ liveTask.error }}</text>

        <view v-if="!isActiveStatus(liveTask.status) && liveTask.resultText" class="live-foot">
          <text class="text-link" @click="copyTextWithToast(stripMarkdown(liveTask.resultText), '已复制内容')">复制全文</text>
          <text class="text-link" @click="openTask(liveTask.taskId)">查看详情 ›</text>
        </view>
      </view>

      <!-- ==================== AI 绘图 ==================== -->
      <template v-if="activeTab === 'image'">
        <view class="paper-card">
          <view class="row-between mb10">
            <text class="card-title">画面描述</text>
            <text class="text-link" @click="fillRandomImageIdea">换个灵感</text>
          </view>
          <textarea
            v-model="imgPrompt"
            class="form-textarea tall"
            maxlength="1000"
            placeholder="描述主体、场景、光线、构图与质感，例如：清晨阳光洒在木质书桌上的手冲咖啡…"
          />

          <text class="form-label">视觉风格</text>
          <view class="chip-wrap">
            <text
              v-for="s in imageStyles"
              :key="s.label"
              :class="['opt-chip', imgStyle === s.label ? 'opt-chip-on' : '']"
              @click="imgStyle = s.label"
            >{{ s.label }}</text>
          </view>

          <text class="form-label">画面比例</text>
          <view class="ratio-grid">
            <view
              v-for="r in imageRatios"
              :key="r.ratio"
              :class="['ratio-card', imgRatio === r.ratio ? 'ratio-on' : '']"
              @click="imgRatio = r.ratio; imgSize = r.size"
            >
              <text class="ratio-label">{{ r.ratio }}</text>
              <text class="ratio-desc">{{ r.desc }}</text>
            </view>
          </view>

          <!-- 可选参考图（图生图） -->
          <view class="ref-row">
            <view v-if="imgRef" class="ref-picked">
              <image :src="imgRef.localPath" mode="aspectFill" class="ref-thumb" />
              <view class="ref-meta">
                <text class="ref-title">已附参考图（图生图）</text>
                <text class="muted ellipsis block">{{ imgRef.filename }}</text>
              </view>
              <text class="danger-link" @click="imgRef = null">移除</text>
            </view>
            <view v-else class="ref-picker" hover-class="tap-fade" @click="pickImageRef">
              <text class="ref-plus">＋</text>
              <text class="ref-hint">添加参考图（可选 · 支持图生图）</text>
            </view>
          </view>

          <view class="adv-toggle" @click="showNeg = !showNeg">
            <text class="muted">{{ showNeg ? '收起反向提示词' : '+ 反向提示词（可选）' }}</text>
          </view>
          <input
            v-if="showNeg"
            v-model="imgNegative"
            class="form-input mt8"
            placeholder="例如：模糊、畸形手指、水印、文字乱码"
          />

          <button class="btn-accent submit-btn" hover-class="tap-fade" :disabled="submitting" @click="submitImage">
            {{ submitting ? '正在提交…' : (imgRef ? '基于参考图生成' : '立即生成配图') }}
          </button>
        </view>

        <view class="row-between sec-head">
          <text class="sec-title">灵感配方</text>
          <text class="muted">点击直接填入</text>
        </view>
        <view class="idea-grid">
          <view
            v-for="idea in imageIdeas"
            :key="idea.title"
            class="idea-card"
            hover-class="tap-fade"
            @click="applyImageIdea(idea)"
          >
            <text class="idea-tag">{{ idea.style }}</text>
            <text class="idea-title">{{ idea.title }}</text>
            <text class="idea-desc">{{ idea.prompt }}</text>
          </view>
        </view>
      </template>

      <!-- ==================== AI 视频（文生视频 + 图生视频） ==================== -->
      <template v-else-if="activeTab === 'video'">
        <view class="paper-card">
          <view class="row-between mb10">
            <text class="card-title">视频画面与运镜</text>
            <text class="text-link" @click="fillRandomVideoIdea">换个创意</text>
          </view>
          <textarea
            v-model="vidPrompt"
            class="form-textarea tall"
            maxlength="1200"
            placeholder="描述主体动作、镜头推进与光影氛围，例如：航拍镜头缓缓掠过云海上的雪山日出，金色晨光逐渐照亮山脊…"
          />

          <!-- 可选首帧参考图（图生视频） -->
          <text class="form-label">首帧参考图（可选）</text>
          <view class="ref-row no-top">
            <view v-if="vidRef" class="ref-picked">
              <image :src="vidRef.localPath" mode="aspectFill" class="ref-thumb" />
              <view class="ref-meta">
                <text class="ref-title">图生视频模式</text>
                <text class="muted ellipsis block">{{ vidRef.filename }}</text>
              </view>
              <text class="danger-link" @click="vidRef = null">移除</text>
            </view>
            <view v-else class="ref-picker" hover-class="tap-fade" @click="pickVideoRef">
              <text class="ref-plus">＋</text>
              <text class="ref-hint">上传首帧图片（不传则纯文生视频）</text>
            </view>
          </view>

          <text class="form-label">视频时长</text>
          <view class="count-row">
            <view
              v-for="d in [5, 6, 10]"
              :key="d"
              :class="['count-pill', vidDuration === d ? 'count-on' : '']"
              @click="vidDuration = d"
            >{{ d }} 秒</view>
          </view>

          <text class="form-label">清晰度与比例</text>
          <view class="param-two-row">
            <view class="count-row">
              <view
                v-for="res in ['768P', '1080P']"
                :key="res"
                :class="['count-pill', vidResolution === res ? 'count-on' : '']"
                @click="vidResolution = res"
              >{{ res }}</view>
            </view>
            <view class="count-row mt10">
              <view
                v-for="rt in ['16:9', '9:16', '1:1']"
                :key="rt"
                :class="['count-pill', vidRatio === rt ? 'count-on' : '']"
                @click="vidRatio = rt"
              >{{ rt }}</view>
            </view>
          </view>

          <button class="btn-accent submit-btn" hover-class="tap-fade" :disabled="submitting" @click="submitVideo">
            {{ submitting ? '正在提交…' : (vidRef ? '首帧图生视频' : '立即生成 AI 视频') }}
          </button>
          <text class="muted block tip-center">渲染通常需要 1–3 分钟，需网页端「系统设置 → 模型 → 视频生成」已配置模型</text>
        </view>

        <view class="row-between sec-head">
          <text class="sec-title">电影感运镜配方</text>
          <text class="muted">点击填入</text>
        </view>
        <view class="idea-grid">
          <view
            v-for="idea in videoIdeas"
            :key="idea.title"
            class="idea-card"
            hover-class="tap-fade"
            @click="applyVideoIdea(idea)"
          >
            <text class="idea-tag">{{ idea.ratio }}</text>
            <text class="idea-title">{{ idea.title }}</text>
            <text class="idea-desc">{{ idea.prompt }}</text>
          </view>
        </view>
      </template>

      <!-- ==================== 视频分镜 ==================== -->
      <template v-else-if="activeTab === 'storyboard'">
        <view class="paper-card">
          <text class="card-title mb10 block">短视频创意主题</text>
          <textarea
            v-model="sbIdea"
            class="form-textarea tall"
            maxlength="1200"
            placeholder="输入产品卖点、故事梗概或想表达的核心情绪…"
          />

          <text class="form-label">镜头数量</text>
          <view class="count-row">
            <view
              v-for="c in [4, 6, 8]"
              :key="c"
              :class="['count-pill', sbCount === c ? 'count-on' : '']"
              @click="sbCount = c"
            >{{ c }} 个镜头</view>
          </view>

          <text class="form-label">节奏与色调</text>
          <view class="chip-wrap">
            <text
              v-for="tone in sbTones"
              :key="tone"
              :class="['opt-chip', sbTone === tone ? 'opt-chip-on' : '']"
              @click="sbTone = tone"
            >{{ tone }}</text>
          </view>

          <button class="btn-accent submit-btn" hover-class="tap-fade" :disabled="submitting" @click="submitStoryboard">
            {{ submitting ? '正在生成…' : '生成分镜脚本草稿' }}
          </button>
        </view>

        <view class="paper-card">
          <text class="card-title mb10 block">分镜快捷模板</text>
          <view
            v-for="tpl in sbTemplates"
            :key="tpl.title"
            class="tpl-line"
            hover-class="tap-fade"
            @click="sbIdea = tpl.prompt; sbCount = tpl.count"
          >
            <view class="tpl-main">
              <text class="tpl-name">{{ tpl.title }}</text>
              <text class="muted block">{{ tpl.desc }}</text>
            </view>
            <text class="text-link">填入 ›</text>
          </view>
        </view>
      </template>

      <!-- ==================== 语音配音 ==================== -->
      <template v-else-if="activeTab === 'speech'">
        <view class="paper-card">
          <view class="row-between mb10">
            <text class="card-title">旁白 / 台词文案</text>
            <text class="muted">{{ ttsText.length }} 字 · 约 {{ estSeconds }} 秒</text>
          </view>
          <textarea
            v-model="ttsText"
            class="form-textarea tall"
            maxlength="2000"
            placeholder="输入要合成为自然人声的口播文案、故事旁白或通知播报…"
          />

          <text class="form-label">配音语速</text>
          <view class="count-row">
            <view
              v-for="sp in speeds"
              :key="sp.val"
              :class="['count-pill', ttsSpeed === sp.val ? 'count-on' : '']"
              @click="ttsSpeed = sp.val"
            >{{ sp.label }}</view>
          </view>

          <text class="form-label">表达语气</text>
          <view class="chip-wrap">
            <text
              v-for="style in voiceStyles"
              :key="style"
              :class="['opt-chip', ttsStyle === style ? 'opt-chip-on' : '']"
              @click="ttsStyle = style"
            >{{ style }}</text>
          </view>

          <button class="btn-accent submit-btn" hover-class="tap-fade" :disabled="submitting" @click="submitSpeech">
            {{ submitting ? '正在合成…' : '合成语音并存入作品库' }}
          </button>
        </view>

        <view class="paper-card">
          <text class="card-title mb10 block">最近配音</text>
          <view v-if="audioArtifacts.length === 0" class="empty-mini">
            <text class="muted">暂无语音作品，提交后将在这里试听</text>
          </view>
          <view
            v-for="(art, idx) in audioArtifacts"
            :key="`${art.taskId}-${idx}`"
            :class="['audio-row', idx > 0 ? 'row-line' : '']"
          >
            <view class="play-btn" @click="toggleAudio(art.url)">
              <text class="play-icon">{{ playingUrl === resolveFileUrl(art.url) ? '■' : '▶' }}</text>
            </view>
            <view class="audio-main" @click="openTask(art.taskId)">
              <text class="audio-name ellipsis">{{ art.title }}</text>
              <text class="muted block">{{ formatRelativeTime(art.createdAt) }}</text>
            </view>
            <text class="text-link" @click="copyTextWithToast(resolveFileUrl(art.url), '已复制链接')">复制</text>
          </view>
        </view>
      </template>

      <!-- ==================== 作品库 ==================== -->
      <template v-else>
        <scroll-view scroll-x class="chip-scroll mb16" :show-scrollbar="false">
          <view class="chip-row">
            <text
              v-for="f in galleryFilters"
              :key="f.value"
              :class="['opt-chip', galleryFilter === f.value ? 'opt-chip-on' : '']"
              @click="galleryFilter = f.value"
            >{{ f.label }} ({{ countByKind(f.value) }})</text>
          </view>
        </scroll-view>

        <view v-if="filteredArtifacts.length === 0" class="paper-card empty-box">
          <text class="empty-title">作品库还是空的</text>
          <text class="muted block">去「绘图 / 视频 / 分镜 / 配音」发起创作，结果会自动汇集到这里</text>
          <button class="btn-accent mt20" @click="activeTab = 'image'">开始第一件创作</button>
        </view>

        <view v-else class="gallery-grid">
          <view
            v-for="(art, idx) in filteredArtifacts"
            :key="`${art.taskId}-${idx}`"
            class="gal-card"
            hover-class="tap-fade"
            @click="onArtifactClick(art)"
          >
            <image
              v-if="art.kind === 'image' && art.url"
              :src="resolveFileUrl(art.url)"
              mode="aspectFill"
              class="gal-img"
            />
            <view v-else :class="['gal-cover', `gc-${art.kind}`]">
              <text class="gal-cover-tag">{{ artifactKindLabel(art.kind) }}</text>
              <text v-if="art.kind === 'audio' || art.kind === 'video'" class="gal-play">
                {{ art.kind === 'audio' && playingUrl === resolveFileUrl(art.url) ? '■' : '▶' }}
              </text>
            </view>
            <view class="gal-info">
              <view class="row-between">
                <text class="gal-title ellipsis">{{ art.title }}</text>
                <text v-if="art.kind === 'image' && art.url" class="gal-save" @click.stop="saveImage(art.url)">保存</text>
                <text v-else-if="art.kind === 'video' && art.url" class="gal-save" @click.stop="saveVideo(art.url)">保存</text>
              </view>
              <text class="gal-meta">{{ formatRelativeTime(art.createdAt) }}</text>
            </view>
          </view>
        </view>
      </template>

      <!-- 最近创作任务记录 -->
      <view v-if="activeTab !== 'gallery'" class="mt20">
        <view class="row-between sec-head">
          <text class="sec-title">近期创作记录</text>
          <text class="text-link" @click="load(true)">刷新</text>
        </view>
        <view class="group-card">
          <view v-if="creativeTasks.length === 0" class="empty-mini">
            <text class="muted">暂无创作记录</text>
          </view>
          <view
            v-for="(item, idx) in creativeTasks.slice(0, 6)"
            :key="item.taskId"
            :class="['rec-row', idx > 0 ? 'row-line' : '']"
            @click="openTask(item.taskId)"
          >
            <view class="rec-main">
              <text class="rec-title ellipsis">{{ item.title || item.prompt }}</text>
              <text class="muted block">{{ kindLabel(item.kind) }} · {{ formatRelativeTime(item.updatedAt || item.createdAt) }}</text>
            </view>
            <text :class="['state-pill', statusTone(item.status)]">{{ statusLabel(item.status) }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 作品库视频直放弹层 -->
    <view v-if="videoModalUrl" class="modal-mask" @click="videoModalUrl = ''">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
        <view class="row-between mb10">
          <text class="modal-title ellipsis">{{ videoModalTitle }}</text>
          <text class="muted" @click="videoModalUrl = ''">关闭</text>
        </view>
        <video :src="videoModalUrl" controls autoplay object-fit="contain" class="live-video" />
        <view class="live-ops">
          <button class="btn-soft flex1" @click="copyTextWithToast(videoModalUrl, '已复制视频链接')">复制链接</button>
          <button class="btn-accent flex1" @click="saveVideo(videoModalUrl)">保存相册</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import {
  cancelTask,
  createTask,
  fetchTasks,
  getBoundDevice,
  isWorkspaceConnected,
  resolveFileUrl,
  type MobileArtifact,
  type MobileTask,
} from '../../api/relay'
import MdView from '../../components/MdView.vue'
import { ensureLoggedIn } from '../../utils/auth-guard'
import {
  artifactKindLabel,
  copyTextWithToast,
  formatRelativeTime,
  isActiveStatus,
  kindLabel,
  statusLabel,
  statusTone,
} from '../../utils/format'
import { stripMarkdown } from '../../utils/markdown'
import {
  pickAndUploadReferenceImage,
  previewMediaImage,
  saveMediaImageToAlbum,
  saveMediaVideoToAlbum,
  type UploadedReferenceImage,
} from '../../utils/media'
import { getHeaderTopPaddingPx } from '../../utils/safe-area'
import { getTheme, themeClass, type MobileTheme } from '../../utils/theme'

type StudioTab = 'image' | 'video' | 'storyboard' | 'speech' | 'gallery'

interface GalleryEntry extends MobileArtifact {
  taskId: string
  createdAt?: number
}

const studioTabs: Array<{ value: StudioTab; label: string }> = [
  { value: 'image', label: '绘图' },
  { value: 'video', label: '视频' },
  { value: 'storyboard', label: '分镜' },
  { value: 'speech', label: '配音' },
  { value: 'gallery', label: '作品' },
]

const imageStyles = [
  { label: '写实摄影', suffix: '，真实自然光线，电影级景深，超清摄影质感' },
  { label: '精致插画', suffix: '，细腻商业插画，柔和笔触，高级配色' },
  { label: '3D 潮玩', suffix: '，C4D 立体渲染，柔和全局光，磨砂材质' },
  { label: '东方国风', suffix: '，新中式水墨留白美学，温润宣纸质感' },
  { label: '极简海报', suffix: '，瑞士极简平面构成，克制留白，现代感' },
  { label: '赛博霓虹', suffix: '，雨夜霓虹反射，青橙电影色调，未来感' },
  { label: '胶片复古', suffix: '，35mm 柯达胶片颗粒，温暖怀旧色调' },
]

const imageRatios = [
  { ratio: '1:1', size: '1024x1024', desc: '头像/方图' },
  { ratio: '16:9', size: '1280x720', desc: '横屏封面' },
  { ratio: '9:16', size: '720x1280', desc: '手机海报' },
  { ratio: '4:3', size: '1152x864', desc: '图文配图' },
]

const imageIdeas = [
  { title: '晨光书桌', style: '写实摄影', prompt: '清晨柔和阳光洒在原木书桌上，一杯热拿铁、翻开的笔记本与绿色龟背竹阴影' },
  { title: '山海日出', style: '东方国风', prompt: '云海之上的青绿山峦，一轮红日微露，远处小舟轻泛，意境悠远' },
  { title: '智能机器人', style: '3D 潮玩', prompt: '圆润可爱的陶瓷白桌面 AI 小助手机器人，微笑屏幕，置于暖色柔光棚内' },
  { title: '未来咖啡馆', style: '赛博霓虹', prompt: '雨夜玻璃幕墙里的安静咖啡馆，室内暖黄灯光与窗外霓虹倒影交融' },
]

const videoIdeas = [
  { title: '云海雪山航拍', ratio: '16:9', prompt: '无人机低空缓慢向前推进，掠过翻涌的金色云海与雪山山脊，晨光柔美，电影级稳定运镜' },
  { title: '手冲咖啡特写', ratio: '9:16', prompt: '微距慢动作镜头，细水流缓缓注入手冲滤杯，咖啡粉绽放升腾热气，温暖逆光浅景深' },
  { title: '海边日落漫步', ratio: '16:9', prompt: '平视跟拍镜头，夕阳海浪轻轻拍打沙滩，暖橙色晚霞倒映水面，治愈系胶片氛围' },
  { title: '赛博雨夜街头', ratio: '9:16', prompt: '缓慢环绕运镜，细雨落在霓虹闪烁的玻璃街角，光影在水洼里流动，未来都市电影感' },
]

const sbTones = ['轻快节奏', '温暖治愈', '电影质感', '干货科普', '悬念开场']

const sbTemplates = [
  { title: '产品发布 30 秒', desc: '痛点 → 亮点 → 场景 → 行动号召', count: 4, prompt: '为一款随身 AI 录音笔创作 4 镜头产品发布短视频：前 3 秒抛出开会记不全痛点，中段展示一键转写摘要，结尾自然引导体验。' },
  { title: '知识科普 60 秒', desc: '反常识钩子 → 3 个要点 → 金句收尾', count: 6, prompt: '围绕“为什么高效团队都在用 AI 知识库”创作 6 镜头科普短视频脚本，含画面景别、时长与简洁口播。' },
  { title: 'Vlog 旅行日记', desc: '出发 → 氛围 → 细节 → 感悟', count: 6, prompt: '创作一段周末海边放空旅行的治愈系 6 镜头 Vlog 分镜脚本，注重空镜与自然声设计。' },
]

const speeds = [
  { val: 0.85, label: '0.85x 舒缓' },
  { val: 1.0, label: '1.0x 标准' },
  { val: 1.15, label: '1.15x 轻快' },
  { val: 1.3, label: '1.3x 高效' },
]

const voiceStyles = ['自然亲和', '专业播报', '温暖治愈', '活力解说']

const galleryFilters = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'document', label: '文档' },
]

const theme = ref<MobileTheme>('light')
const themeCls = computed(() => themeClass(theme.value))
const topPadPx = ref(18)
const activeTab = ref<StudioTab>('image')
const submitting = ref(false)
const tasks = ref<MobileTask[]>([])

const imgPrompt = ref('')
const imgStyle = ref('写实摄影')
const imgRatio = ref('1:1')
const imgSize = ref('1024x1024')
const imgNegative = ref('')
const imgRef = ref<UploadedReferenceImage | null>(null)
const showNeg = ref(false)

const vidPrompt = ref('')
const vidDuration = ref(6)
const vidResolution = ref('768P')
const vidRatio = ref('16:9')
const vidRef = ref<UploadedReferenceImage | null>(null)

const sbIdea = ref('')
const sbCount = ref(4)
const sbTone = ref('轻快节奏')

const ttsText = ref('')
const ttsSpeed = ref(1.0)
const ttsStyle = ref('自然亲和')

const galleryFilter = ref('all')
const playingUrl = ref('')
const videoModalUrl = ref('')
const videoModalTitle = ref('')
const trackingTaskId = ref('')
let audioCtx: ReturnType<typeof uni.createInnerAudioContext> | null = null
let livePollTimer: ReturnType<typeof setInterval> | null = null

function measureSafeTop() {
  topPadPx.value = getHeaderTopPaddingPx(18)
}

const liveTask = computed(() =>
  trackingTaskId.value ? tasks.value.find((t) => t.taskId === trackingTaskId.value) || null : null,
)
const liveImageArtifact = computed(() => liveTask.value?.artifacts?.find((a) => a.kind === 'image' && a.url) || null)
const liveVideoArtifact = computed(() => liveTask.value?.artifacts?.find((a) => a.kind === 'video' && a.url) || null)
const liveAudioArtifact = computed(() => liveTask.value?.artifacts?.find((a) => a.kind === 'audio' && a.url) || null)

function stopLivePoll() {
  if (livePollTimer) {
    clearInterval(livePollTimer)
    livePollTimer = null
  }
}

function trackTask(taskId: string) {
  trackingTaskId.value = taskId
  stopLivePoll()
  livePollTimer = setInterval(async () => {
    await load(false)
    const cur = tasks.value.find((t) => t.taskId === trackingTaskId.value)
    if (cur && !isActiveStatus(cur.status)) stopLivePoll()
  }, 2000)
}

function dismissLiveTask() {
  stopLivePoll()
  trackingTaskId.value = ''
}

async function stopLiveTask() {
  if (!trackingTaskId.value) return
  try {
    await cancelTask(trackingTaskId.value)
    uni.showToast({ title: '已发送停止指令', icon: 'none' })
    await load(false)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function previewImage(rawUrl: string) {
  previewMediaImage(rawUrl)
}

function saveImage(rawUrl: string) {
  saveMediaImageToAlbum(rawUrl)
}

function saveVideo(rawUrl: string) {
  saveMediaVideoToAlbum(rawUrl)
}

async function pickImageRef() {
  try {
    const picked = await pickAndUploadReferenceImage()
    if (picked) {
      imgRef.value = picked
      uni.showToast({ title: '参考图已就绪', icon: 'success' })
    }
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function pickVideoRef() {
  try {
    const picked = await pickAndUploadReferenceImage()
    if (picked) {
      vidRef.value = picked
      uni.showToast({ title: '首帧图已就绪', icon: 'success' })
    }
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

const estSeconds = computed(() => Math.max(1, Math.round(ttsText.value.trim().length / (4.2 * ttsSpeed.value))))

const creativeTasks = computed(() =>
  tasks.value.filter((t) =>
    t.kind === 'image_gen' ||
    t.kind === 'video_gen' ||
    t.kind === 'canvas_create' ||
    t.kind === 'canvas_render' ||
    t.kind === 'speech',
  ),
)

const allArtifacts = computed<GalleryEntry[]>(() => {
  const out: GalleryEntry[] = []
  for (const t of tasks.value) {
    for (const art of t.artifacts || []) {
      out.push({ ...art, taskId: t.taskId, createdAt: t.updatedAt || t.createdAt })
    }
  }
  return out
})

const audioArtifacts = computed(() => allArtifacts.value.filter((a) => a.kind === 'audio'))

const filteredArtifacts = computed(() => {
  if (galleryFilter.value === 'all') return allArtifacts.value
  return allArtifacts.value.filter((a) => a.kind === galleryFilter.value)
})

function countByKind(kind: string): number {
  if (kind === 'all') return allArtifacts.value.length
  return allArtifacts.value.filter((a) => a.kind === kind).length
}

function stopAudio() {
  if (audioCtx) {
    try {
      audioCtx.stop()
      audioCtx.destroy()
    } catch {
      // 忽略已销毁实例
    }
    audioCtx = null
  }
  playingUrl.value = ''
}

function toggleAudio(rawUrl: string) {
  const url = resolveFileUrl(rawUrl)
  if (!url) return
  if (playingUrl.value === url) {
    stopAudio()
    return
  }
  stopAudio()
  const ctx = uni.createInnerAudioContext()
  ctx.src = url
  ctx.onEnded(() => stopAudio())
  ctx.onError(() => {
    stopAudio()
    uni.showToast({ title: '音频加载失败，可复制链接查看', icon: 'none' })
  })
  audioCtx = ctx
  playingUrl.value = url
  ctx.play()
}

function onArtifactClick(art: GalleryEntry) {
  if (art.kind === 'image' && art.url) {
    previewImage(art.url)
    return
  }
  if (art.kind === 'video' && art.url) {
    videoModalTitle.value = art.title || 'AI 视频作品'
    videoModalUrl.value = resolveFileUrl(art.url)
    return
  }
  if (art.kind === 'audio' && art.url) {
    toggleAudio(art.url)
    return
  }
  openTask(art.taskId)
}

function fillRandomImageIdea() {
  const picked = imageIdeas[Math.floor(Math.random() * imageIdeas.length)]
  applyImageIdea(picked)
}

function applyImageIdea(idea: { style: string; prompt: string }) {
  imgStyle.value = idea.style
  imgPrompt.value = idea.prompt
}

function fillRandomVideoIdea() {
  const picked = videoIdeas[Math.floor(Math.random() * videoIdeas.length)]
  applyVideoIdea(picked)
}

function applyVideoIdea(idea: { ratio: string; prompt: string }) {
  vidRatio.value = idea.ratio
  vidPrompt.value = idea.prompt
}

async function submitImage() {
  const raw = imgPrompt.value.trim()
  if (!raw) {
    uni.showToast({ title: '请先输入画面描述', icon: 'none' })
    return
  }
  if (!isWorkspaceConnected()) {
    uni.showToast({ title: '请先登录统一账号', icon: 'none' })
    return
  }
  const suffix = imageStyles.find((s) => s.label === imgStyle.value)?.suffix || ''
  submitting.value = true
  try {
    const created = await createTask({
      deviceId: getBoundDevice()?.deviceId,
      kind: 'image_gen',
      title: `绘图：${raw.slice(0, 14)}`,
      prompt: `${raw}${suffix}`,
      payload: {
        size: imgSize.value,
        ratio: imgRatio.value,
        negativePrompt: imgNegative.value.trim(),
        style: imgStyle.value,
        ...(imgRef.value
          ? { referenceSignedPath: imgRef.value.signedPath, referenceFilename: imgRef.value.filename }
          : {}),
      },
    })
    imgPrompt.value = ''
    imgRef.value = null
    uni.showToast({ title: '已开始绘制，完成后直接展示', icon: 'none' })
    await load(false)
    trackTask(created.task.taskId)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function submitVideo() {
  const raw = vidPrompt.value.trim()
  if (!raw) {
    uni.showToast({ title: '请先输入视频画面描述', icon: 'none' })
    return
  }
  if (!isWorkspaceConnected()) {
    uni.showToast({ title: '请先登录统一账号', icon: 'none' })
    return
  }
  submitting.value = true
  try {
    const created = await createTask({
      deviceId: getBoundDevice()?.deviceId,
      kind: 'video_gen',
      title: `视频：${raw.slice(0, 14)}`,
      prompt: raw,
      payload: {
        duration: vidDuration.value,
        resolution: vidResolution.value,
        ratio: vidRatio.value,
        ...(vidRef.value
          ? { referenceSignedPath: vidRef.value.signedPath, referenceFilename: vidRef.value.filename }
          : {}),
      },
    })
    vidPrompt.value = ''
    vidRef.value = null
    uni.showToast({ title: '已开始渲染视频，完成后可直接播放', icon: 'none' })
    await load(false)
    trackTask(created.task.taskId)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function submitStoryboard() {
  const raw = sbIdea.value.trim()
  if (!raw) {
    uni.showToast({ title: '请先输入视频创意主题', icon: 'none' })
    return
  }
  submitting.value = true
  try {
    const created = await createTask({
      deviceId: getBoundDevice()?.deviceId,
      kind: 'canvas_create',
      title: `分镜：${raw.slice(0, 14)}`,
      prompt: `${raw}（整体风格：${sbTone.value}，目标镜头数：${sbCount.value}）`,
      payload: { count: sbCount.value, tone: sbTone.value },
    })
    sbIdea.value = ''
    uni.showToast({ title: '正在生成分镜脚本…', icon: 'none' })
    await load(false)
    trackTask(created.task.taskId)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function submitSpeech() {
  const raw = ttsText.value.trim()
  if (!raw) {
    uni.showToast({ title: '请输入要配音的文案', icon: 'none' })
    return
  }
  submitting.value = true
  try {
    const created = await createTask({
      deviceId: getBoundDevice()?.deviceId,
      kind: 'speech',
      title: `配音：${raw.slice(0, 14)}`,
      prompt: raw,
      payload: { speed: ttsSpeed.value, style: ttsStyle.value },
    })
    ttsText.value = ''
    uni.showToast({ title: '正在合成语音…', icon: 'none' })
    await load(false)
    trackTask(created.task.taskId)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function goAssets() {
  uni.navigateTo({ url: '/pages/assets/assets' })
}

function openTask(taskId: string) {
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
}

async function load(manual = false) {
  if (!isWorkspaceConnected()) return
  try {
    const res = await fetchTasks()
    tasks.value = res.items || []
    if (manual) uni.showToast({ title: '已刷新', icon: 'none' })
  } catch (err) {
    if (manual) uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

onShow(() => {
  measureSafeTop()
  theme.value = getTheme()
  if (!ensureLoggedIn()) return
  const wanted = uni.getStorageSync('wuli_studio_tab')
  if (wanted === 'image' || wanted === 'video' || wanted === 'storyboard' || wanted === 'speech' || wanted === 'gallery') {
    activeTab.value = wanted
    uni.removeStorageSync('wuli_studio_tab')
  }
  void load(false)
})

onHide(() => {
  stopAudio()
  stopLivePoll()
})
onUnload(() => {
  stopAudio()
  stopLivePoll()
})
</script>

<style scoped>
.studio-page { padding-bottom: calc(52rpx + var(--window-bottom, 0px)); }
.studio-hero {
  background: var(--hero-grad);
  padding: 12rpx 28rpx 24rpx;
  border-radius: 0 0 40rpx 40rpx;
  color: #FFFFFF;
}
.hero-kicker { display: block; font-size: 19rpx; letter-spacing: 2rpx; opacity: 0.72; font-weight: 600; }
.hero-title { display: block; font-size: 46rpx; font-weight: 800; margin-top: 4rpx; }
.hero-badge { font-size: 22rpx; font-weight: 600; background: rgba(255, 255, 255, 0.18); border: 1rpx solid rgba(255, 255, 255, 0.28); padding: 10rpx 22rpx; border-radius: 999rpx; }
.hero-sub { display: block; font-size: 23rpx; opacity: 0.86; margin: 10rpx 0 22rpx; }

.studio-tabs {
  display: grid; grid-template-columns: repeat(5, 1fr); gap: 6rpx;
  background: rgba(0, 0, 0, 0.18); border-radius: 22rpx; padding: 6rpx;
}
.st-tab { text-align: center; padding: 13rpx 0; border-radius: 17rpx; }
.st-tab-on { background: #FFFFFF; box-shadow: 0 6rpx 16rpx rgba(0, 0, 0, 0.12); }
.st-tab-text { font-size: 23rpx; color: rgba(255, 255, 255, 0.9); font-weight: 500; white-space: nowrap; }
.st-tab-on .st-tab-text { color: var(--accent); font-weight: 700; }

.body-wrap { padding: 24rpx 28rpx 0; }
.card-title { font-size: 29rpx; font-weight: 700; color: var(--text); }
.block { display: block; }
.mb10 { margin-bottom: 12rpx; }
.mb16 { margin-bottom: 18rpx; }
.mt8 { margin-top: 10rpx; }
.mt10 { margin-top: 12rpx; }
.mt20 { margin-top: 22rpx; }
.tall { min-height: 180rpx; }
.submit-btn { width: 100%; margin-top: 24rpx; }
.tip-center { text-align: center; margin-top: 14rpx; font-size: 21rpx; line-height: 1.45; }
.text-link { font-size: 23rpx; color: var(--accent); font-weight: 600; }

.chip-scroll { white-space: nowrap; width: 100%; }
.chip-row { display: inline-flex; align-items: center; gap: 10rpx; padding-right: 8rpx; }
.chip-wrap { display: flex; flex-wrap: wrap; gap: 10rpx; }
.opt-chip { padding: 10rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 23rpx; border: 1rpx solid transparent; white-space: nowrap; flex-shrink: 0; line-height: 1.3; }
.opt-chip-on { background: var(--accent-soft); color: var(--accent); font-weight: 600; border-color: var(--accent); }

.ratio-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10rpx; }
.ratio-card { background: var(--surface-muted); border-radius: 18rpx; padding: 16rpx 6rpx; text-align: center; border: 2rpx solid transparent; }
.ratio-on { background: var(--accent-soft); border-color: var(--accent); }
.ratio-label { display: block; font-size: 26rpx; font-weight: 700; color: var(--text); }
.ratio-on .ratio-label { color: var(--accent); }
.ratio-desc { display: block; font-size: 19rpx; color: var(--muted); margin-top: 4rpx; }

.ref-row { margin-top: 20rpx; }
.no-top { margin-top: 0; }
.ref-picker {
  display: flex; align-items: center; gap: 14rpx;
  padding: 18rpx 22rpx; border-radius: 20rpx;
  background: var(--surface-muted); border: 2rpx dashed var(--line-strong);
}
.ref-plus { width: 44rpx; height: 44rpx; line-height: 44rpx; text-align: center; border-radius: 12rpx; background: var(--surface); color: var(--accent); font-size: 30rpx; font-weight: 600; flex-shrink: 0; }
.ref-hint { font-size: 23rpx; color: var(--text-2); }
.ref-picked { display: flex; align-items: center; gap: 16rpx; padding: 12rpx 18rpx; border-radius: 20rpx; background: var(--accent-soft); }
.ref-thumb { width: 76rpx; height: 76rpx; border-radius: 14rpx; flex-shrink: 0; background: var(--surface); }
.ref-meta { flex: 1; min-width: 0; }
.ref-title { display: block; font-size: 24rpx; font-weight: 600; color: var(--accent); }

.count-row { display: flex; gap: 10rpx; flex-wrap: wrap; }
.count-pill { flex: 1; text-align: center; min-width: 130rpx; padding: 14rpx 10rpx; border-radius: 18rpx; background: var(--surface-muted); color: var(--text-2); font-size: 23rpx; font-weight: 500; border: 2rpx solid transparent; }
.count-on { background: var(--accent-soft); color: var(--accent); font-weight: 700; border-color: var(--accent); }
.param-two-row { display: flex; flex-direction: column; }
.adv-toggle { margin-top: 18rpx; }

.sec-head { margin: 8rpx 6rpx 14rpx; }
.sec-title { font-size: 28rpx; font-weight: 700; color: var(--text); }

.idea-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14rpx; margin-bottom: 10rpx; }
.idea-card { background: var(--surface); border-radius: 24rpx; padding: 20rpx 22rpx; border: 1rpx solid var(--line); box-shadow: var(--shadow-xs); }
.idea-tag { font-size: 19rpx; color: var(--gold); background: var(--gold-soft); padding: 4rpx 12rpx; border-radius: 999rpx; font-weight: 600; }
.idea-title { display: block; font-size: 26rpx; font-weight: 700; color: var(--text); margin: 12rpx 0 6rpx; }
.idea-desc { display: block; font-size: 21rpx; color: var(--text-2); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

.tpl-line { display: flex; align-items: center; justify-content: space-between; padding: 18rpx 0; border-top: 1rpx solid var(--line); gap: 14rpx; }
.tpl-line:first-of-type { border-top: none; }
.tpl-main { flex: 1; min-width: 0; }
.tpl-name { font-size: 26rpx; font-weight: 600; color: var(--text); }

.audio-row { display: flex; align-items: center; gap: 16rpx; padding: 18rpx 0; }
.play-btn { width: 64rpx; height: 64rpx; border-radius: 50%; background: var(--accent); color: var(--accent-ink); display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.play-icon { font-size: 24rpx; font-weight: 700; }
.audio-main { flex: 1; min-width: 0; }
.audio-name { font-size: 26rpx; font-weight: 600; color: var(--text); display: block; }

.gallery-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16rpx; }
.gal-card { background: var(--surface); border-radius: 26rpx; overflow: hidden; border: 1rpx solid var(--line); box-shadow: var(--shadow-xs); }
.gal-img { width: 100%; height: 240rpx; display: block; background: var(--surface-muted); }
.gal-cover { height: 240rpx; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12rpx; background: var(--accent-soft); color: var(--accent); }
.gc-audio { background: var(--purple-soft); color: var(--purple); }
.gc-video { background: var(--blue-soft); color: var(--blue); }
.gal-cover-tag { font-size: 24rpx; font-weight: 700; }
.gal-play { font-size: 40rpx; }
.gal-info { padding: 16rpx 18rpx; }
.gal-title { display: block; font-size: 25rpx; font-weight: 600; color: var(--text); flex: 1; min-width: 0; }
.gal-save { font-size: 21rpx; color: var(--accent); font-weight: 600; margin-left: 10rpx; flex-shrink: 0; }
.gal-meta { display: block; font-size: 20rpx; color: var(--muted); margin-top: 4rpx; }

.live-card { border-color: rgba(27, 77, 67, 0.22); }
.live-head-left { display: flex; align-items: center; gap: 12rpx; }
.live-dot { width: 14rpx; height: 14rpx; border-radius: 50%; flex-shrink: 0; }
.live-pulse { background: var(--accent); animation: pulse 1.1s ease-in-out infinite; }
.live-ok { background: var(--ok); }
.live-bad { background: var(--danger); }
@keyframes pulse { 0%, 100% { transform: scale(0.8); opacity: 0.45; } 50% { transform: scale(1.2); opacity: 1; } }
.danger-link { font-size: 23rpx; color: var(--danger); font-weight: 600; }
.live-media-wrap { margin: 12rpx 0 14rpx; }
.live-img { width: 100%; border-radius: 20rpx; display: block; background: var(--surface-muted); }
.live-video { width: 100%; height: 390rpx; border-radius: 20rpx; background: #121211; display: block; }
.live-ops { display: flex; gap: 14rpx; margin-top: 14rpx; }
.flex1 { flex: 1; margin: 0; }
.live-audio-bar { display: flex; align-items: center; gap: 16rpx; padding: 16rpx 18rpx; background: var(--surface-muted); border-radius: 20rpx; margin: 10rpx 0 14rpx; }
.live-md { background: var(--surface-muted); border-radius: 18rpx; padding: 18rpx 20rpx; margin-top: 8rpx; }
.err-copy { display: block; color: var(--danger); font-size: 24rpx; line-height: 1.5; margin-top: 8rpx; }
.live-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 14rpx; padding-top: 12rpx; border-top: 1rpx solid var(--line); }

.rec-row { display: flex; align-items: center; justify-content: space-between; padding: 20rpx 0; gap: 12rpx; }
.row-line { border-top: 1rpx solid var(--line); }
.rec-main { flex: 1; min-width: 0; }
.rec-title { display: block; font-size: 26rpx; font-weight: 600; color: var(--text); }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.state-pill { font-size: 20rpx; padding: 5rpx 14rpx; border-radius: 999rpx; flex-shrink: 0; font-weight: 600; }
.state-pill.ok { background: var(--ok-soft); color: var(--ok); }
.state-pill.bad { background: var(--danger-soft); color: var(--danger); }
.state-pill.warn { background: var(--warn-soft); color: var(--warn); }
.state-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.empty-mini { text-align: center; padding: 30rpx 0; }
.empty-box { text-align: center; padding: 56rpx 28rpx; }
.empty-title { display: block; font-size: 30rpx; font-weight: 700; color: var(--text); margin-bottom: 10rpx; }
</style>
