<template>
  <view :class="['shell page', theme === 'light' ? 'theme-light' : '']">
    <!-- 顶部设备状态条 -->
    <view class="status-bar">
      <view class="brand">
        <view class="brand-dot">W</view>
        <view>
          <text class="brand-name">{{ device ? device.name : 'AI 对话助理' }}</text>
          <view class="sub-row">
            <view :class="['pulse-dot', device && device.online ? 'on' : 'off']" />
            <text class="muted">{{ device ? (device.online ? '在线 · 实时同步' : '离线 · 排队等待') : '未绑定设备' }}</text>
          </view>
        </view>
      </view>
      <text class="accent-link" @click="loadTasks">刷新</text>
    </view>

    <!-- 对话与任务流 -->
    <scroll-view scroll-y class="stream">
      <view v-if="tasks.length === 0" class="glass-card empty-card">
        <text class="empty-title">给本机电脑下发第一条指令</text>
        <text class="muted block">支持知识库问答、代码/脚本任务、网页调研与媒体创作</text>
      </view>

      <view v-for="item in tasks" :key="item.taskId" class="msg-group" @click="openTask(item.taskId)">
        <view class="bubble-user">{{ item.prompt }}</view>
        <view class="tool-pill">{{ item.kind }} · {{ statusLabel(item.status) }}</view>
        <view class="bubble-ai">
          <text v-if="item.resultText" class="ok-text">{{ item.resultText }}</text>
          <text v-else-if="item.error" class="err-text">{{ item.error }}</text>
          <text v-else class="muted">任务已下发到本机，点击查看实时进度与日志…</text>

          <view v-if="item.pendingApproval" class="approval-box" @click.stop>
            <text class="warn-badge">远程审批</text>
            <text class="approval-title">{{ item.pendingApproval.title }}</text>
            <text class="muted block">{{ item.pendingApproval.detail }}</text>
            <view class="approval-actions">
              <button class="btn-danger flex1" @click="decide(item.pendingApproval.approvalId, false)">拒绝</button>
              <button class="btn-primary flex1" @click="decide(item.pendingApproval.approvalId, true)">允许执行</button>
            </view>
          </view>

          <view v-if="item.artifacts && item.artifacts.length" class="art-row">
            <text v-for="(art, idx) in item.artifacts" :key="idx" class="art-chip">
              {{ art.kind }} · {{ art.title }}
            </text>
          </view>
        </view>
      </view>
    </scroll-view>

    <!-- 底部悬浮输入区 -->
    <view class="composer">
      <scroll-view scroll-x class="chips-bar">
        <view class="chips-inner">
          <text :class="['chip', kbMode ? 'chip-on' : '']" @click="toggleKb">知识库 · {{ kbMode ? '开' : '关' }}</text>
          <text class="chip" @click="quickFill('agent', '帮我总结今天的工作进度并列出明日待办')">日报总结</text>
          <text class="chip" @click="quickFill('kb_search', '检索我的部署与架构笔记要点')">查资料</text>
          <text class="chip" @click="quickFill('canvas_create', '帮我生成一个 4 镜头产品介绍分镜')">媒体创作</text>
        </view>
      </scroll-view>
      <view class="input-row">
        <input
          v-model="prompt"
          class="chat-input"
          placeholder="输入指令，调度本机电脑…"
          confirm-type="send"
          @confirm="submit"
        />
        <button class="send-btn" :disabled="submitting" @click="submit">↑</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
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

const theme = ref<MobileTheme>('dark')
const device = ref<MobileDevice | null>(null)
const kbMode = ref(true)
const activeKind = ref<RelayTaskKind>('agent')
const prompt = ref('')
const submitting = ref(false)
const tasks = ref<MobileTask[]>([])

function toggleKb() {
  kbMode.value = !kbMode.value
  activeKind.value = kbMode.value ? 'kb_search' : 'agent'
}

function quickFill(kind: RelayTaskKind, text: string) {
  activeKind.value = kind
  kbMode.value = kind === 'kb_search'
  prompt.value = text
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    queued: '排队中',
    dispatched: '已领取',
    running: '执行中',
    waiting_approval: '待审批',
    succeeded: '已完成',
    failed: '失败',
    canceled: '已取消',
  }
  return map[status] || status
}

