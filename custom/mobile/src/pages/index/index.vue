<template>
  <view class="page">
    <!-- 顶部品牌与设备状态条 -->
    <view class="status-bar">
      <view class="brand">
        <view class="brand-dot">W</view>
        <view>
          <text class="brand-name">{{ device ? device.name : 'WuLi Agent' }}</text>
          <view class="sub-row">
            <view :class="['pulse-dot', device && device.online ? 'on' : 'off']" />
            <text class="muted">{{ device ? (device.online ? '在线 · 实时联动' : '离线 · 排队等待') : '未绑定设备' }}</text>
          </view>
        </view>
      </view>
      <text class="link" @click="loadTasks">刷新</text>
    </view>

    <!-- 对话与任务流 -->
    <scroll-view scroll-y class="stream">
      <view v-if="tasks.length === 0" class="empty-card">
        <text class="empty-title">给本机电脑下发第一条指令</text>
        <text class="muted block">支持知识库检索、AI 视频分镜、语音合成与导出成片</text>
      </view>

      <view v-for="item in tasks" :key="item.taskId" class="msg-group" @click="openTask(item.taskId)">
        <view class="bubble-user">{{ item.prompt }}</view>
        <view class="tool-pill">⚙ {{ item.kind }} · {{ statusLabel(item.status) }}</view>
        <view class="bubble-ai">
          <text v-if="item.resultText" class="ok-text">{{ item.resultText }}</text>
          <text v-else-if="item.error" class="err-text">{{ item.error }}</text>
          <text v-else class="muted">任务已下发到本机，点击查看实时进度与日志…</text>

          <view v-if="item.pendingApproval" class="approval-box" @click.stop>
            <text class="warn-badge">待远程审批</text>
            <text class="approval-title">{{ item.pendingApproval.title }}</text>
            <text class="muted block">{{ item.pendingApproval.detail }}</text>
            <view class="approval-actions">
              <button class="btn-danger flex1" @click="decide(item.pendingApproval.approvalId, false)">拒绝</button>
              <button class="btn-primary flex1" @click="decide(item.pendingApproval.approvalId, true)">允许执行</button>
            </view>
          </view>

          <view v-if="item.artifacts && item.artifacts.length" class="art-row">
            <text v-for="(art, idx) in item.artifacts" :key="idx" class="art-chip">
              {{ art.kind === 'video' ? '🎬' : art.kind === 'audio' ? '🎙' : '📄' }} {{ art.title }}
            </text>
          </view>
        </view>
      </view>
    </scroll-view>

    <!-- 底部悬浮输入区 -->
    <view class="composer">
      <scroll-view scroll-x class="chips-bar">
        <view class="chips-inner">
          <text :class="['chip', kbMode ? 'chip-on' : '']" @click="toggleKb">📚 知识库：{{ kbMode ? '开' : '关' }}</text>
          <text class="chip" @click="quickFill('canvas_create', '帮我生成一个 5 镜头的雨夜赛博猫短视频分镜')">🎬 分镜脚本</text>
          <text class="chip" @click="quickFill('speech', '大家好，欢迎来到今天的短视频分享。')">🎙 生成配音</text>
          <text class="chip" @click="quickFill('kb_search', '检索我的部署与开发笔记')">🔎 查知识库</text>
        </view>
      </scroll-view>
      <view class="input-row">
        <input
          v-model="prompt"
          class="chat-input"
          placeholder="给电脑发指令，例如：生成分镜或导出成片…"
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

const device = ref<MobileDevice | null>(null)
const kbMode = ref(false)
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
  device.value = getBoundDevice()
  void loadTasks()
})
</script>

