<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <!-- 顶部极简栏 -->
    <view class="top-bar">
      <view class="top-left" @click="onDeviceTap">
        <view :class="['status-dot', device && device.online ? 'on' : 'off']" />
        <text class="top-name">{{ device ? device.name : 'WuLi 助手' }}</text>
        <text v-if="devices.length > 1" class="sync-label">▾</text>
        <text v-if="hasActive && prefs.autoPoll" class="sync-label">· 回复中</text>
      </view>
      <view class="top-right-actions">
        <text class="top-action" @click="goTemplates">模板</text>
        <text class="top-action" @click="loadTasks(true)">刷新</text>
      </view>
    </view>

    <!-- 时间正序聊天气泡流 -->
    <scroll-view
      scroll-y
      class="stream"
      :scroll-into-view="scrollTargetId"
      scroll-with-animation
    >
      <view v-if="chatTimeline.length === 0" class="empty-wrap">
        <text class="empty-title">有什么我可以帮你？</text>
        <text class="empty-sub">与网页版、桌面端同步同一段对话</text>
        <view class="quick-list">
          <view
            v-for="tpl in starterTemplates"
            :key="tpl.id"
            class="quick-item"
            hover-class="pressed"
            @click="applyTemplate(tpl)"
          >
            <text class="quick-title">{{ tpl.title }}</text>
            <text class="quick-arrow">→</text>
          </view>
        </view>
      </view>

      <view v-for="entry in chatTimeline" :key="entry.key" class="msg-group">
        <!-- 统一跨端消息（网页端 / 桌面端 / 离线直发的小程序消息） -->
        <template v-if="entry.kind === 'web_msg'">
          <view :class="[entry.msg.role === 'user' ? 'bubble-user' : 'bubble-ai']">
            <text :class="[entry.msg.role === 'user' ? 'user-text' : 'ai-text']">{{ entry.msg.content }}</text>
          </view>
          <text :class="['meta-line', entry.msg.role === 'user' ? 'meta-right' : '']">
            {{ entry.msg.source === 'desktop' ? '桌面端' : (entry.msg.source === 'web' ? '网页端' : '小程序') }}<text v-if="entry.ts"> · {{ formatRelativeTime(entry.ts) }}</text>
          </text>
        </template>

        <!-- 小程序发起的对话 / 任务 -->
        <template v-else>
          <view class="bubble-user" @click="openTask(entry.task.taskId)">{{ entry.task.prompt }}</view>
          <view class="meta-row meta-right">
            <text class="meta-line">
              {{ statusLabel(entry.task.status) }}<text v-if="entry.ts"> · {{ formatRelativeTime(entry.ts) }}</text>
            </text>
          </view>

          <view class="bubble-ai" @click="openTask(entry.task.taskId)">
            <text v-if="entry.task.resultText" class="ai-text">{{ entry.task.resultText }}</text>
            <text v-else-if="entry.task.error" class="err-text">{{ entry.task.error }}</text>
            <text v-else class="muted">正在思考…</text>

            <view v-if="entry.task.pendingApproval" class="approval-box" @click.stop>
              <text class="approval-title">{{ entry.task.pendingApproval.title }}</text>
              <text class="muted block">{{ entry.task.pendingApproval.detail }}</text>
              <view class="approval-actions">
                <button class="btn-danger-soft flex1" @click="decide(entry.task.pendingApproval.approvalId, false)">拒绝</button>
                <button class="btn-accent flex1" @click="decide(entry.task.pendingApproval.approvalId, true)">允许</button>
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

            <view v-if="entry.task.resultText || entry.task.status === 'failed'" class="ai-ops" @click.stop>
              <text
                v-if="entry.task.resultText"
                class="mini-action"
                @click="copyTextWithToast(entry.task.resultText, '已复制')"
              >复制</text>
              <text class="mini-action" @click="followUp(entry.task)">追问</text>
              <text
                v-if="entry.task.status === 'failed' || entry.task.status === 'canceled'"
                class="mini-action"
                @click="retryTask(entry.task)"
              >重试</text>
            </view>
          </view>
        </template>
      </view>
      <view id="chat-bottom-anchor" class="bottom-anchor" />
    </scroll-view>

    <!-- 底部极简输入区 -->
    <view class="composer">
      <view class="mode-row">
        <text
          v-for="mode in modeOptions"
          :key="mode.value"
          :class="['chip', activeKind === mode.value ? 'chip-on' : '']"
          @click="activeKind = mode.value"
        >
          {{ mode.label }}
        </text>
      </view>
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
import { ensureLoggedIn } from '../../utils/auth-guard'
import {
  artifactKindLabel,
  copyTextWithToast,
  formatRelativeTime,
  isActiveStatus,
  statusLabel,
} from '../../utils/format'
import {
  getAllTemplates,
  getChatDraft,
  getPrefs,
  setChatDraft,
  type MobilePrefs,
  type PromptTemplate,
} from '../../utils/storage'
import { getTheme, type MobileTheme } from '../../utils/theme'