async function loadTasks() {
  if (!device.value) {
    tasks.value = []
    return
  }
  try {
    const res = await fetchTasks(device.value.deviceId)
    tasks.value = res.items || []
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function submit() {
  if (!device.value) {
    uni.switchTab({ url: '/pages/bind/bind' })
    return
  }
  const text = prompt.value.trim()
  if (!text) return
  submitting.value = true
  try {
    await createTask({ deviceId: device.value.deviceId, kind: activeKind.value, prompt: text })
    prompt.value = ''
    activeKind.value = kbMode.value ? 'kb_search' : 'agent'
    await loadTasks()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function decide(approvalId: string, approved: boolean) {
  try {
    await resolveApproval(approvalId, approved)
    uni.showToast({ title: approved ? '已批准' : '已拒绝', icon: 'success' })
    await loadTasks()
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
  void loadTasks()
})
</script>

<style scoped>
.page { display: flex; flex-direction: column; height: 100vh; }
.status-bar { display: flex; justify-content: space-between; align-items: center; padding: 18rpx 26rpx; background: var(--surface); border-bottom: 1rpx solid var(--border); }
.brand { display: flex; align-items: center; gap: 16rpx; }
.brand-dot { width: 56rpx; height: 56rpx; border-radius: 18rpx; background: linear-gradient(135deg, #34d399, #38bdf8 55%, #818cf8); color: #031510; font-weight: 800; display: flex; align-items: center; justify-content: center; }
.brand-name { font-size: 30rpx; font-weight: 600; color: var(--text); }
.sub-row { display: flex; align-items: center; gap: 10rpx; margin-top: 4rpx; }
.pulse-dot { width: 12rpx; height: 12rpx; border-radius: 50%; }
.pulse-dot.on { background: var(--emerald); }
.pulse-dot.off { background: var(--muted); }
.accent-link { color: var(--accent); font-size: 26rpx; font-weight: 500; }
.stream { flex: 1; padding: 24rpx; box-sizing: border-box; }
.empty-card { text-align: center; padding: 48rpx 32rpx; }
.empty-title { display: block; font-size: 30rpx; font-weight: 600; margin-bottom: 10rpx; }
.block { display: block; margin-top: 6rpx; }
.msg-group { margin-bottom: 30rpx; }
.bubble-user { background: linear-gradient(135deg, var(--accent), var(--accent-2)); color: #041e19; font-weight: 500; padding: 18rpx 26rpx; border-radius: 30rpx 30rpx 10rpx 30rpx; margin-left: auto; max-width: 82%; width: fit-content; }
.tool-pill { display: inline-block; margin: 14rpx 0 10rpx; padding: 6rpx 18rpx; border-radius: 999rpx; background: var(--surface-2); border: 1rpx solid var(--border); color: var(--muted); font-size: 22rpx; }
.bubble-ai { background: var(--surface); border: 1rpx solid var(--border); border-radius: 30rpx 30rpx 30rpx 10rpx; padding: 22rpx; }
.ok-text { color: var(--emerald); line-height: 1.55; }
.err-text { color: var(--rose); line-height: 1.55; }
.approval-box { margin-top: 18rpx; padding: 20rpx; border-radius: 22rpx; border: 1rpx solid rgba(251, 191, 36, 0.38); background: var(--amber-soft); }
.warn-badge { font-size: 22rpx; color: var(--amber); font-weight: 600; }
.approval-title { display: block; font-size: 28rpx; font-weight: 600; margin-top: 8rpx; }
.approval-actions { display: flex; gap: 14rpx; margin-top: 18rpx; }
.flex1 { flex: 1; margin: 0; }
.art-row { display: flex; flex-wrap: wrap; gap: 10rpx; margin-top: 14rpx; }
.art-chip { background: var(--accent-soft); color: var(--accent); padding: 6rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; }
.composer { background: var(--surface); border-top: 1rpx solid var(--border); padding: 14rpx 20rpx 22rpx; }
.chips-bar { white-space: nowrap; margin-bottom: 14rpx; }
.chips-inner { display: inline-flex; gap: 12rpx; }
.chip { padding: 10rpx 22rpx; border-radius: 999rpx; background: var(--surface-2); border: 1rpx solid var(--border); font-size: 24rpx; color: var(--text-2); }
.chip-on { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); font-weight: 600; }
.input-row { display: flex; align-items: center; gap: 14rpx; padding: 8rpx 8rpx 8rpx 26rpx; border-radius: 999rpx; background: var(--surface-2); border: 1rpx solid var(--border-hi); }
.chat-input { flex: 1; color: var(--text); font-size: 26rpx; }
.send-btn { width: 64rpx; height: 64rpx; line-height: 64rpx; text-align: center; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-weight: 700; font-size: 30rpx; padding: 0; margin: 0; border: none; }
</style>
