<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <!-- 顶部状态栏：支持多设备切换 -->
    <view class="top-bar">
      <view class="top-left" @click="onDeviceTap">
        <view :class="['status-dot', device && device.online ? 'on' : 'off']" />
        <text class="top-name">{{ device ? device.name : (connected ? '等待工作区上线' : '未登录账号') }}</text>
        <text v-if="devices.length > 1" class="sync-label">▾</text>
        <text v-if="hasActive && prefs.autoPoll" class="sync-label">· 生成中</text>
      </view>
      <view class="top-right-actions">
        <text class="top-action" @click="goTemplates">模板</text>
        <text class="top-sep">|</text>
        <text class="top-action" @click="loadTasks(true)">刷新</text>
      </view>
    </view>

    <!-- 分类筛选条 -->
    <scroll-view scroll-x class="filter-bar">
      <view class="filter-inner">
        <text
          v-for="tab in filterTabs"
          :key="tab.value"
          :class="['filter-pill', activeFilter === tab.value ? 'filter-on' : '']"
          @click="activeFilter = tab.value"
        >
          {{ tab.label }}
        </text>
      </view>
    </scroll-view>

    <!-- 时间正序统一聊天气泡流（小程序 + 网页端 + 桌面端 + AI 助手回复） -->
    <scroll-view
      scroll-y
      class="stream"
      :scroll-into-view="scrollTargetId"
      scroll-with-animation
    >
      <!-- 空状态 / 引导卡片 -->
      <view v-if="chatTimeline.length === 0" class="empty-wrap">
        <view class="paper-card empty-card">
          <text class="empty-title">{{ emptyTitle }}</text>
          <text class="muted block">{{ emptyDesc }}</text>
          <view class="empty-actions">
            <button v-if="!connected" class="btn-accent flex1" @click="goBind">登录统一账号</button>
            <button class="btn-soft flex1" @click="goTemplates">浏览场景模板</button>
          </view>
        </view>

        <text class="suggest-heading">试试这样开聊</text>
        <view class="suggest-grid">
          <view
            v-for="tpl in starterTemplates"
            :key="tpl.id"
            class="suggest-card"
            hover-class="pressed"
            @click="applyTemplate(tpl)"
          >
            <text class="suggest-title">{{ tpl.title }}</text>
            <text class="suggest-desc">{{ tpl.desc }}</text>
          </view>
        </view>
      </view>

      <!-- 统一时间线气泡 -->
      <view v-for="entry in chatTimeline" :key="entry.key" class="msg-group">
        <!-- 网页端 / 桌面端同步过来的消息 -->
        <template v-if="entry.kind === 'web_msg'">
          <view :class="[entry.msg.role === 'user' ? 'bubble-user bubble-sync' : 'bubble-ai']">
            <text :class="[entry.msg.role === 'user' ? 'user-text' : 'ai-text']">{{ entry.msg.content }}</text>
          </view>
          <view class="meta-row">
            <text class="meta-line">
              {{ entry.msg.source === 'desktop' ? '桌面端' : '网页端' }} · {{ entry.msg.role === 'assistant' ? '助手' : '我' }}
              <text v-if="entry.ts"> · {{ formatRelativeTime(entry.ts) }}</text>
            </text>
            <view class="meta-actions">
              <text class="mini-action" @click="copyTextWithToast(entry.msg.content, '已复制')">复制</text>
            </view>
          </view>
        </template>

        <!-- 对话 / 任务轮次（小程序发起，由电脑端/云端真实执行） -->
        <template v-else>
          <view class="bubble-user" @click="openTask(entry.task.taskId)">{{ entry.task.prompt }}</view>
          <view class="meta-row">
            <text class="meta-line">
              小程序 · {{ kindLabel(entry.task.kind) }} · {{ statusLabel(entry.task.status) }}
              <text v-if="entry.ts"> · {{ formatRelativeTime(entry.ts) }}</text>
            </text>
            <view class="meta-actions" @click.stop>
              <text class="mini-action" @click="onToggleBookmark(entry.task.taskId)">
                {{ isBookmarked(entry.task.taskId) ? '已收藏' : '收藏' }}
              </text>
              <text class="mini-action" @click="followUp(entry.task)">追问</text>
              <text
                v-if="entry.task.status === 'failed' || entry.task.status === 'canceled'"
                class="mini-action"
                @click="retryTask(entry.task)"
              >
                重试
              </text>
              <text
                v-else-if="entry.task.resultText"
                class="mini-action"
                @click="copyTextWithToast(entry.task.resultText, '已复制回复')"
              >
                复制
              </text>
            </view>
          </view>

          <view class="bubble-ai" @click="openTask(entry.task.taskId)">
            <text v-if="entry.task.resultText" class="ai-text">{{ entry.task.resultText }}</text>
            <text v-else-if="entry.task.error" class="err-text">{{ entry.task.error }}</text>
            <text v-else class="muted">正在思考或执行中…</text>

            <view v-if="entry.task.pendingApproval" class="approval-box" @click.stop>
              <text class="approval-tag">需要确认</text>
              <text class="approval-title">{{ entry.task.pendingApproval.title }}</text>
              <text class="muted block">{{ entry.task.pendingApproval.detail }}</text>
              <view class="approval-actions">
                <button class="btn-danger-soft flex1" @click="decide(entry.task.pendingApproval.approvalId, false)">拒绝</button>
                <button class="btn-accent flex1" @click="decide(entry.task.pendingApproval.approvalId, true)">允许执行</button>
              </view>
            </view>

            <view v-if="entry.task.artifacts && entry.task.artifacts.length" class="art-row">
              <text
                v-for="(art, idx) in entry.task.artifacts"
                :key="idx"
                class="art-chip"
                @click.stop="openArtifact(art)"
              >
                {{ artifactKindLabel(art.kind) }} · {{ art.title }}
              </text>
            </view>
          </view>
        </template>
      </view>
      <view id="chat-bottom-anchor" class="bottom-anchor" />
    </scroll-view>

    <!-- 底部聊天输入栏 -->
    <view class="composer">
      <scroll-view scroll-x class="chips-bar">
        <view class="chips-inner">
          <text
            v-for="mode in modeOptions"
            :key="mode.value"
            :class="['chip', activeKind === mode.value ? 'chip-on' : '']"
            @click="selectMode(mode.value)"
          >
            {{ mode.label }}
          </text>
          <text class="chip chip-outline" @click="goTemplates">更多模板 ›</text>
          <text
            v-for="tpl in quickTemplates"
            :key="tpl.id"
            class="chip"
            @click="applyTemplate(tpl)"
          >
            {{ tpl.title }}
          </text>
        </view>
      </scroll-view>

      <view class="input-card">
        <textarea
          v-model="prompt"
          class="chat-textarea"
          auto-height
          maxlength="2000"
          :placeholder="inputPlaceholder"
          :show-confirm-bar="false"
          @input="onDraftInput"
        />
        <view class="input-foot">
          <text class="mode-hint">
            {{ activeModeLabel }} · 多轮记忆已开启<text v-if="prompt.length > 0"> · {{ prompt.length }}/2000</text>
          </text>
          <view class="send-group">
            <text v-if="prompt" class="clear-btn" @click="clearDraft">清空</text>
            <button
              :class="['send-btn', (!prompt.trim() || submitting) ? 'send-dim' : '']"
              :disabled="submitting"
              @click="submit"
            >
              {{ submitting ? '…' : '↑' }}
            </button>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { computed, nextTick, ref } from 'vue'
