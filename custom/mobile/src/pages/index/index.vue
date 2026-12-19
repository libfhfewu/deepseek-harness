<template>
  <view class="page">
    <view class="card header-card">
      <view class="row">
        <view>
          <text class="title">{{ device ? device.name : '未绑定电脑' }}</text>
          <text class="muted block">{{ device ? (device.online ? '在线 · 可下发远程任务' : '离线 · 任务将进入队列') : '请先前往「设备」页配对绑定' }}</text>
        </view>
        <view :class="['dot', device && device.online ? 'dot-on' : 'dot-off']" />
      </view>
    </view>

    <view class="card">
      <text class="section-title">快捷指令</text>
      <view class="quick-grid">
        <button class="btn-ghost quick-btn" @click="usePreset('kb_search', '检索我的知识库最新笔记')">查知识库</button>
        <button class="btn-ghost quick-btn" @click="usePreset('canvas_create', '帮我生成一个 5 镜头的雨夜赛博猫短视频分镜')">做视频分镜</button>
        <button class="btn-ghost quick-btn" @click="usePreset('speech', '大家好，欢迎来到今天的短视频分享。')">生成配音</button>
        <button class="btn-ghost quick-btn" @click="usePreset('agent', '总结今天的工作待办并输出清单')">执行任务</button>
      </view>
    </view>

    <view class="card">
      <text class="section-title">下发指令</text>
      <picker :range="kindLabels" :value="kindIndex" @change="onKindChange">
        <view class="picker-box">任务类型：{{ kindLabels[kindIndex] }}</view>
      </picker>
      <textarea
        v-model="prompt"
        class="input-area"
        placeholder="输入想让本机电脑执行的指令…"
        maxlength="1000"
      />
      <button class="btn-primary" :disabled="submitting" @click="submit">
        {{ submitting ? '发送中…' : '发送到本机执行' }}
      </button>
    </view>

    <view class="card">
      <view class="row">
        <text class="section-title">最近任务</text>
        <text class="link" @click="loadTasks">刷新</text>
      </view>
      <view v-if="tasks.length === 0" class="muted empty">暂无任务记录</view>
      <view v-for="item in tasks" :key="item.taskId" class="task-row" @click="openTask(item.taskId)">
        <view class="grow">
          <text class="task-title">{{ item.title }}</text>
          <text class="muted block">{{ item.kind }} · {{ statusLabel(item.status) }}</text>
        </view>
        <text v-if="item.pendingApproval" class="badge-warn">待审批</text>
        <text v-else class="arrow">›</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { createTask, fetchTasks, getBoundDevice, type MobileDevice, type MobileTask, type RelayTaskKind } from '../../api/relay'

const kinds: RelayTaskKind[] = ['agent', 'kb_search', 'canvas_create', 'speech', 'canvas_render']
const kindLabels = ['通用 Agent', '知识库检索', 'AI 视频分镜', '语音合成', '导出成片']

const device = ref<MobileDevice | null>(null)
const kindIndex = ref(0)
const prompt = ref('')
const submitting = ref(false)
const tasks = ref<MobileTask[]>([])

function onKindChange(event: { detail: { value: number } }) {
  kindIndex.value = Number(event.detail.value || 0)
}

function usePreset(kind: RelayTaskKind, text: string) {
  kindIndex.value = Math.max(0, kinds.indexOf(kind))
  prompt.value = text
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    queued: '排队中',
    dispatched: '已领取',
    running: '执行中',
    waiting_approval: '等待审批',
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
  if (!prompt.value.trim()) {
    uni.showToast({ title: '请先输入指令', icon: 'none' })
    return
  }
  submitting.value = true
  try {
    const res = await createTask({
      deviceId: device.value.deviceId,
      kind: kinds[kindIndex.value],
      prompt: prompt.value.trim(),
    })
    prompt.value = ''
    uni.showToast({ title: '已下发', icon: 'success' })
    await loadTasks()
    uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(res.task.taskId)}` })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    submitting.value = false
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
.page { padding: 24rpx; }
.row { display: flex; justify-content: space-between; align-items: center; }
.block { display: block; margin-top: 6rpx; }
.title { font-size: 34rpx; font-weight: 600; }
.section-title { font-size: 30rpx; font-weight: 600; display: block; margin-bottom: 18rpx; }
.dot { width: 20rpx; height: 20rpx; border-radius: 50%; }
.dot-on { background: #7ee7a4; }
.dot-off { background: #667085; }
.quick-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16rpx; }
.quick-btn { margin: 0; font-size: 26rpx; }
.picker-box { background: #1d2028; border: 1px solid #2a2f39; border-radius: 14rpx; padding: 18rpx; margin-bottom: 16rpx; }
.input-area { width: 100%; min-height: 160rpx; background: #101218; border: 1px solid #2a2f39; border-radius: 14rpx; padding: 18rpx; box-sizing: border-box; margin-bottom: 18rpx; color: #e9edf5; }
.task-row { display: flex; align-items: center; padding: 18rpx 0; border-top: 1px solid #222630; }
.grow { flex: 1; }
.task-title { font-size: 28rpx; }
.badge-warn { background: rgba(242, 205, 107, 0.16); color: #f2cd6b; padding: 6rpx 14rpx; border-radius: 999rpx; font-size: 22rpx; }
.link { color: #4fd6b8; font-size: 26rpx; }
.arrow { color: #8b93a7; font-size: 34rpx; }
.empty { padding: 20rpx 0; text-align: center; }
</style>
