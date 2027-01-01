<template>
  <view :class="['shell page', themeCls]">
    <!-- 顶部极简导航栏：话题抽屉 | 当前标题+设备 | 搜索/新建 -->
    <view class="top-bar" :style="{ paddingTop: topPadPx + 'px' }">
      <view class="icon-btn" hover-class="tap-fade" @click="openDrawer">
        <text class="icon-glyph">≡</text>
      </view>

      <view class="top-center" @click="onDeviceTap">
        <text class="top-title ellipsis">{{ activeConvTitle }}</text>
        <view class="top-sub">
          <view :class="['status-dot', device && device.online ? 'on' : 'off']" />
          <text class="top-sub-text ellipsis">
            {{ device ? device.name : '未连电脑' }}{{ hasActive ? ' · 生成中' : '' }}
          </text>
          <text v-if="devices.length > 1" class="top-caret">▾</text>
        </view>
      </view>

      <view class="top-right">
        <view class="icon-btn" hover-class="tap-fade" @click="showChatSearch = !showChatSearch">
          <text class="icon-glyph-sm">⌕</text>
        </view>
        <view class="icon-btn" hover-class="tap-fade" @click="onNewConversation">
          <text class="icon-glyph">＋</text>
        </view>
      </view>
    </view>

    <!-- 快捷搜索当前对话条 -->
    <view v-if="showChatSearch" class="chat-search-bar">
      <input
        v-model="chatKeyword"
        class="chat-search-input"
        placeholder="搜索当前话题消息…"
        confirm-type="search"
      />
      <text class="chat-search-cancel" @click="chatKeyword = ''; showChatSearch = false">收起</text>
    </view>

    <!-- 离线 / 同步异常柔和提示条 -->
    <view v-if="statusNotice" class="notice-bar">
      <text class="notice-text ellipsis">{{ statusNotice }}</text>
      <text class="notice-retry" @click="loadTasks(true)">重试</text>
    </view>

    <!-- 聊天滚动流 -->
    <view class="stream-wrap">
    <scroll-view
      scroll-y
      class="stream"
      :scroll-into-view="scrollTargetId"
      scroll-with-animation
      @scroll="onStreamScroll"
      @scrolltolower="isNearBottom = true"
    >
      <!-- 空态欢迎卡片 -->
      <view v-if="chatTimeline.length === 0 && !optimisticPrompt" class="empty-wrap">
        <view class="empty-badge">W</view>
        <text class="empty-title">今天想一起完成什么？</text>
        <text class="empty-sub">与网页端、桌面端共享同一段连续对话 · 密钥留在本机</text>
        <view class="quick-grid">
          <view
            v-for="tpl in starterTemplates"
            :key="tpl.id"
            class="quick-card"
            hover-class="tap-fade"
            @click="applyTemplate(tpl)"
          >
            <text class="quick-title">{{ tpl.title }}</text>
            <text class="quick-desc">{{ tpl.desc }}</text>
          </view>
        </view>
      </view>

      <!-- 时间线消息流 -->
      <view v-for="entry in chatTimeline" :key="entry.key" class="msg-block">
        <view v-if="entry.showDate" class="date-divider">
          <text class="date-pill">{{ entry.dateLabel }}</text>
        </view>

        <!-- 跨端同步消息（网页端 / 桌面端 / 离线小程序直发） -->
        <template v-if="entry.kind === 'web_msg'">
          <view
            :class="[entry.msg.role === 'user' ? 'bubble-user' : 'bubble-ai']"
            @longpress="openMessageMenu(entry.msg.content)"
          >
            <text v-if="entry.msg.role === 'user'" class="user-text" selectable>{{ entry.msg.content }}</text>
            <MdView v-else :content="entry.msg.content" />
          </view>
          <text :class="['meta-line', entry.msg.role === 'user' ? 'meta-right' : '']">
            {{ messageSourceLabel(entry.msg.source) }}<text v-if="entry.ts"> · {{ formatRelativeTime(entry.ts) }}</text>
          </text>
        </template>

        <!-- 任务 / 对话卡片（支持伪流式吐字、中断取消、远程审批、Diff 渲染、产物预览与播放） -->
        <template v-else>
          <view
            class="bubble-user"
            @click="openTask(entry.task.taskId)"
            @longpress="openMessageMenu(entry.task.prompt, entry.task)"
          >
            <text class="user-text" selectable>{{ entry.task.prompt }}</text>
          </view>
          <view class="meta-row meta-right">
            <text v-if="entry.task.kind !== 'agent'" class="meta-tag">{{ kindLabel(entry.task.kind) }}</text>
            <text class="meta-line">
              {{ statusLabel(entry.task.status) }}<text v-if="entry.ts"> · {{ formatRelativeTime(entry.ts) }}</text>
            </text>
          </view>

          <view
            class="bubble-ai"
            @click="openTask(entry.task.taskId)"
            @longpress="openMessageMenu(entry.task.resultText || entry.task.error || '', entry.task)"
          >
            <!-- 有流式或最终正文 -->
            <template v-if="entry.task.resultText">
              <MdView :content="entry.task.resultText" :streaming="isActiveStatus(entry.task.status)" />
            </template>
            <text v-else-if="entry.task.error" class="err-text">{{ entry.task.error }}</text>
            <view v-else class="thinking-row">
              <view class="dot-pulse" />
              <text class="muted">{{ entry.task.status === 'queued' ? '等待工作区领取…' : '正在思考…' }}</text>
            </view>

            <!-- 远程审批 -->
            <view v-if="entry.task.pendingApproval" class="approval-box" @click.stop>
              <text class="approval-tag">需要确认</text>
              <text class="approval-title">{{ entry.task.pendingApproval.title }}</text>
              <text class="muted block">{{ entry.task.pendingApproval.detail }}</text>
              <view class="approval-actions">
                <button class="btn-danger-soft flex1" @click="decide(entry.task.pendingApproval.approvalId, false)">拒绝</button>
                <button class="btn-accent flex1" @click="decide(entry.task.pendingApproval.approvalId, true)">允许执行</button>
              </view>
            </view>

            <!-- 产物展示：图片直览+保存 / 视频播放 / 音频内置播放 / 其他签名直链复制 -->
            <view v-if="entry.task.artifacts && entry.task.artifacts.length" class="art-list" @click.stop>
              <view v-for="(art, idx) in entry.task.artifacts" :key="idx" class="art-item">
                <view v-if="art.kind === 'image' && art.url" class="art-img-box">
                  <image
                    :src="resolveFileUrl(art.url)"
                    mode="aspectFill"
                    class="art-thumb"
                    @click="previewImage(art.url)"
                  />
                  <text class="art-save-tag" @click.stop="saveImage(art.url)">保存</text>
                </view>
                <view v-else-if="art.kind === 'video' && art.url" class="art-video-box">
                  <video
                    :src="resolveFileUrl(art.url)"
                    controls
                    object-fit="contain"
                    class="art-video"
                  />
                  <view class="art-video-ops">
                    <text class="mini-action" @click="saveVideo(art.url)">保存视频</text>
                    <text class="mini-action" @click="copyTextWithToast(resolveFileUrl(art.url), '已复制视频链接')">复制链接</text>
                  </view>
                </view>
                <view v-else class="art-chip" @click="openArtifact(art)">
                  <text class="art-chip-icon">{{ art.kind === 'audio' ? (playingUrl === resolveFileUrl(art.url) ? '■' : '▶') : '↗' }}</text>
                  <text class="art-chip-text ellipsis">{{ artifactKindLabel(art.kind) }} · {{ art.title }}</text>
                </view>
              </view>
            </view>

            <!-- 快捷操作条 -->
            <view class="ai-ops" @click.stop>
              <text
                v-if="isActiveStatus(entry.task.status)"
                class="mini-action danger-text"
                @click="stopTask(entry.task.taskId)"
              >停止生成</text>
              <text
                v-if="entry.task.resultText"
                class="mini-action"
                @click="copyTextWithToast(stripMarkdown(entry.task.resultText), '已复制纯文本')"
              >复制</text>
              <text v-if="entry.task.resultText" class="mini-action" @click="followUp(entry.task)">追问</text>
              <text v-if="entry.task.resultText" class="mini-action" @click="speakTaskResult(entry.task)">朗读</text>
              <text
                v-if="entry.task.status === 'failed' || entry.task.status === 'canceled' || entry.task.status === 'succeeded'"
                class="mini-action"
                @click="retryTask(entry.task)"
              >重试</text>
              <text
                v-if="entry.task.resultText || entry.task.prompt"
                class="mini-action"
                @click="saveAsMemory(entry.task)"
              >存记忆</text>
            </view>
          </view>
        </template>
      </view>

      <!-- 乐观上屏占位（发出去立刻看见） -->
      <view v-if="optimisticPrompt" class="msg-block">
        <view class="bubble-user">
          <text class="user-text">{{ optimisticPrompt }}</text>
        </view>
        <text class="meta-line meta-right">发送中…</text>
      </view>

      <view id="chat-bottom-anchor" class="bottom-anchor" />
    </scroll-view>

    <!-- 上翻看历史时浮出的「回到底部」胶囊 -->
    <view v-if="!isNearBottom && chatTimeline.length > 0" class="jump-bottom" hover-class="tap-fade" @click="forceScrollToBottom">
      <text class="jump-bottom-text">↓ 回到底部</text>
    </view>
    </view>

    <!-- 底部精致输入控制台 -->
    <view class="composer">
      <!-- 附件预览条（拍照识图 / 文件上传后等待发送） -->
      <view v-if="pendingAttachment" class="attach-preview">
        <text class="attach-text ellipsis">
          {{ pendingAttachment.kind === 'image' ? '图片' : '文件' }}：{{ pendingAttachment.filename }}
        </text>
        <text class="attach-remove" @click="pendingAttachment = null">×</text>
      </view>

      <!-- 单行工具胶囊：模型 | 知识库 | 风格 | 更多模式 -->
      <scroll-view scroll-x class="tool-scroll" :show-scrollbar="false">
        <view class="tool-row">
          <view class="tool-pill" @click="openModelSheet">
            <text class="tool-pill-dot" />
            <text class="tool-pill-text">{{ selectedModelLabel }}</text>
            <text class="tool-pill-caret">▾</text>
          </view>

          <view
            :class="['tool-pill', useKb ? 'tool-pill-on' : '']"
            @click="useKb = !useKb"
          >
            <text class="tool-pill-text">{{ useKb ? '知识库 · 开' : '知识库' }}</text>
          </view>

          <view
            :class="['tool-pill', replyStyle !== 'balanced' ? 'tool-pill-on' : '']"
            @click="pickStyle"
          >
            <text class="tool-pill-text">风格 · {{ replyStyleLabel(replyStyle) }}</text>
          </view>

          <view
            :class="['tool-pill', activeKind !== 'agent' ? 'tool-pill-on' : '']"
            @click="pickMode"
          >
            <text class="tool-pill-text">{{ activeKind === 'agent' ? '模式 · 对话' : kindLabel(activeKind) }}</text>
          </view>

          <view class="tool-pill" @click="goTemplates">
            <text class="tool-pill-text">模板</text>
          </view>
        </view>
      </scroll-view>

      <!-- 输入框行 -->
      <view class="input-card">
        <view :class="['plus-btn', showPlusPanel ? 'plus-btn-on' : '']" hover-class="tap-fade" @click="showPlusPanel = !showPlusPanel">
          <text class="plus-glyph">{{ showPlusPanel ? '×' : '＋' }}</text>
        </view>
        <textarea
          v-model="prompt"
          class="chat-textarea"
          auto-height
          maxlength="2000"
          :placeholder="inputPlaceholder"
          :show-confirm-bar="false"
          @focus="showPlusPanel = false"
          @input="onDraftInput"
        />
        <button
          v-if="hasActive && !prompt.trim()"
          class="send-btn stop-btn"
          hover-class="tap-fade"
          @click="stopLatestActive"
        >
          ■
        </button>
        <button
          v-else
          :class="['send-btn', (!prompt.trim() && !pendingAttachment) || submitting ? 'send-dim' : '']"
          :disabled="submitting"
          hover-class="tap-fade"
          @click="submit"
        >
          {{ submitting ? '…' : '↑' }}
        </button>
      </view>

      <!-- 可视化 8 宫格功能扩展面板 -->
      <view v-if="showPlusPanel" class="plus-panel">
        <view
          v-for="item in plusTools"
          :key="item.label"
          class="plus-tile"
          hover-class="tap-fade"
          @click="runPlusTool(item.action)"
        >
          <view class="plus-tile-icon" :style="{ background: item.bg }">
            <text class="plus-tile-glyph" :style="{ color: item.color }">{{ item.icon }}</text>
          </view>
          <text class="plus-tile-label">{{ item.label }}</text>
        </view>
      </view>
    </view>

    <!-- 侧滑话题抽屉 -->
    <view v-if="showDrawer" class="drawer-mask" @click="showDrawer = false">
      <view class="drawer-panel" @click.stop>
        <view class="drawer-head">
          <text class="drawer-title">话题</text>
          <view class="drawer-new" hover-class="tap-fade" @click="onNewConversation">＋ 新对话</view>
        </view>

        <input
          v-model="convQuery"
          class="drawer-search"
          placeholder="搜索话题…"
          confirm-type="search"
        />

        <scroll-view scroll-y class="drawer-list">
          <view
            v-for="conv in filteredConversations"
            :key="conv.conversationId"
            :class="['conv-item', conv.conversationId === activeConvId ? 'conv-active' : '']"
            @click="selectConversation(conv)"
            @longpress="openConvMenu(conv)"
          >
            <view class="conv-main">
              <text v-if="conv.pinned" class="pin-badge">置顶</text>
              <text class="conv-title ellipsis">{{ conv.title }}</text>
            </view>
            <text class="conv-time">{{ formatRelativeTime(conv.updatedAt) }}</text>
          </view>
          <view v-if="filteredConversations.length === 0" class="drawer-empty">
            <text class="muted">没有匹配的话题</text>
          </view>
        </scroll-view>

        <view class="drawer-foot">
          <button class="btn-soft export-btn" @click="exportCurrentChat">导出当前对话（Markdown）</button>
          <text class="muted block mt8">长按话题可置顶、重命名或删除</text>
        </view>
      </view>
    </view>

    <!-- 模型选择弹层（仅展示后端上报的模型元数据，绝不含 API Key） -->
    <view v-if="showModelSheet" class="modal-mask" @click="showModelSheet = false">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
        <view class="row-between mb12">
          <text class="modal-title">选择模型</text>
          <text class="muted" @click="showModelSheet = false">关闭</text>
        </view>
        <text class="muted block mb16">仅切换工作区路由标识，所有 API 密钥始终安全保存在电脑/服务端。</text>

        <view
          :class="['model-row', !selectedModel ? 'model-row-on' : '']"
          @click="chooseModel(null)"
        >
          <view class="model-info">
            <text class="model-name">跟随网页端默认</text>
            <text class="muted block">{{ device?.defaultModel?.label || '自动使用工作区当前默认模型' }}</text>
          </view>
          <text v-if="!selectedModel" class="model-check">✓</text>
        </view>

        <view
          v-for="m in availableModels"
          :key="`${m.provider}:${m.model}`"
          :class="['model-row', selectedModel && selectedModel.provider === m.provider && selectedModel.model === m.model ? 'model-row-on' : '']"
          @click="chooseModel(m)"
        >
          <view class="model-info">
            <text class="model-name">{{ m.label }}</text>
            <text class="muted block">{{ m.provider }} · {{ m.model }}</text>
          </view>
          <text
            v-if="selectedModel && selectedModel.provider === m.provider && selectedModel.model === m.model"
            class="model-check"
          >✓</text>
        </view>

        <view v-if="availableModels.length === 0" class="empty-model">
          <text class="muted">当前工作区暂未上报可选模型列表，将使用默认模型。</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { computed, nextTick, ref } from 'vue'