import {
  createTask,
  fetchChatMessages,
  fetchDevices,
  fetchTasks,
  getBoundDevice,
  isWorkspaceConnected,
  postChatMessage,
  resolveApproval,
  setBoundDevice,
  type CrossChatMessage,
  type MobileArtifact,
  type MobileDevice,
  type MobileTask,
  type RelayTaskKind,
} from '../../api/relay'
import {
  artifactKindLabel,
  copyTextWithToast,
  formatRelativeTime,
  isActiveStatus,
  kindLabel,
  statusLabel,
} from '../../utils/format'
import {
  getAllTemplates,
  getBookmarkedTaskIds,
  getChatDraft,
  getFavTemplateIds,
  getPrefs,
  setChatDraft,
  toggleBookmarkTask,
  type MobilePrefs,
  type PromptTemplate,
} from '../../utils/storage'
import { getTheme, type MobileTheme } from '../../utils/theme'

type FilterKey = 'all' | 'active' | 'agent' | 'kb_search' | 'media' | 'waiting_approval' | 'bookmarked'

type TimelineEntry =
  | { key: string; kind: 'task'; ts: number; task: MobileTask }
  | { key: string; kind: 'web_msg'; ts: number; msg: CrossChatMessage }

const filterTabs: Array<{ value: FilterKey; label: string }> = [
  { value: 'all', label: '全部对话' },
  { value: 'active', label: '进行中' },
  { value: 'waiting_approval', label: '待确认' },
  { value: 'agent', label: '聊天' },
  { value: 'kb_search', label: '知识库' },
  { value: 'media', label: '创作' },
  { value: 'bookmarked', label: '已收藏' },
]