<style scoped>
.page { display: flex; flex-direction: column; height: 100vh; background: #090b0f; }
.status-bar { display: flex; justify-content: space-between; align-items: center; padding: 18rpx 24rpx; background: #12151c; border-bottom: 1rpx solid rgba(255,255,255,0.08); }
.brand { display: flex; align-items: center; gap: 16rpx; }
.brand-dot { width: 56rpx; height: 56rpx; border-radius: 16rpx; background: linear-gradient(135deg, #4fd6b8, #3b82f6); color: #051c17; font-weight: 800; display: flex; align-items: center; justify-content: center; }
.brand-name { font-size: 30rpx; font-weight: 600; color: #edf1f7; }
.sub-row { display: flex; align-items: center; gap: 10rpx; margin-top: 4rpx; }
.pulse-dot { width: 14rpx; height: 14rpx; border-radius: 50%; }
.pulse-dot.on { background: #7ee7a4; }
.pulse-dot.off { background: #64748b; }
.link { color: #4fd6b8; font-size: 26rpx; }
.stream { flex: 1; padding: 24rpx; box-sizing: border-box; }
.empty-card { background: #12151c; border: 1rpx solid rgba(255,255,255,0.08); border-radius: 24rpx; padding: 48rpx 32rpx; text-align: center; }
.empty-title { display: block; font-size: 30rpx; font-weight: 600; margin-bottom: 12rpx; }
.block { display: block; margin-top: 6rpx; }
.msg-group { margin-bottom: 32rpx; }
.bubble-user { background: linear-gradient(135deg, #4fd6b8, #38bdf8); color: #041e19; font-weight: 500; padding: 18rpx 24rpx; border-radius: 28rpx 28rpx 8rpx 28rpx; margin-left: auto; max-width: 82%; width: fit-content; }
.tool-pill { display: inline-block; margin: 14rpx 0 10rpx; padding: 6rpx 18rpx; border-radius: 999rpx; background: #191d27; border: 1rpx solid rgba(255,255,255,0.08); color: #8b94a8; font-size: 22rpx; }
.bubble-ai { background: #12151c; border: 1rpx solid rgba(255,255,255,0.08); border-radius: 28rpx 28rpx 28rpx 8rpx; padding: 22rpx; }
.ok-text { color: #7ee7a4; line-height: 1.5; }
.err-text { color: #ff7b74; line-height: 1.5; }
.approval-box { margin-top: 18rpx; padding: 20rpx; border-radius: 20rpx; border: 1rpx solid rgba(244,201,93,0.45); background: rgba(244,201,93,0.08); }
.warn-badge { font-size: 22rpx; color: #f4c95d; font-weight: 600; }
.approval-title { display: block; font-size: 28rpx; font-weight: 600; margin-top: 8rpx; }
.approval-actions { display: flex; gap: 16rpx; margin-top: 18rpx; }
.flex1 { flex: 1; margin: 0; }
.art-row { display: flex; flex-wrap: wrap; gap: 12rpx; margin-top: 16rpx; }
.art-chip { background: rgba(79,214,184,0.14); color: #4fd6b8; padding: 8rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; }
.composer { background: #12151c; border-top: 1rpx solid rgba(255,255,255,0.08); padding: 14rpx 20rpx 20rpx; }
.chips-bar { white-space: nowrap; margin-bottom: 14rpx; }
.chips-inner { display: inline-flex; gap: 12rpx; }
.chip { padding: 10rpx 22rpx; border-radius: 999rpx; background: #191d27; border: 1rpx solid rgba(255,255,255,0.08); font-size: 24rpx; color: #edf1f7; }
.chip-on { border-color: #4fd6b8; color: #4fd6b8; background: rgba(79,214,184,0.14); }
.input-row { display: flex; align-items: center; gap: 14rpx; }
.chat-input { flex: 1; background: #191d27; border: 1rpx solid rgba(255,255,255,0.08); border-radius: 999rpx; padding: 18rpx 28rpx; color: #edf1f7; font-size: 26rpx; }
.send-btn { width: 72rpx; height: 72rpx; line-height: 72rpx; text-align: center; border-radius: 50%; background: #4fd6b8; color: #06211b; font-weight: 700; font-size: 32rpx; padding: 0; margin: 0; }
</style>