import {
  cancelTask,
  createConversation,
  createTask,
  deleteConversation,
  fetchChatMessages,
  fetchConversations,
  fetchDevices,
  fetchTasks,
  getBoundDevice,
  getUserToken,
  isWorkspaceConnected,
  postChatMessage,
  resolveApproval,
  resolveFileUrl,
  setBoundDevice,
  updateConversation,
  uploadFileBase64,
  upsertRemoteMemory,
  type CrossChatMessage,
  type MobileArtifact,
  type MobileDevice,
  type MobileTask,
  type RelayConversation,
  type RelayModelOption,
  type RelayTaskKind,
} from '../../api/relay'
import MdView from '../../components/MdView.vue'
import { ensureLoggedIn } from '../../utils/auth-guard'
import {
  exportTimelineToMarkdown,
  mergeChatTimeline,
  messageSourceLabel,
  REPLY_STYLES,
  replyStyleLabel,
  type ReplyStyle,
} from '../../utils/chat'
import {
  artifactKindLabel,
  copyTextWithToast,
  formatRelativeTime,
  isActiveStatus,
  kindLabel,
  statusLabel,
} from '../../utils/format'
import { stripMarkdown } from '../../utils/markdown'
import { previewMediaImage, saveMediaImageToAlbum, saveMediaVideoToAlbum } from '../../utils/media'
import { getHeaderTopPaddingPx } from '../../utils/safe-area'
import {
  getAllTemplates,
  getChatDraft,
  getPrefs,
  saveMemory,
  setChatDraft,
  toggleBookmarkTask,
  type MobilePrefs,
  type PromptTemplate,
} from '../../utils/storage'
import { getTheme, themeClass, type MobileTheme } from '../../utils/theme'

