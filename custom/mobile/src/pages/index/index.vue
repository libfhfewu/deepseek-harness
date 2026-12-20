<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <!-- 顶部紧凑状态栏 -->
    <view class="top-bar">
      <view class="top-left">
        <view :class="['status-dot', device && device.online ? 'on' : 'off']" />
        <text class="top-name">{{ device ? device.name : '未绑定设备' }}</text>
        <text v-if="hasActive" class="sync-label">· 更新中</text>
      </view>
      <text class="top-action" @click="loadTasks(true)">刷新</text>
    </view>

    <scroll-view scroll-y class="stream">
      <view v-if="tasks.length === 0" class="paper-card empty-card">
        <text class="empty-title">开始一段对话</text>
        <text class="muted block">可以检索知识库、让电脑处理任务，或记录你的想法</text>
        <button v-if="!device" class="btn-accent empty-btn" @click="goBind">去绑定电脑</button>
      </view>

      <view v-for="item in tasks" :key="item.taskId" class="msg-group" @click="openTask(item.taskId)">
        <view class="bubble-user">{{ item.prompt }}</view>
        <view class="meta-row">
          <text class="meta-line">{{ kindLabel(item.kind) }} · {{ statusLabel(item.status) }}</text>
          <text
            v-if="item.status === 'failed' || item.status === 'canceled'"
            class="mini-action"
            @click.stop="retryTask(item)"
          >
            重试
          </text>
          <text
            v-else-if="item.resultText"
            class="mini-action"
            @click.stop="copyText(item.resultText)"
          >
            复制
          </text>
        </view>
        <view class="bubble-ai">
          <text v-if="item.resultText" class="ai-text">{{ item.resultText }}</text>
          <text v-else-if="item.error" class="err-text">{{ item.error }}</text>
          <text v-else class="muted">正在等待本机处理…</text>

          <view v-if="item.pendingApproval" class="approval-box" @click.stop>
            <text class="approval-tag">待确认</text>
            <text class="approval-title">{{ item.pendingApproval.title }}</text>
            <text class="muted block">{{ item.pendingApproval.detail }}</text>
            <view class="approval-actions">
              <button class="btn-danger-soft flex1" @click="decide(item.pendingApproval.approvalId, false)">拒绝</button>
              <button class="btn-accent flex1" @click="decide(item.pendingApproval.approvalId, true)">允许执行</button>
            </view>
          </view>

          <view v-if="item.artifacts && item.artifacts.length" class="art-row">
            <text
              v-for="(art, idx) in item.artifacts"
              :key="idx"
              class="art-chip"
              @click.stop="copyText(art.url)"
            >
              {{ art.title }}
            </text>
          </view>
        </view>
      </view>
    </scroll-view>

    <!-- 底部输入栏 -->
    <view class="composer">
      <scroll-view scroll-x class="chips-bar">
        <view class="chips-inner">
          <text :class="['chip', kbMode ? 'chip-on' : '']" @click="toggleKb">知识库：{{ kbMode ? '开' : '关' }}</text>
          <text class="chip" @click="quickFill('agent', '帮我总结今天的工作进度并列出明日待办')">日报总结</text>
          <text class="chip" @click="quickFill('kb_search', '检索部署与架构笔记里的重点')">查资料</text>
          <text class="chip" @click="quickFill('canvas_create', '生成 4 镜头产品介绍分镜')">分镜草稿</text>
          <text class="chip" @click="quickFill('speech', '大家好，欢迎来到今天的分享。')">生成配音</text>
        </view>
      </scroll-view>
      <view class="input-row">
        <input
          v-model="prompt"
          class="chat-input"
          placeholder="输入消息或任务指令…"
          confirm-type="send"
          @confirm="submit"
        />
        <text v-if="prompt" class="clear-btn" @click="prompt = ''">×</text>
        <button :class="['send-btn', (!prompt.trim() || submitting) ? 'send-dim' : '']" :disabled="submitting" @click="submit">↑</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import {
  createTask,
  fetchTasks,
  getBoundDevice,
  resolveApproval,
  type MobileDevice,
  type MobileTask,
  type RelayTaskKind,
} from '../../api/relay'
import { getTheme, type MobileTheme } from '../../utils/theme'

const theme = ref<MobileTheme>('light')
const device = ref<MobileDevice | null>(null)
const kbMode = ref(true)
const activeKind = ref<RelayTaskKind>('agent')
const prompt = ref('')
const submitting = ref(false)
const tasks = ref<MobileTask[]>([])
let pollTimer: ReturnType<typeof setInterval> | null = null

const hasActive = computed(() =>
  tasks.value.some((t) => ['queued', 'dispatched', 'running', 'waiting_approval'].includes(t.status)),
)

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function syncPolling() {
  if (hasActive.value && !pollTimer) {
    pollTimer = setInterval(() => void loadTasks(false), 2500)
  } else if (!hasActive.value && pollTimer) {
    stopPolling()
  }
}

function toggleKb() {
  kbMode.value = !kbMode.value
  activeKind.value = kbMode.value ? 'kb_search' : 'agent'
}

function quickFill(kind: RelayTaskKind, text: string) {
  activeKind.value = kind
  kbMode.value = kind === 'kb_search'
  prompt.value = text
}

function kindLabel(kind: string): string {
  const map: Record<string, string> = {
    agent: '助理任务',
    kb_search: '知识检索',
    canvas_create: '视频分镜',
    canvas_render: '成片导出',
    speech: '语音合成',
  }
  return map[kind] || kind
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    queued: '排队中',
    dispatched: '已领取',
    running: '执行中',
    waiting_approval: '待确认',
    succeeded: '已完成',
    failed: '失败',
    canceled: '已取消',
  }
  return map[status] || status
}

