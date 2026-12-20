<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <view v-if="task" class="paper-card">
      <text class="title">{{ task.title }}</text>
      <text class="muted block">{{ task.kind }} · {{ statusLabel(task.status) }}</text>
      <text class="prompt-text">{{ task.prompt }}</text>
      <view v-if="task.resultText" class="result-box">
        <text>{{ task.resultText }}</text>
      </view>
      <view v-if="task.error" class="error-box">
        <text>{{ task.error }}</text>
      </view>
      <view class="btn-row">
        <button v-if="task.resultText" class="btn-soft flex1" @click="copyText(task.resultText)">复制结果</button>
        <button v-else class="btn-soft flex1" @click="copyText(task.prompt)">复制指令</button>
        <button
          v-if="task.status === 'failed' || task.status === 'canceled'"
          class="btn-accent flex1"
          @click="retryCurrent"
        >
          重试任务
        </button>
      </view>
    </view>

    <template v-if="task && task.artifacts && task.artifacts.length">
      <text class="group-title">任务产物</text>
      <view class="group-card">
        <view v-for="(art, idx) in task.artifacts" :key="idx" :class="['event-row', idx > 0 ? 'row-line' : '']">
          <view class="flex1">
            <text class="art-name">{{ art.title }}</text>
            <text class="muted block">{{ art.kind }}</text>
          </view>
          <text class="text-link" @click="copyText(art.url)">复制链接</text>
        </view>
      </view>
    </template>

    <view v-if="task && task.pendingApproval" class="paper-card approval-card">
      <text class="approval-tag">待确认操作</text>
      <text class="approval-title">{{ task.pendingApproval.title }}</text>
      <text class="muted block">{{ task.pendingApproval.detail }}</text>
      <view class="btn-row">
        <button class="btn-danger-soft flex1" @click="handleApproval(false)">拒绝</button>
        <button class="btn-accent flex1" @click="handleApproval(true)">允许执行</button>
      </view>
    </view>

    <text class="group-title">执行记录</text>
    <view class="group-card">
      <view v-if="events.length === 0" class="empty-row">
        <text class="muted">暂无执行日志</text>
      </view>
      <view v-for="(evt, idx) in events" :key="evt.seq" :class="['event-row', idx > 0 ? 'row-line' : '']">
        <text class="seq">{{ String(evt.seq).padStart(2, '0') }}</text>
        <text class="event-msg">{{ evt.message }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import { ref } from 'vue'
import {
  createTask,
  fetchTaskDetail,
  resolveApproval,
  type MobileTask,
  type MobileTaskEvent,
} from '../../api/relay'
import { getTheme, type MobileTheme } from '../../utils/theme'

const theme = ref<MobileTheme>('light')
const taskId = ref('')
const task = ref<MobileTask | null>(null)
const events = ref<MobileTaskEvent[]>([])
let timer: ReturnType<typeof setInterval> | null = null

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

async function load() {
  if (!taskId.value) return
  try {
    const res = await fetchTaskDetail(taskId.value)
    task.value = res.task
    events.value = res.events || []
    if (['succeeded', 'failed', 'canceled'].includes(res.task.status) && timer) {
      clearInterval(timer)
      timer = null
    }
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function copyText(text: string) {
  uni.setClipboardData({
    data: text,
    success: () => uni.showToast({ title: '已复制', icon: 'success' }),
  })
}

async function retryCurrent() {
  if (!task.value) return
  try {
    const res = await createTask({
      deviceId: task.value.deviceId,
      kind: task.value.kind,
      prompt: task.value.prompt,
    })
    uni.showToast({ title: '已重新下发', icon: 'success' })
    taskId.value = res.task.taskId
    await load()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function handleApproval(approved: boolean) {
  const approval = task.value?.pendingApproval
  if (!approval) return
  try {
    await resolveApproval(approval.approvalId, approved)
    uni.showToast({ title: approved ? '已允许' : '已拒绝', icon: 'success' })
    await load()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

onShow(() => {
  theme.value = getTheme()
})

onLoad((query) => {
  taskId.value = String(query?.taskId || '')
  void load()
  timer = setInterval(() => void load(), 2500)
})

onUnload(() => {
  if (timer) clearInterval(timer)
  timer = null
})
</script>

<style scoped>
.page { padding: 24rpx 32rpx 48rpx; }
.title { font-size: 34rpx; font-weight: 600; display: block; color: var(--text); }
.block { display: block; margin-top: 8rpx; }
.prompt-text { display: block; margin-top: 18rpx; color: var(--text-2); line-height: 1.6; font-size: 27rpx; }
.result-box { margin-top: 20rpx; padding: 20rpx; border-radius: 18rpx; background: var(--ok-soft); color: var(--ok); font-size: 26rpx; line-height: 1.55; }
.error-box { margin-top: 20rpx; padding: 20rpx; border-radius: 18rpx; background: var(--danger-soft); color: var(--danger); font-size: 26rpx; }
.approval-card { background: var(--warn-soft); box-shadow: none; }
.approval-tag { font-size: 22rpx; font-weight: 600; color: var(--warn); }
.approval-title { font-size: 30rpx; font-weight: 600; color: var(--text); display: block; margin-top: 10rpx; }
.btn-row { display: flex; gap: 16rpx; margin-top: 22rpx; }
.flex1 { flex: 1; margin: 0; }
.group-title { display: block; font-size: 24rpx; font-weight: 600; color: var(--muted); margin: 8rpx 8rpx 14rpx; }
.event-row { display: flex; gap: 20rpx; padding: 22rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.seq { color: var(--muted); font-size: 22rpx; font-variant-numeric: tabular-nums; flex-shrink: 0; }
.event-msg { flex: 1; font-size: 26rpx; color: var(--text-2); line-height: 1.5; }
.empty-row { text-align: center; padding: 36rpx 0; }
.art-name { font-size: 27rpx; font-weight: 500; color: var(--text); }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; flex-shrink: 0; }
</style>