const KEY_CONV_ID = 'wuli_active_conversation_id'
const KEY_MODEL = 'wuli_selected_model'

const plusTools = [
  { label: '拍照识图', icon: '拍', color: '#1B4D43', bg: 'rgba(27, 77, 67, 0.12)', action: 'image' },
  { label: '上传资料', icon: '档', color: '#2563A6', bg: 'rgba(37, 99, 166, 0.12)', action: 'doc' },
  { label: 'AI 绘图', icon: '画', color: '#B45309', bg: 'rgba(200, 150, 62, 0.16)', action: 'studio_image' },
  { label: 'AI 视频', icon: '影', color: '#B03A3A', bg: 'rgba(180, 56, 56, 0.12)', action: 'studio_video' },
  { label: '语音配音', icon: '声', color: '#644A9A', bg: 'rgba(100, 74, 154, 0.12)', action: 'studio_tts' },
  { label: '每日简报', icon: '报', color: '#9A5B13', bg: 'rgba(154, 91, 19, 0.12)', action: 'briefing' },
  { label: '场景模板', icon: '模', color: '#0F766E', bg: 'rgba(15, 118, 110, 0.12)', action: 'templates' },
  { label: '清空草稿', icon: '清', color: '#475569', bg: 'rgba(71, 85, 105, 0.12)', action: 'clear' },
]

interface PendingAttachment {
  kind: 'image' | 'file'
  fileId: string
  filename: string
  signedPath: string
  mime: string
}

const theme = ref<MobileTheme>('light')
const themeCls = computed(() => themeClass(theme.value))
const topPadPx = ref(12)
const showPlusPanel = ref(false)
const showChatSearch = ref(false)
const chatKeyword = ref('')
const isNearBottom = ref(true)
const syncError = ref('')
let maxScrollTopSeen = 0

function measureSafeTop() {
  topPadPx.value = getHeaderTopPaddingPx(12)
}

const statusNotice = computed(() => {
  if (syncError.value) return `同步异常：${syncError.value}`
  if (device.value && !device.value.online) return `${device.value.name} 当前离线，发送的消息会自动排队等待执行`
  return ''
})
const connected = ref(false)
const devices = ref<MobileDevice[]>([])
const device = ref<MobileDevice | null>(null)
const prefs = ref<MobilePrefs>({ defaultKind: 'agent', autoPoll: true })

const conversations = ref<RelayConversation[]>([])
const activeConvId = ref('default')
const showDrawer = ref(false)
const convQuery = ref('')

const activeKind = ref<RelayTaskKind>('agent')
const replyStyle = ref<ReplyStyle>('balanced')
const useKb = ref(false)
const selectedModel = ref<RelayModelOption | null>(null)
const showModelSheet = ref(false)

const prompt = ref('')
const optimisticPrompt = ref('')
const pendingAttachment = ref<PendingAttachment | null>(null)
const submitting = ref(false)
const tasks = ref<MobileTask[]>([])
const webMessages = ref<CrossChatMessage[]>([])
const starterTemplates = ref<PromptTemplate[]>([])
const scrollTargetId = ref('')
const playingUrl = ref('')

let pollTimer: ReturnType<typeof setInterval> | null = null
let currentPollMs = 0
let lastTimelineCount = 0
let audioCtx: ReturnType<typeof uni.createInnerAudioContext> | null = null