function goBind() {
  uni.switchTab({ url: '/pages/bind/bind' })
}

function copyText(text: string) {
  uni.setClipboardData({
    data: text,
    success: () => uni.showToast({ title: '已复制', icon: 'success' }),
  })
}

async function loadTasks(manual = false) {
  if (!device.value) {
    tasks.value = []
    stopPolling()
    return
  }
  try {
    const res = await fetchTasks(device.value.deviceId)
    tasks.value = res.items || []
    syncPolling()
    if (manual) uni.showToast({ title: '已刷新', icon: 'none' })
  } catch (err) {
    if (manual) uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function submit() {
  if (!device.value) {
    goBind()
    return
  }
  const text = prompt.value.trim()
  if (!text) return
  submitting.value = true
  try {
    await createTask({
      deviceId: device.value.deviceId,
      kind: activeKind.value,
      prompt: text,
      payload: { useKb: kbMode.value },
    })
    prompt.value = ''
    activeKind.value = kbMode.value ? 'kb_search' : 'agent'
    await loadTasks(false)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function retryTask(item: MobileTask) {
  if (!device.value) {
    goBind()
    return
  }
  try {
    await createTask({
      deviceId: device.value.deviceId,
      kind: item.kind,
      prompt: item.prompt,
      payload: { useKb: kbMode.value },
    })
    uni.showToast({ title: '已重新下发', icon: 'success' })
    await loadTasks(false)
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
  device.value = getBoundDevice()
  const preset = uni.getStorageSync('wuli_chat_preset') as { kind?: RelayTaskKind; prompt?: string } | undefined
  if (preset && preset.prompt) {
    activeKind.value = preset.kind || 'agent'
    prompt.value = preset.prompt
    uni.removeStorageSync('wuli_chat_preset')
  }
  void loadTasks(false)
})

onHide(stopPolling)
onUnload(stopPolling)
</script>

<style scoped>
.page { display: flex; flex-direction: column; height: 100vh; }
.top-bar { display: flex; align-items: center; justify-content: space-between; padding: 16rpx 32rpx; background: var(--surface); border-bottom: 1rpx solid var(--line); }
.top-left { display: flex; align-items: center; gap: 10rpx; }
.status-dot { width: 12rpx; height: 12rpx; border-radius: 50%; }
.status-dot.on { background: var(--ok); }
.status-dot.off { background: var(--muted); }
.top-name { font-size: 25rpx; font-weight: 500; color: var(--text); }
.sync-label { font-size: 22rpx; color: var(--muted); }
.top-action { font-size: 24rpx; color: var(--accent); font-weight: 500; }
.stream { flex: 1; padding: 24rpx 32rpx; box-sizing: border-box; }
.empty-card { text-align: center; padding: 64rpx 32rpx; margin-top: 64rpx; }
.empty-title { display: block; font-size: 32rpx; font-weight: 600; margin-bottom: 12rpx; }
.empty-btn { margin-top: 28rpx; }
.block { display: block; margin-top: 8rpx; }
.msg-group { margin-bottom: 34rpx; }
.bubble-user { background: var(--accent); color: var(--accent-ink); padding: 20rpx 26rpx; border-radius: 28rpx 28rpx 8rpx 28rpx; margin-left: auto; max-width: 82%; width: fit-content; font-size: 27rpx; line-height: 1.5; }
.meta-row { display: flex; align-items: center; justify-content: space-between; margin: 14rpx 6rpx 8rpx; }
.meta-line { font-size: 21rpx; color: var(--muted); }
.mini-action { font-size: 21rpx; color: var(--accent); font-weight: 500; }
.bubble-ai { background: var(--surface); border-radius: 28rpx 28rpx 28rpx 8rpx; padding: 24rpx 26rpx; box-shadow: var(--shadow); }
.ai-text { color: var(--text); font-size: 27rpx; line-height: 1.65; }
.err-text { color: var(--danger); font-size: 27rpx; line-height: 1.55; }
.approval-box { margin-top: 18rpx; padding: 22rpx; border-radius: 20rpx; background: var(--warn-soft); }
.approval-tag { font-size: 22rpx; color: var(--warn); font-weight: 600; }
.approval-title { display: block; font-size: 28rpx; font-weight: 600; margin-top: 8rpx; color: var(--text); }
.approval-actions { display: flex; gap: 14rpx; margin-top: 18rpx; }
.flex1 { flex: 1; margin: 0; }
.art-row { display: flex; flex-wrap: wrap; gap: 10rpx; margin-top: 14rpx; }
.art-chip { background: var(--accent-soft); color: var(--accent); padding: 8rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; }
.composer { background: var(--surface); border-top: 1rpx solid var(--line); padding: 14rpx 24rpx calc(20rpx + env(safe-area-inset-bottom)); }
.chips-bar { white-space: nowrap; margin-bottom: 14rpx; }
.chips-inner { display: inline-flex; gap: 12rpx; }
.chip { padding: 10rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); font-size: 23rpx; color: var(--text-2); }
.chip-on { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.input-row { display: flex; align-items: center; gap: 12rpx; padding: 8rpx 8rpx 8rpx 26rpx; border-radius: 999rpx; background: var(--surface-muted); }
.chat-input { flex: 1; color: var(--text); font-size: 27rpx; }
.clear-btn { color: var(--muted); font-size: 32rpx; padding: 0 8rpx; line-height: 1; }
.send-btn { width: 64rpx; height: 64rpx; line-height: 64rpx; text-align: center; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-weight: 600; font-size: 30rpx; padding: 0; margin: 0; border: none; }
.send-dim { opacity: 0.45; }
</style>