type TimelineEntry =
  | { key: string; kind: 'task'; ts: number; task: MobileTask }
  | { key: string; kind: 'web_msg'; ts: number; msg: CrossChatMessage }

const modeOptions: Array<{ value: RelayTaskKind; label: string }> = [
  { value: 'agent', label: '聊天' },
  { value: 'kb_search', label: '搜资料' },
  { value: 'canvas_create', label: '写分镜' },
]

const theme = ref<MobileTheme>('light')
const connected = ref(false)
const devices = ref<MobileDevice[]>([])
const device = ref<MobileDevice | null>(null)
const prefs = ref<MobilePrefs>({ defaultKind: 'agent', autoPoll: true })
const activeKind = ref<RelayTaskKind>('agent')
const prompt = ref('')
const submitting = ref(false)
const tasks = ref<MobileTask[]>([])
const webMessages = ref<CrossChatMessage[]>([])
const starterTemplates = ref<PromptTemplate[]>([])
const scrollTargetId = ref('')
let pollTimer: ReturnType<typeof setInterval> | null = null
let lastTimelineCount = 0

const hasActive = computed(() => tasks.value.some((t) => isActiveStatus(t.status)))

const inputPlaceholder = computed(() => {
  const map: Record<RelayTaskKind, string> = {
    agent: '发消息或指挥电脑…',
    kb_search: '搜索电脑端知识库…',
    canvas_create: '描述视频主题，生成分镜…',
    canvas_render: '输入导出说明…',
    speech: '输入要合成语音的文案…',
  }
  return map[activeKind.value] || '发消息…'
})

const chatTimeline = computed<TimelineEntry[]>(() => {
  const entries: TimelineEntry[] = tasks.value.map((task) => ({
    key: `task:${task.taskId}`,
    kind: 'task',
    ts: task.createdAt || task.updatedAt || 0,
    task,
  }))
  for (const msg of webMessages.value) {
    entries.push({
      key: `msg:${msg.id}`,
      kind: 'web_msg',
      ts: msg.createdAt || 0,
      msg,
    })
  }
  return entries.sort((a, b) => a.ts - b.ts)
})