const hasActive = computed(() => tasks.value.some((t) => isActiveStatus(t.status)))

const availableModels = computed<RelayModelOption[]>(() => device.value?.models || [])

const selectedModelLabel = computed(() => selectedModel.value?.label || '跟随网页端')

const activeConvTitle = computed(() => {
  const found = conversations.value.find((c) => c.conversationId === activeConvId.value)
  return found?.title || '默认对话'
})

const filteredConversations = computed(() => {
  const kw = convQuery.value.trim().toLowerCase()
  const list = conversations.value
  if (!kw) return list
  return list.filter((c) => c.title.toLowerCase().includes(kw))
})

const inputPlaceholder = computed(() => {
  const map: Record<RelayTaskKind, string> = {
    agent: '发消息或指挥电脑…',
    kb_search: '搜索电脑端知识库…',
    kb_upload: '补充入库说明…',
    canvas_create: '描述视频主题，生成分镜…',
    canvas_render: '输入导出说明…',
    image_gen: '描述你想生成的画面…',
    video_gen: '描述你想生成的短视频画面…',
    speech: '输入要合成为语音的文案…',
    briefing: '查看或总结今日工作进展…',
  }
  return map[activeKind.value] || '发消息…'
})

const chatTimeline = computed(() => {
  const merged = mergeChatTimeline(tasks.value, webMessages.value)
  const kw = chatKeyword.value.trim().toLowerCase()
  if (!kw) return merged
  return merged.filter((entry) => {
    if (entry.kind === 'web_msg') return entry.msg.content.toLowerCase().includes(kw)
    return (entry.task.prompt + ' ' + entry.task.resultText).toLowerCase().includes(kw)
  })
})

function scrollToBottom(force = false) {
  if (!force && !isNearBottom.value) return
  scrollTargetId.value = ''
  void nextTick(() => {
    scrollTargetId.value = 'chat-bottom-anchor'
    isNearBottom.value = true
  })
}

function forceScrollToBottom() {
  scrollToBottom(true)
}

function onStreamScroll(evt: { detail?: { scrollTop?: number; scrollHeight?: number } }) {
  const top = Number(evt?.detail?.scrollTop ?? 0)
  if (top > maxScrollTopSeen) maxScrollTopSeen = top
  // 用户向上滚动超过 160px 时停止自动拉底并显示「回到底部」按钮
  isNearBottom.value = maxScrollTopSeen - top < 160
}

function exportCurrentChat() {
  if (chatTimeline.value.length === 0) {
    uni.showToast({ title: '当前话题暂无可导出内容', icon: 'none' })
    return
  }
  const md = exportTimelineToMarkdown(activeConvTitle.value, chatTimeline.value)
  showDrawer.value = false
  copyTextWithToast(md, '已复制 Markdown 对话')
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
    currentPollMs = 0
  }
}

/** 活跃任务 1.2s 高频伪流式刷新；空闲 4s 低频同步跨端消息。 */
function syncPolling() {
  if (!connected.value || !prefs.value.autoPoll) {
    stopPolling()
    return
  }
  const desired = hasActive.value ? 1200 : 4000
  if (pollTimer && currentPollMs === desired) return
  stopPolling()
  currentPollMs = desired
  pollTimer = setInterval(() => void loadTasks(false), desired)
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

function playAudioUrl(rawUrl: string) {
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

function previewImage(rawUrl: string) {
  previewMediaImage(rawUrl)
}

function saveImage(rawUrl: string) {
  saveMediaImageToAlbum(rawUrl)
}

function saveVideo(rawUrl: string) {
  saveMediaVideoToAlbum(rawUrl)
}

function openArtifact(art: MobileArtifact) {
  if (art.kind === 'image') {
    previewImage(art.url)
    return
  }
  if (art.kind === 'audio') {
    playAudioUrl(art.url)
    return
  }
  copyTextWithToast(resolveFileUrl(art.url), '已复制签名链接')
}

async function loadConversations() {
  if (!getUserToken()) {
    conversations.value = [{
      conversationId: 'default',
      userId: '',
      title: '默认对话',
      pinned: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }]
    return
  }
  try {
    const res = await fetchConversations()
    conversations.value = res.items || []
    if (
      conversations.value.length > 0 &&
      !conversations.value.some((c) => c.conversationId === activeConvId.value)
    ) {
      activeConvId.value = conversations.value[0].conversationId
      uni.setStorageSync(KEY_CONV_ID, activeConvId.value)
    }
  } catch {
    // 忽略旧服务端暂未支持多话题
  }
}

function openDrawer() {
  showDrawer.value = true
  void loadConversations()
}

async function selectConversation(conv: RelayConversation) {
  activeConvId.value = conv.conversationId
  uni.setStorageSync(KEY_CONV_ID, conv.conversationId)
  showDrawer.value = false
  lastTimelineCount = 0
  tasks.value = []
  webMessages.value = []
  await loadTasks(true)
}

function onNewConversation() {
  if (!getUserToken()) {
    uni.showToast({ title: '请先登录统一账号', icon: 'none' })
    return
  }
  uni.showModal({
    title: '新建话题',
    editable: true,
    placeholderText: '例如：周报整理 / 视频脚本',
    success: async (res) => {
      if (!res.confirm) return
      const title = (res.content || '').trim() || '新对话'
      try {
        const created = await createConversation(title)
        await loadConversations()
        await selectConversation(created.item)
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' })
      }
    },
  })
}

function openConvMenu(conv: RelayConversation) {
  const actions = [conv.pinned ? '取消置顶' : '置顶话题', '重命名']
  if (conv.conversationId !== 'default') actions.push('删除话题')
  uni.showActionSheet({
    itemList: actions,
    success: async (res) => {
      const label = actions[res.tapIndex]
      try {
        if (label === '置顶话题' || label === '取消置顶') {
          await updateConversation(conv.conversationId, { pinned: !conv.pinned })
          await loadConversations()
        } else if (label === '重命名') {
          uni.showModal({
            title: '重命名话题',
            editable: true,
            content: conv.title,
            success: async (mRes) => {
              if (!mRes.confirm || !(mRes.content || '').trim()) return
              await updateConversation(conv.conversationId, { title: mRes.content.trim() })
              await loadConversations()
            },
          })
        } else if (label === '删除话题') {
          await deleteConversation(conv.conversationId)
          if (activeConvId.value === conv.conversationId) {
            activeConvId.value = 'default'
            uni.setStorageSync(KEY_CONV_ID, 'default')
          }
          await loadConversations()
          await loadTasks(false)
        }
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' })
      }
    },
  })
}

function openModelSheet() {
  showModelSheet.value = true
}

function chooseModel(model: RelayModelOption | null) {
  selectedModel.value = model
  if (!model) uni.removeStorageSync(KEY_MODEL)
  else uni.setStorageSync(KEY_MODEL, model)
  showModelSheet.value = false
  uni.showToast({ title: model ? `已切换至 ${model.label}` : '跟随网页端默认', icon: 'none' })
}

function pickStyle() {
  uni.showActionSheet({
    itemList: REPLY_STYLES.map((s) => `${s.label} · ${s.desc}`),
    success: (res) => {
      const picked = REPLY_STYLES[res.tapIndex]
      if (picked) replyStyle.value = picked.value
    },
  })
}

function pickMode() {
  const options: Array<{ value: RelayTaskKind; label: string }> = [
    { value: 'agent', label: '智能对话' },
    { value: 'kb_search', label: '搜资料库' },
    { value: 'canvas_create', label: '写视频分镜' },
    { value: 'speech', label: '语音合成' },
    { value: 'briefing', label: '生成每日简报' },
  ]
  uni.showActionSheet({
    itemList: options.map((o) => o.label),
    success: (res) => {
      const picked = options[res.tapIndex]
      if (!picked) return
      activeKind.value = picked.value
      if (picked.value === 'briefing') {
        prompt.value = '请帮我汇总近期的对话、任务与待办情况'
        void submit()
      }
    },
  })
}

function runPlusTool(action: string) {
  showPlusPanel.value = false
  if (action === 'image') return void pickAndUploadImage()
  if (action === 'doc') return void pickAndUploadDoc()
  if (action === 'studio_image') {
    uni.setStorageSync('wuli_studio_tab', 'image')
    uni.switchTab({ url: '/pages/studio/studio' })
    return
  }
  if (action === 'studio_video') {
    uni.setStorageSync('wuli_studio_tab', 'video')
    uni.switchTab({ url: '/pages/studio/studio' })
    return
  }
  if (action === 'studio_tts') {
    uni.setStorageSync('wuli_studio_tab', 'speech')
    uni.switchTab({ url: '/pages/studio/studio' })
    return
  }
  if (action === 'briefing') {
    activeKind.value = 'briefing'
    prompt.value = '请帮我汇总近期的对话、任务与待办情况'
    void submit()
    return
  }
  if (action === 'templates') return goTemplates()
  if (action === 'clear') {
    prompt.value = ''
    pendingAttachment.value = null
    setChatDraft('')
    uni.showToast({ title: '已清空草稿', icon: 'none' })
  }
}

function openAttachSheet() {
  showPlusPanel.value = !showPlusPanel.value
}

function readLocalFileAsBase64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // #ifdef MP-WEIXIN
    const fs = uni.getFileSystemManager()
    fs.readFile({
      filePath,
      encoding: 'base64',
      success: (res) => resolve(String(res.data || '')),
      fail: (err) => reject(new Error(err.errMsg || '读取文件失败')),
    })
    // #endif
    // #ifndef MP-WEIXIN
    reject(new Error('当前平台暂不支持直传本地文件，请在微信小程序内使用'))
    // #endif
  })
}