const modeOptions: Array<{ value: RelayTaskKind; label: string }> = [
  { value: 'agent', label: '连续聊天' },
  { value: 'kb_search', label: '知识检索' },
  { value: 'canvas_create', label: '视频分镜' },
  { value: 'speech', label: '语音合成' },
]

const theme = ref<MobileTheme>('light')
const connected = ref(false)
const devices = ref<MobileDevice[]>([])
const device = ref<MobileDevice | null>(null)
const prefs = ref<MobilePrefs>({ defaultKind: 'agent', autoPoll: true })
const activeFilter = ref<FilterKey>('all')
const activeKind = ref<RelayTaskKind>('agent')
const prompt = ref('')
const submitting = ref(false)
const tasks = ref<MobileTask[]>([])
const webMessages = ref<CrossChatMessage[]>([])
const bookmarks = ref<string[]>([])
const starterTemplates = ref<PromptTemplate[]>([])
const quickTemplates = ref<PromptTemplate[]>([])
const scrollTargetId = ref('')
let pollTimer: ReturnType<typeof setInterval> | null = null
let lastTimelineCount = 0

const hasActive = computed(() => tasks.value.some((t) => isActiveStatus(t.status)))
const activeModeLabel = computed(() => kindLabel(activeKind.value))

const inputPlaceholder = computed(() => {
  const map: Record<RelayTaskKind, string> = {
    agent: '发消息聊天，或直接指挥电脑干活…',
    kb_search: '输入想在知识库中查找的关键词…',
    canvas_create: '描述视频主题、时长与受众，生成分镜…',
    canvas_render: '输入导出说明…',
    speech: '输入需要合成语音的文案内容…',
  }
  return map[activeKind.value] || '输入消息或任务指令…'
})

const filteredTasks = computed(() => {
  const list = tasks.value
  if (activeFilter.value === 'all') return list
  if (activeFilter.value === 'active') return list.filter((t) => isActiveStatus(t.status))
  if (activeFilter.value === 'waiting_approval') return list.filter((t) => Boolean(t.pendingApproval) || t.status === 'waiting_approval')
  if (activeFilter.value === 'agent') return list.filter((t) => t.kind === 'agent')
  if (activeFilter.value === 'kb_search') return list.filter((t) => t.kind === 'kb_search')
  if (activeFilter.value === 'media') {
    return list.filter((t) => t.kind === 'canvas_create' || t.kind === 'canvas_render' || t.kind === 'speech')
  }
  if (activeFilter.value === 'bookmarked') return list.filter((t) => bookmarks.value.includes(t.taskId))
  return list
})

/** 将小程序任务与网页/桌面端消息合并为按时间正序排列的统一聊天气泡流。 */
const chatTimeline = computed<TimelineEntry[]>(() => {
  const entries: TimelineEntry[] = filteredTasks.value.map((task) => ({
    key: `task:${task.taskId}`,
    kind: 'task',
    ts: task.createdAt || task.updatedAt || 0,
    task,
  }))
  if (activeFilter.value === 'all' || activeFilter.value === 'agent') {
    for (const msg of webMessages.value) {
      entries.push({
        key: `msg:${msg.id}`,
        kind: 'web_msg',
        ts: msg.createdAt || 0,
        msg,
      })
    }
  }
  return entries.sort((a, b) => a.ts - b.ts)
})