function scrollToBottom() {
  scrollTargetId.value = ''
  void nextTick(() => {
    scrollTargetId.value = 'chat-bottom-anchor'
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

function applyTemplate(tpl: PromptTemplate) {
  activeKind.value = tpl.kind
  prompt.value = tpl.prompt
  setChatDraft(tpl.prompt)
}

function followUp(item: MobileTask) {
  const snippet = (item.resultText || item.prompt || '').slice(0, 80)
  activeKind.value = 'agent'
  prompt.value = `接着「${snippet}」，补充：`
  setChatDraft(prompt.value)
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

function openArtifact(art: MobileArtifact) {
  if (art.kind === 'image' && art.url) {
    uni.previewImage({ urls: [art.url], current: art.url })
    return
  }
  copyTextWithToast(art.url, '已复制链接')
}

async function loadTasks(manual = false) {
  connected.value = isWorkspaceConnected()
  if (!connected.value) {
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
      // 只跳过已经由任务卡片展示过的 ${taskId}:prompt / :result，其余（网页端/桌面端/无设备时直发的小程序消息）全部展示。
      const taskIdSet = new Set(tasks.value.map((t) => t.taskId))
      webMessages.value = (chatRes.value.items || []).filter((m) => {
        const ext = m.externalId || ''
        if (ext) {
          const matchedTaskId = ext.replace(/:(prompt|result)$/, '')
          if (taskIdSet.has(matchedTaskId)) return false
        }
        return true
      })
    }
    const newCount = chatTimeline.value.length
    if (newCount > lastTimelineCount || manual) {
      lastTimelineCount = newCount
      scrollToBottom()
    }
    syncPolling()
    if (manual) uni.showToast({ title: '已同步', icon: 'none' })
  } catch (err) {
    if (manual) uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function submit() {
  if (!ensureLoggedIn()) return
  const text = prompt.value.trim()
  if (!text) return
  submitting.value = true
  try {
    if (devices.value.length === 0 && !device.value) {
      await postChatMessage({ content: text, role: 'user', source: 'mobile' })
      uni.showToast({ title: '已发送（等待工作区在线）', icon: 'none' })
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
    await loadTasks(false)
    scrollToBottom()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function retryTask(item: MobileTask) {
  try {
    await createTask({
      deviceId: item.deviceId || device.value?.deviceId,
      kind: item.kind,
      prompt: item.prompt,
      payload: { useKb: item.kind === 'kb_search' },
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
  theme.value = getTheme()
  if (!ensureLoggedIn()) return
  connected.value = true
  device.value = getBoundDevice()
  prefs.value = getPrefs()
  starterTemplates.value = getAllTemplates().slice(0, 3)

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
  void loadTasks(false)
})

onHide(stopPolling)
onUnload(stopPolling)
</script>

<style scoped>
.page { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
.top-bar { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; padding: 16rpx 30rpx; background: var(--surface); border-bottom: 1rpx solid var(--line); }
.top-left { display: flex; align-items: center; gap: 10rpx; }
.status-dot { width: 12rpx; height: 12rpx; border-radius: 50%; }
.status-dot.on { background: var(--ok); }
.status-dot.off { background: var(--muted); }
.top-name { font-size: 27rpx; font-weight: 600; color: var(--text); }
.sync-label { font-size: 22rpx; color: var(--muted); }
.top-right-actions { display: flex; align-items: center; gap: 24rpx; }
.top-action { font-size: 25rpx; color: var(--accent); font-weight: 500; }
.stream { flex: 1; height: 0; min-height: 0; padding: 24rpx 28rpx 8rpx; box-sizing: border-box; }
.bottom-anchor { height: 24rpx; }
.empty-wrap { padding: 80rpx 12rpx 0; text-align: center; }
.empty-title { display: block; font-size: 38rpx; font-weight: 700; color: var(--text); }
.empty-sub { display: block; font-size: 24rpx; color: var(--muted); margin-top: 10rpx; }
.quick-list { margin-top: 44rpx; display: flex; flex-direction: column; gap: 14rpx; }
.quick-item { display: flex; align-items: center; justify-content: space-between; background: var(--surface); padding: 24rpx 28rpx; border-radius: 22rpx; box-shadow: var(--shadow); }
.pressed { opacity: 0.85; transform: scale(0.985); }
.quick-title { font-size: 27rpx; font-weight: 500; color: var(--text); }
.quick-arrow { font-size: 26rpx; color: var(--accent); }
.msg-group { margin-bottom: 28rpx; }
.bubble-user { background: var(--accent); color: var(--accent-ink); padding: 20rpx 26rpx; border-radius: 28rpx 28rpx 8rpx 28rpx; margin-left: auto; max-width: 84%; width: fit-content; font-size: 27rpx; line-height: 1.5; }
.user-text { color: var(--accent-ink); font-size: 27rpx; line-height: 1.5; }
.meta-row { display: flex; align-items: center; margin: 8rpx 4rpx 8rpx; }
.meta-right { justify-content: flex-end; text-align: right; }
.meta-line { display: block; font-size: 20rpx; color: var(--muted); margin: 6rpx 4rpx 8rpx; }
.bubble-ai { background: var(--surface); border-radius: 28rpx 28rpx 28rpx 8rpx; padding: 22rpx 26rpx; box-shadow: var(--shadow); max-width: 92%; width: fit-content; }
.ai-text { color: var(--text); font-size: 27rpx; line-height: 1.65; }
.err-text { color: var(--danger); font-size: 26rpx; line-height: 1.55; }
.ai-ops { display: flex; gap: 22rpx; margin-top: 14rpx; padding-top: 10rpx; border-top: 1rpx solid var(--line); }
.mini-action { font-size: 22rpx; color: var(--accent); font-weight: 500; }
.approval-box { margin-top: 16rpx; padding: 18rpx; border-radius: 18rpx; background: var(--warn-soft); }
.approval-title { display: block; font-size: 26rpx; font-weight: 600; color: var(--text); }
.block { display: block; margin-top: 6rpx; }
.approval-actions { display: flex; gap: 12rpx; margin-top: 14rpx; }
.flex1 { flex: 1; margin: 0; }
.art-row { display: flex; flex-wrap: wrap; gap: 10rpx; margin-top: 12rpx; }
.art-chip { background: var(--accent-soft); color: var(--accent); padding: 8rpx 16rpx; border-radius: 999rpx; font-size: 22rpx; }
.composer { flex-shrink: 0; background: var(--surface); border-top: 1rpx solid var(--line); padding: 14rpx 22rpx calc(18rpx + env(safe-area-inset-bottom)); }
.mode-row { display: flex; gap: 12rpx; margin-bottom: 12rpx; }
.chip { padding: 8rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); font-size: 23rpx; color: var(--text-2); }
.chip-on { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.input-card { display: flex; align-items: flex-end; gap: 12rpx; background: var(--surface-muted); border-radius: 28rpx; padding: 12rpx 12rpx 12rpx 24rpx; }
.chat-textarea { flex: 1; min-height: 56rpx; max-height: 180rpx; font-size: 28rpx; color: var(--text); line-height: 1.5; padding-top: 6rpx; }
.send-btn { width: 62rpx; height: 62rpx; line-height: 62rpx; text-align: center; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-weight: 600; font-size: 28rpx; padding: 0; margin: 0; border: none; flex-shrink: 0; }
.send-dim { opacity: 0.4; }
</style>