async function pickAndUploadImage() {
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success: async (res) => {
      const path = res.tempFilePaths?.[0]
      if (!path) return
      uni.showLoading({ title: '上传图片…' })
      try {
        const base64 = await readLocalFileAsBase64(path)
        const ext = path.toLowerCase().endsWith('.png') ? 'png' : 'jpg'
        const uploaded = await uploadFileBase64({
          filename: `photo-${Date.now()}.${ext}`,
          mime: ext === 'png' ? 'image/png' : 'image/jpeg',
          base64,
        })
        pendingAttachment.value = {
          kind: 'image',
          fileId: uploaded.fileId,
          filename: uploaded.filename,
          signedPath: uploaded.signedPath,
          mime: uploaded.mime,
        }
        uni.showToast({ title: '图片已就绪，补充问题后发送', icon: 'none' })
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
}

async function pickAndUploadDoc() {
  // #ifdef MP-WEIXIN
  const wxApi = (globalThis as { wx?: { chooseMessageFile?: Function } }).wx
  if (!wxApi?.chooseMessageFile) {
    uni.showToast({ title: '当前微信基础库不支持选文件', icon: 'none' })
    return
  }
  wxApi.chooseMessageFile({
    count: 1,
    type: 'file',
    extension: ['pdf', 'txt', 'md', 'docx', 'csv', 'json'],
    success: async (res: { tempFiles?: Array<{ path: string; name: string; size: number }> }) => {
      const file = res.tempFiles?.[0]
      if (!file) return
      if (file.size > 10 * 1024 * 1024) {
        uni.showToast({ title: '文件不能超过 10MB', icon: 'none' })
        return
      }
      uni.showLoading({ title: '上传至知识库…' })
      try {
        const base64 = await readLocalFileAsBase64(file.path)
        const uploaded = await uploadFileBase64({
          filename: file.name,
          mime: 'application/octet-stream',
          base64,
        })
        await createTask({
          deviceId: device.value?.deviceId,
          conversationId: activeConvId.value,
          kind: 'kb_upload',
          prompt: `将文件「${uploaded.filename}」同步入库到知识库`,
          payload: {
            fileId: uploaded.fileId,
            filename: uploaded.filename,
            signedPath: uploaded.signedPath,
          },
        })
        uni.showToast({ title: '已提交入库', icon: 'success' })
        await loadTasks(false)
        scrollToBottom()
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
  // #endif
  // #ifndef MP-WEIXIN
  uni.showToast({ title: '请在微信小程序内选择聊天文件上传', icon: 'none' })
  // #endif
}

function applyTemplate(tpl: PromptTemplate) {
  activeKind.value = tpl.kind
  prompt.value = tpl.prompt
  setChatDraft(tpl.prompt)
}

function followUp(item: MobileTask) {
  const snippet = stripMarkdown(item.resultText || item.prompt || '').slice(0, 80)
  activeKind.value = 'agent'
  prompt.value = `接着「${snippet}」，补充：`
  setChatDraft(prompt.value)
}

function speakTaskResult(item: MobileTask) {
  const text = stripMarkdown(item.resultText || '').slice(0, 400)
  if (!text) return
  void createTask({
    deviceId: item.deviceId || device.value?.deviceId,
    conversationId: activeConvId.value,
    kind: 'speech',
    prompt: text,
  }).then(() => {
    uni.showToast({ title: '已提交语音合成', icon: 'success' })
    void loadTasks(false)
    scrollToBottom()
  }).catch((err: Error) => uni.showToast({ title: err.message, icon: 'none' }))
}

function saveAsMemory(item: MobileTask) {
  const content = stripMarkdown(item.resultText || item.prompt || '').slice(0, 300)
  if (!content) return
  const title = (item.prompt || '对话要点').slice(0, 18)
  saveMemory({ title, category: 'project', text: content })
  if (isWorkspaceConnected()) {
    void upsertRemoteMemory({ topicKey: title, category: 'project', content }).catch(() => {
      // 弱网下保留本地记录
    })
  }
  uni.showToast({ title: '已存入长期记忆', icon: 'success' })
}

function openMessageMenu(rawText: string, task?: MobileTask) {
  const clean = stripMarkdown(rawText || '')
  const actions: string[] = []
  if (clean) actions.push('复制文本')
  if (task) {
    actions.push('追问', '收藏任务')
    if (task.resultText) actions.push('存入记忆', '朗读回复')
  }
  if (actions.length === 0) return
  uni.showActionSheet({
    itemList: actions,
    success: (res) => {
      const picked = actions[res.tapIndex]
      if (picked === '复制文本') copyTextWithToast(clean, '已复制')
      else if (picked === '追问' && task) followUp(task)
      else if (picked === '收藏任务' && task) {
        toggleBookmarkTask(task.taskId)
        uni.showToast({ title: '已更新收藏', icon: 'none' })
      } else if (picked === '存入记忆' && task) saveAsMemory(task)
      else if (picked === '朗读回复' && task) speakTaskResult(task)
    },
  })
}

function onDraftInput() {
  setChatDraft(prompt.value)
}

function goTemplates() {
  uni.navigateTo({ url: '/pages/templates/templates' })
}

function onDeviceTap() {
  if (devices.value.length <= 1) return
  uni.showActionSheet({
    itemList: devices.value.map((d) => `${d.online ? '在线' : '离线'} · ${d.name}`),
    success: (res) => {
      const picked = devices.value[res.tapIndex]
      if (picked) {
        device.value = picked
        setBoundDevice(picked)
        uni.showToast({ title: `已切换至 ${picked.name}`, icon: 'none' })
      }
    },
  })
}

async function loadTasks(manual = false) {
  connected.value = isWorkspaceConnected()
  if (!connected.value) {
    stopPolling()
    return
  }
  try {
    const convId = activeConvId.value || 'default'
    const [devRes, taskRes, chatRes] = await Promise.allSettled([
      fetchDevices(),
      fetchTasks(undefined, convId),
      fetchChatMessages(80, 0, convId),
    ])
    if (devRes.status === 'fulfilled') {
      devices.value = devRes.value.items || []
      const currentId = device.value?.deviceId
      const matched = currentId ? devices.value.find((d) => d.deviceId === currentId) : undefined
      const preferred = matched || devices.value.find((d) => d.online) || devices.value[0] || null
      device.value = preferred
      setBoundDevice(preferred)
    }
    if (taskRes.status === 'fulfilled') {
      tasks.value = taskRes.value.items || []
    }
    if (chatRes.status === 'fulfilled') {
      webMessages.value = chatRes.value.items || []
    }
    if (devRes.status === 'rejected' && taskRes.status === 'rejected') {
      syncError.value = (taskRes.reason as Error)?.message || '请检查网络连接'
    } else {
      syncError.value = ''
    }
    const newCount = chatTimeline.value.length
    if (newCount > lastTimelineCount || manual) {
      lastTimelineCount = newCount
      scrollToBottom(manual)
    }
    syncPolling()
    if (manual) uni.showToast({ title: '已同步', icon: 'none' })
  } catch (err) {
    syncError.value = (err as Error).message || '网络异常'
    if (manual) uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function submit() {
  if (!ensureLoggedIn()) return
  const rawText = prompt.value.trim()
  const attach = pendingAttachment.value
  if (!rawText && !attach) return

  const finalPrompt = attach
    ? `${rawText || '请结合我上传的文件进行分析说明'}\n\n[附件: ${attach.filename} | ${resolveFileUrl(attach.signedPath)}]`
    : rawText

  submitting.value = true
  optimisticPrompt.value = finalPrompt
  prompt.value = ''
  pendingAttachment.value = null
  setChatDraft('')
  scrollToBottom(true)

  try {
    if (devices.value.length === 0 && !device.value) {
      await postChatMessage({
        content: finalPrompt,
        role: 'user',
        source: 'mobile',
        conversationId: activeConvId.value,
      })
      uni.showToast({ title: '已发送（等待工作区在线）', icon: 'none' })
    } else {
      await createTask({
        deviceId: device.value?.deviceId,
        conversationId: activeConvId.value,
        kind: activeKind.value,
        prompt: finalPrompt,
        payload: {
          useKb: useKb.value || activeKind.value === 'kb_search',
          style: replyStyle.value,
          ...(selectedModel.value ? { model: selectedModel.value } : {}),
          ...(attach ? { attachment: attach } : {}),
        },
      })
    }
    await loadTasks(false)
    scrollToBottom()
  } catch (err) {
    prompt.value = rawText
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    optimisticPrompt.value = ''
    submitting.value = false
  }
}

async function stopTask(taskId: string) {
  try {
    await cancelTask(taskId)
    uni.showToast({ title: '正在停止…', icon: 'none' })
    await loadTasks(false)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function stopLatestActive() {
  const active = [...tasks.value].reverse().find((t) => isActiveStatus(t.status))
  if (active) await stopTask(active.taskId)
}

async function retryTask(item: MobileTask) {
  try {
    await createTask({
      deviceId: item.deviceId || device.value?.deviceId,
      conversationId: activeConvId.value,
      kind: item.kind,
      prompt: item.prompt,
      payload: {
        useKb: useKb.value || item.kind === 'kb_search',
        style: replyStyle.value,
        ...(selectedModel.value ? { model: selectedModel.value } : {}),
      },
    })
    await loadTasks(false)
    scrollToBottom()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function decide(approvalId: string, approved: boolean) {
  try {
    await resolveApproval(approvalId, approved)
    uni.showToast({ title: approved ? '已允许' : '已拒绝', icon: 'success' })
    await loadTasks(false)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function openTask(taskId: string) {
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
}

onShow(() => {
  measureSafeTop()
  theme.value = getTheme()
  if (!ensureLoggedIn()) return
  connected.value = true
  device.value = getBoundDevice()
  prefs.value = getPrefs()
  starterTemplates.value = getAllTemplates().slice(0, 4)

  const savedConv = String(uni.getStorageSync(KEY_CONV_ID) || '').trim()
  if (savedConv) activeConvId.value = savedConv
  const savedModel = uni.getStorageSync(KEY_MODEL) as RelayModelOption | undefined
  selectedModel.value = savedModel && savedModel.provider && savedModel.model ? savedModel : null

  const preset = uni.getStorageSync('wuli_chat_preset') as { kind?: RelayTaskKind; prompt?: string } | undefined
  if (preset && preset.prompt) {
    activeKind.value = preset.kind || 'agent'
    prompt.value = preset.prompt
    setChatDraft(preset.prompt)
    uni.removeStorageSync('wuli_chat_preset')
  } else if (!prompt.value) {
    prompt.value = getChatDraft()
  }

  lastTimelineCount = 0
  void loadConversations()
  void loadTasks(false)
})

onHide(() => {
  stopPolling()
  stopAudio()
})
onUnload(() => {
  stopPolling()
  stopAudio()
})
</script>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  height: calc(100vh - var(--window-top, 0px) - var(--window-bottom, 0px));
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
}
.top-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12rpx 22rpx 14rpx;
  background: var(--surface);
  border-bottom: 1rpx solid var(--line);
  gap: 12rpx;
}
.icon-btn {
  width: 68rpx;
  height: 68rpx;
  border-radius: 20rpx;
  background: var(--surface-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.icon-glyph { font-size: 34rpx; color: var(--text); font-weight: 500; line-height: 1; }
.top-center { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; }
.top-title { font-size: 29rpx; font-weight: 700; color: var(--text); max-width: 100%; }
.top-sub { display: flex; align-items: center; gap: 8rpx; margin-top: 2rpx; max-width: 100%; }
.status-dot { width: 11rpx; height: 11rpx; border-radius: 50%; flex-shrink: 0; }
.status-dot.on { background: var(--ok); box-shadow: 0 0 0 4rpx var(--ok-soft); }
.status-dot.off { background: var(--muted); }
.top-sub-text { font-size: 21rpx; color: var(--muted); }
.top-caret { font-size: 20rpx; color: var(--muted); }
.top-right { display: flex; align-items: center; gap: 10rpx; }
.icon-glyph-sm { font-size: 36rpx; color: var(--text); font-weight: 500; line-height: 1; }
.chat-search-bar {
  flex-shrink: 0; display: flex; align-items: center; gap: 14rpx;
  padding: 12rpx 22rpx; background: var(--surface); border-bottom: 1rpx solid var(--line);
}
.chat-search-input {
  flex: 1; height: 64rpx; line-height: 64rpx;
  background: var(--surface-muted); border-radius: 999rpx; padding: 0 24rpx;
  font-size: 24rpx; color: var(--text);
}
.chat-search-cancel { font-size: 24rpx; color: var(--accent); font-weight: 500; flex-shrink: 0; }
.plus-btn-on { background: var(--accent-soft); }
.plus-panel {
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 14rpx;
  padding: 20rpx 6rpx 6rpx; margin-top: 12rpx; border-top: 1rpx solid var(--line);
}
.plus-tile { display: flex; flex-direction: column; align-items: center; gap: 8rpx; padding: 6rpx 0; }
.plus-tile-icon { width: 84rpx; height: 84rpx; border-radius: 26rpx; display: flex; align-items: center; justify-content: center; }
.plus-tile-glyph { font-size: 32rpx; font-weight: 800; }
.plus-tile-label { font-size: 21rpx; color: var(--text-2); font-weight: 500; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.stream-wrap { flex: 1; height: 0; min-height: 0; position: relative; display: flex; flex-direction: column; }
.stream { flex: 1; height: 100%; min-height: 0; padding: 24rpx 26rpx 8rpx; box-sizing: border-box; }
.notice-bar {
  flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 14rpx;
  padding: 10rpx 24rpx; background: var(--warn-soft); border-bottom: 1rpx solid var(--line);
}
.notice-text { flex: 1; min-width: 0; font-size: 22rpx; color: var(--warn); }
.notice-retry { font-size: 22rpx; font-weight: 600; color: var(--accent); flex-shrink: 0; }
.jump-bottom {
  position: absolute; right: 24rpx; bottom: 20rpx; z-index: 20;
  background: var(--surface); border: 1rpx solid var(--line-strong);
  border-radius: 999rpx; padding: 10rpx 22rpx; box-shadow: var(--shadow);
}
.jump-bottom-text { font-size: 22rpx; font-weight: 600; color: var(--accent); }
.art-img-box { position: relative; display: inline-block; }
.art-save-tag {
  position: absolute; right: 10rpx; bottom: 10rpx;
  background: rgba(15, 18, 17, 0.72); color: #FFFFFF;
  font-size: 20rpx; font-weight: 600; padding: 4rpx 14rpx; border-radius: 999rpx;
}
.art-video-box { width: 460rpx; max-width: 100%; }
.art-video { width: 100%; height: 280rpx; border-radius: 18rpx; background: #121211; display: block; }
.art-video-ops { display: flex; gap: 22rpx; margin-top: 8rpx; }
.export-btn { width: 100%; margin: 0; height: 70rpx; line-height: 70rpx; font-size: 24rpx; }
.mt8 { margin-top: 10rpx; }
.bottom-anchor { height: 28rpx; }

/* 空态 */
.empty-wrap { padding: 54rpx 8rpx 24rpx; display: flex; flex-direction: column; align-items: center; text-align: center; }
.empty-badge {
  width: 92rpx;
  height: 92rpx;
  border-radius: 30rpx;
  background: linear-gradient(135deg, var(--accent), var(--accent-2));
  color: var(--accent-ink);
  font-size: 44rpx;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 24rpx;
  box-shadow: 0 14rpx 30rpx rgba(27, 77, 67, 0.2);
}
.empty-title { font-size: 38rpx; font-weight: 700; color: var(--text); }
.empty-sub { font-size: 23rpx; color: var(--muted); margin-top: 10rpx; line-height: 1.5; max-width: 560rpx; }
.quick-grid { width: 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 16rpx; margin-top: 40rpx; text-align: left; }
.quick-card {
  background: var(--surface);
  border-radius: 26rpx;
  padding: 24rpx 22rpx;
  border: 1rpx solid var(--line);
  box-shadow: var(--shadow-xs);
}
.quick-title { display: block; font-size: 26rpx; font-weight: 600; color: var(--text); margin-bottom: 6rpx; }
.quick-desc { display: block; font-size: 21rpx; color: var(--muted); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

/* 消息气泡 */
.msg-block { margin-bottom: 26rpx; }
.date-divider { display: flex; justify-content: center; margin: 14rpx 0 22rpx; }
.date-pill { font-size: 20rpx; color: var(--muted); background: var(--surface-muted); padding: 4rpx 18rpx; border-radius: 999rpx; }
.bubble-user {
  background: linear-gradient(135deg, var(--accent), var(--accent-2));
  color: var(--accent-ink);
  padding: 20rpx 26rpx;
  border-radius: 28rpx 28rpx 8rpx 28rpx;
  margin-left: auto;
  max-width: 84%;
  width: fit-content;
  box-shadow: 0 8rpx 20rpx rgba(27, 77, 67, 0.14);
}
.user-text { color: var(--accent-ink); font-size: 27rpx; line-height: 1.55; white-space: pre-wrap; }
.meta-row { display: flex; align-items: center; gap: 10rpx; margin: 8rpx 4rpx 10rpx; }
.meta-right { justify-content: flex-end; text-align: right; }
.meta-tag { font-size: 19rpx; color: var(--accent); background: var(--accent-soft); padding: 2rpx 12rpx; border-radius: 999rpx; font-weight: 500; }
.meta-line { display: block; font-size: 20rpx; color: var(--muted); margin: 6rpx 4rpx 8rpx; }
.bubble-ai {
  background: var(--surface);
  border-radius: 28rpx 28rpx 28rpx 8rpx;
  padding: 24rpx 26rpx;
  box-shadow: var(--shadow);
  border: 1rpx solid var(--line);
  max-width: 94%;
  width: fit-content;
  min-width: 140rpx;
  box-sizing: border-box;
}
.err-text { color: var(--danger); font-size: 26rpx; line-height: 1.55; }
.thinking-row { display: flex; align-items: center; gap: 12rpx; }
.dot-pulse { width: 12rpx; height: 12rpx; border-radius: 50%; background: var(--accent); animation: pulse 1.1s ease-in-out infinite; }
@keyframes pulse { 0%, 100% { transform: scale(0.8); opacity: 0.45; } 50% { transform: scale(1.15); opacity: 1; } }

/* 审批 */
.approval-box { margin-top: 16rpx; padding: 20rpx; border-radius: 20rpx; background: var(--warn-soft); }
.approval-tag { font-size: 20rpx; color: var(--warn); font-weight: 600; }
.approval-title { display: block; font-size: 26rpx; font-weight: 600; color: var(--text); margin-top: 6rpx; }
.block { display: block; margin-top: 6rpx; }
.approval-actions { display: flex; gap: 12rpx; margin-top: 16rpx; }
.flex1 { flex: 1; margin: 0; }

/* 产物 */
.art-list { display: flex; flex-wrap: wrap; gap: 12rpx; margin-top: 14rpx; }
.art-thumb { width: 220rpx; height: 160rpx; border-radius: 16rpx; background: var(--surface-muted); }
.art-chip { display: flex; align-items: center; gap: 8rpx; background: var(--accent-soft); color: var(--accent); padding: 10rpx 18rpx; border-radius: 999rpx; max-width: 100%; }
.art-chip-icon { font-size: 22rpx; font-weight: 700; flex-shrink: 0; }
.art-chip-text { font-size: 22rpx; font-weight: 500; }

/* 快捷操作 */
.ai-ops { display: flex; flex-wrap: wrap; gap: 20rpx; margin-top: 16rpx; padding-top: 12rpx; border-top: 1rpx solid var(--line); }
.mini-action { font-size: 22rpx; color: var(--accent); font-weight: 500; }
.danger-text { color: var(--danger); }

/* 底部输入台 */
.composer {
  flex-shrink: 0;
  background: var(--surface);
  border-top: 1rpx solid var(--line);
  padding: 12rpx 20rpx 16rpx;
}
.attach-preview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--accent-soft);
  color: var(--accent);
  border-radius: 16rpx;
  padding: 10rpx 18rpx;
  margin-bottom: 10rpx;
}
.attach-text { font-size: 23rpx; flex: 1; min-width: 0; font-weight: 500; }
.attach-remove { font-size: 34rpx; line-height: 1; padding-left: 14rpx; }
.tool-scroll { white-space: nowrap; margin-bottom: 12rpx; width: 100%; }
.tool-row { display: inline-flex; align-items: center; gap: 10rpx; padding-right: 12rpx; }
.tool-pill {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  white-space: nowrap;
  gap: 8rpx;
  padding: 9rpx 20rpx;
  border-radius: 999rpx;
  background: var(--surface-muted);
  border: 1rpx solid var(--line);
}
.tool-pill-on { background: var(--accent-soft); border-color: rgba(27, 77, 67, 0.22); }
.tool-pill-dot { width: 10rpx; height: 10rpx; border-radius: 50%; background: var(--accent); flex-shrink: 0; }
.tool-pill-text { font-size: 22rpx; color: var(--text-2); font-weight: 500; white-space: nowrap; }
.tool-pill-on .tool-pill-text { color: var(--accent); font-weight: 600; }
.tool-pill-caret { font-size: 18rpx; color: var(--muted); flex-shrink: 0; }
.input-card {
  display: flex;
  align-items: flex-end;
  gap: 10rpx;
  background: var(--surface-muted);
  border-radius: 32rpx;
  padding: 10rpx 10rpx 10rpx 12rpx;
  border: 1rpx solid var(--line);
}
.plus-btn {
  width: 62rpx;
  height: 62rpx;
  border-radius: 50%;
  background: var(--surface);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: var(--shadow-xs);
}
.plus-glyph { font-size: 34rpx; color: var(--text-2); line-height: 1; font-weight: 400; }
.chat-textarea { flex: 1; min-height: 54rpx; max-height: 180rpx; font-size: 28rpx; color: var(--text); line-height: 1.5; padding: 8rpx 4rpx 4rpx; }
.send-btn {
  width: 64rpx;
  height: 64rpx;
  line-height: 64rpx;
  text-align: center;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--accent), var(--accent-2));
  color: var(--accent-ink);
  font-weight: 700;
  font-size: 28rpx;
  padding: 0;
  margin: 0;
  border: none;
  flex-shrink: 0;
}
.send-btn::after { border: none; }
.stop-btn { background: var(--danger); color: #FFFFFF; font-size: 22rpx; }
.send-dim { opacity: 0.36; }

/* 话题抽屉 */
.drawer-mask {
  position: fixed;
  top: 0; left: 0; right: 0; bottom: 0;
  background: rgba(18, 18, 17, 0.44);
  z-index: 95;
  display: flex;
}
.drawer-panel {
  width: 78%;
  max-width: 580rpx;
  height: 100%;
  background: var(--surface);
  display: flex;
  flex-direction: column;
  padding: calc(36rpx + var(--window-top, 0px)) 24rpx calc(28rpx + env(safe-area-inset-bottom) + var(--window-bottom, 0px));
  box-sizing: border-box;
  box-shadow: var(--shadow-lg);
}
.drawer-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20rpx; }
.drawer-title { font-size: 36rpx; font-weight: 700; color: var(--text); }
.drawer-new { font-size: 24rpx; font-weight: 600; color: var(--accent-ink); background: var(--accent); padding: 10rpx 22rpx; border-radius: 999rpx; }
.drawer-search { height: 72rpx; line-height: 72rpx; background: var(--surface-muted); border-radius: 18rpx; padding: 0 22rpx; font-size: 25rpx; color: var(--text); margin-bottom: 18rpx; }
.drawer-list { flex: 1; height: 0; min-height: 0; }
.conv-item { padding: 22rpx 20rpx; border-radius: 20rpx; margin-bottom: 8rpx; display: flex; align-items: center; justify-content: space-between; gap: 12rpx; }
.conv-active { background: var(--accent-soft); }
.conv-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10rpx; }
.pin-badge { font-size: 19rpx; color: var(--warn); background: var(--warn-soft); padding: 2rpx 10rpx; border-radius: 8rpx; flex-shrink: 0; }
.conv-title { font-size: 27rpx; font-weight: 500; color: var(--text); }
.conv-active .conv-title { color: var(--accent); font-weight: 600; }
.conv-time { font-size: 20rpx; color: var(--muted); flex-shrink: 0; }
.drawer-empty { text-align: center; padding: 60rpx 0; }
.drawer-foot { padding-top: 16rpx; border-top: 1rpx solid var(--line); text-align: center; }

/* 模型弹层 */
.mb12 { margin-bottom: 12rpx; }
.mb16 { margin-bottom: 18rpx; }
.model-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22rpx 22rpx;
  border-radius: 20rpx;
  background: var(--surface-muted);
  margin-bottom: 12rpx;
  border: 2rpx solid transparent;
}
.model-row-on { background: var(--accent-soft); border-color: var(--accent); }
.model-info { flex: 1; min-width: 0; }
.model-name { font-size: 28rpx; font-weight: 600; color: var(--text); display: block; }
.model-check { font-size: 32rpx; color: var(--accent); font-weight: 700; margin-left: 16rpx; }
.empty-model { text-align: center; padding: 26rpx 0; }
</style>