const emptyTitle = computed(() => {
  if (!connected.value) return '登录后即刻开聊'
  if (activeFilter.value !== 'all') return '该分类下暂无记录'
  return '和你的 AI 助手开始对话'
})

const emptyDesc = computed(() => {
  if (!connected.value) return '使用与网页版 / 桌面端相同的账号登录，自动连通并共享多轮聊天记录'
  if (activeFilter.value !== 'all') return '切换顶部筛选标签，或直接发送一条新消息'
  return '支持连续多轮聊天、知识库检索、分镜脚本与语音合成；网页端/桌面端消息同步可见'
})

function scrollToBottom() {
  scrollTargetId.value = ''
  void nextTick(() => {
    scrollTargetId.value = 'chat-bottom-anchor'
  })
}

function isBookmarked(taskId: string): boolean {
  return bookmarks.value.includes(taskId)
}

function onToggleBookmark(taskId: string) {
  bookmarks.value = toggleBookmarkTask(taskId)
  uni.showToast({
    title: bookmarks.value.includes(taskId) ? '已加入收藏' : '已取消收藏',
    icon: 'none',
  })
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function syncPolling() {
  if (!connected.value || !prefs.value.autoPoll) {
    stopPolling()
    return
  }
  if (!pollTimer) {
    pollTimer = setInterval(() => void loadTasks(false), 3500)
  }
}

function selectMode(kind: RelayTaskKind) {
  activeKind.value = kind
}

function applyTemplate(tpl: PromptTemplate) {
  activeKind.value = tpl.kind
  prompt.value = tpl.prompt
  setChatDraft(tpl.prompt)
  uni.showToast({ title: '已填入模板，可直接修改发送', icon: 'none' })
}

function followUp(item: MobileTask) {
  const snippet = (item.resultText || item.prompt || '').slice(0, 120)
  activeKind.value = 'agent'
  prompt.value = `接着刚才「${snippet}」，再帮我补充：`
  setChatDraft(prompt.value)
}

function onDraftInput() {
  setChatDraft(prompt.value)
}

function clearDraft() {
  prompt.value = ''
  setChatDraft('')
}

function goBind() {
  uni.switchTab({ url: '/pages/bind/bind' })
}

function onDeviceTap() {
  if (!connected.value || devices.value.length <= 1) {
    goBind()
    return
  }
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

function goTemplates() {
  uni.navigateTo({ url: '/pages/templates/templates' })
}

function openArtifact(art: MobileArtifact) {
  if (art.kind === 'image' && art.url) {
    uni.previewImage({ urls: [art.url], current: art.url })
    return
  }
  copyTextWithToast(art.url, '已复制产物链接')
}

function refreshTemplates() {
  const all = getAllTemplates()
  const favIds = getFavTemplateIds()
  starterTemplates.value = all.slice(0, 4)
  const favs = all.filter((item) => favIds.includes(item.id))
  quickTemplates.value = favs.length > 0 ? favs.slice(0, 4) : all.slice(0, 3)
}

async function loadTasks(manual = false) {
  connected.value = isWorkspaceConnected()
  if (!connected.value) {
    devices.value = []
    device.value = null
    tasks.value = []
    webMessages.value = []
    stopPolling()
    return
  }
  try {
    const [devRes, taskRes, chatRes] = await Promise.allSettled([
      fetchDevices(),
      fetchTasks(undefined),
      fetchChatMessages(60),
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
      webMessages.value = (chatRes.value.items || []).filter((m) => m.source === 'web' || m.source === 'desktop')
    }
    const newCount = chatTimeline.value.length
    if (newCount > lastTimelineCount || manual) {
      lastTimelineCount = newCount
      scrollToBottom()
    }
    syncPolling()
    if (manual) uni.showToast({ title: '已同步最新消息', icon: 'none' })
  } catch (err) {
    if (manual) uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function submit() {
  if (!isWorkspaceConnected()) {
    uni.showToast({ title: '请先登录统一账号', icon: 'none' })
    goBind()
    return
  }
  const text = prompt.value.trim()
  if (!text) return
  submitting.value = true
  try {
    if (devices.value.length === 0 && !device.value) {
      // 暂未有工作区上线时，先写入跨端统一聊天流，上线后网页端/桌面端即可看到。
      await postChatMessage({ content: text, role: 'user', source: 'mobile' })
      uni.showToast({ title: '已发送（等待工作区在线回复）', icon: 'none' })
    } else {
      await createTask({
        deviceId: device.value?.deviceId,
        kind: activeKind.value,
        prompt: text,
        payload: { useKb: activeKind.value === 'kb_search' },
      })
    }
    prompt.value = ''
    setChatDraft('')
    activeKind.value = prefs.value.defaultKind
    await loadTasks(false)
    scrollToBottom()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function retryTask(item: MobileTask) {
  if (!isWorkspaceConnected()) {
    goBind()
    return
  }
  try {
    await createTask({
      deviceId: item.deviceId || device.value?.deviceId,
      kind: item.kind,
      prompt: item.prompt,
      payload: { useKb: item.kind === 'kb_search' },
    })
    uni.showToast({ title: '已重新发送', icon: 'success' })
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
  theme.value = getTheme()
  connected.value = isWorkspaceConnected()
  device.value = getBoundDevice()
  prefs.value = getPrefs()
  bookmarks.value = getBookmarkedTaskIds()
  refreshTemplates()

  const filterReq = uni.getStorageSync('wuli_chat_filter') as FilterKey | undefined
  if (filterReq) {
    activeFilter.value = filterReq
    uni.removeStorageSync('wuli_chat_filter')
  }

  const preset = uni.getStorageSync('wuli_chat_preset') as { kind?: RelayTaskKind; prompt?: string } | undefined
  if (preset && preset.prompt) {
    activeKind.value = preset.kind || prefs.value.defaultKind
    prompt.value = preset.prompt
    setChatDraft(preset.prompt)
    uni.removeStorageSync('wuli_chat_preset')
  } else if (!prompt.value) {
    prompt.value = getChatDraft()
    activeKind.value = prefs.value.defaultKind
  }

  lastTimelineCount = 0
  void loadTasks(false)
})

onHide(stopPolling)
onUnload(stopPolling)
</script>

<style scoped>
.page { display: flex; flex-direction: column; height: 100vh; }
.top-bar { display: flex; align-items: center; justify-content: space-between; padding: 14rpx 28rpx; background: var(--surface); border-bottom: 1rpx solid var(--line); }
.top-left { display: flex; align-items: center; gap: 10rpx; }
.status-dot { width: 12rpx; height: 12rpx; border-radius: 50%; }
.status-dot.on { background: var(--ok); }
.status-dot.off { background: var(--muted); }
.top-name { font-size: 25rpx; font-weight: 500; color: var(--text); }
.sync-label { font-size: 21rpx; color: var(--muted); }
.top-right-actions { display: flex; align-items: center; gap: 14rpx; }
.top-action { font-size: 24rpx; color: var(--accent); font-weight: 500; }
.top-sep { color: var(--line); font-size: 22rpx; }
.filter-bar { background: var(--surface); white-space: nowrap; padding: 12rpx 24rpx 14rpx; border-bottom: 1rpx solid var(--line); box-sizing: border-box; }
.filter-inner { display: inline-flex; gap: 12rpx; }
.filter-pill { padding: 8rpx 20rpx; border-radius: 999rpx; font-size: 22rpx; color: var(--text-2); background: var(--surface-muted); }
.filter-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; }
.stream { flex: 1; padding: 24rpx 28rpx 8rpx; box-sizing: border-box; }
.bottom-anchor { height: 24rpx; }
.empty-wrap { padding-top: 24rpx; }
.empty-card { text-align: center; padding: 48rpx 28rpx; }
.empty-title { display: block; font-size: 32rpx; font-weight: 600; margin-bottom: 12rpx; color: var(--text); }
.empty-actions { display: flex; gap: 16rpx; margin-top: 26rpx; }
.suggest-heading { display: block; font-size: 23rpx; font-weight: 600; color: var(--muted); margin: 28rpx 6rpx 14rpx; }
.suggest-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14rpx; }
.suggest-card { background: var(--surface); border-radius: 22rpx; padding: 22rpx; box-shadow: var(--shadow); }
.pressed { opacity: 0.86; transform: scale(0.985); }
.suggest-title { display: block; font-size: 26rpx; font-weight: 600; color: var(--text); margin-bottom: 6rpx; }
.suggest-desc { display: block; font-size: 21rpx; color: var(--text-2); line-height: 1.45; }
.block { display: block; margin-top: 8rpx; }
.msg-group { margin-bottom: 28rpx; }
.bubble-user { background: var(--accent); color: var(--accent-ink); padding: 20rpx 26rpx; border-radius: 28rpx 28rpx 8rpx 28rpx; margin-left: auto; max-width: 84%; width: fit-content; font-size: 27rpx; line-height: 1.5; }
.bubble-sync { opacity: 0.94; }
.user-text { color: var(--accent-ink); font-size: 27rpx; line-height: 1.5; }
.meta-row { display: flex; align-items: center; justify-content: space-between; margin: 10rpx 4rpx 8rpx; gap: 12rpx; }
.meta-line { font-size: 21rpx; color: var(--muted); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta-actions { display: flex; align-items: center; gap: 18rpx; flex-shrink: 0; }
.mini-action { font-size: 21rpx; color: var(--accent); font-weight: 500; }
.bubble-ai { background: var(--surface); border-radius: 28rpx 28rpx 28rpx 8rpx; padding: 22rpx 26rpx; box-shadow: var(--shadow); }
.ai-text { color: var(--text); font-size: 27rpx; line-height: 1.65; }
.err-text { color: var(--danger); font-size: 27rpx; line-height: 1.55; }
.approval-box { margin-top: 18rpx; padding: 22rpx; border-radius: 20rpx; background: var(--warn-soft); }
.approval-tag { font-size: 22rpx; color: var(--warn); font-weight: 600; }
.approval-title { display: block; font-size: 28rpx; font-weight: 600; margin-top: 8rpx; color: var(--text); }
.approval-actions { display: flex; gap: 14rpx; margin-top: 18rpx; }
.flex1 { flex: 1; margin: 0; }
.art-row { display: flex; flex-wrap: wrap; gap: 10rpx; margin-top: 14rpx; }
.art-chip { background: var(--accent-soft); color: var(--accent); padding: 8rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; }
.composer { background: var(--surface); border-top: 1rpx solid var(--line); padding: 12rpx 22rpx calc(18rpx + env(safe-area-inset-bottom)); }
.chips-bar { white-space: nowrap; margin-bottom: 12rpx; }
.chips-inner { display: inline-flex; gap: 10rpx; }
.chip { padding: 8rpx 20rpx; border-radius: 999rpx; background: var(--surface-muted); font-size: 22rpx; color: var(--text-2); }
.chip-on { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.chip-outline { border: 1rpx solid var(--line); background: transparent; color: var(--accent); }
.input-card { background: var(--surface-muted); border-radius: 26rpx; padding: 14rpx 14rpx 12rpx 22rpx; }
.chat-textarea { width: 100%; min-height: 56rpx; max-height: 180rpx; font-size: 27rpx; color: var(--text); line-height: 1.5; }
.input-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 8rpx; }
.mode-hint { font-size: 21rpx; color: var(--muted); }
.send-group { display: flex; align-items: center; gap: 14rpx; }
.clear-btn { font-size: 22rpx; color: var(--muted); padding: 4rpx 8rpx; }
.send-btn { width: 58rpx; height: 58rpx; line-height: 58rpx; text-align: center; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-weight: 600; font-size: 28rpx; padding: 0; margin: 0; border: none; }
.send-dim { opacity: 0.42; }
</style>
