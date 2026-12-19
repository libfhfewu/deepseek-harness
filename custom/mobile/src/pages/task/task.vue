<template>
  <view class="page">
    <view v-if="task" class="card">
      <text class="title">{{ task.title }}</text>
      <text class="muted block">状态：{{ task.status }} · 类型：{{ task.kind }}</text>
      <text class="prompt-text">{{ task.prompt }}</text>
      <view v-if="task.resultText" class="result-box">
        <text>{{ task.resultText }}</text>
      </view>
      <view v-if="task.error" class="error-box">
        <text>{{ task.error }}</text>
      </view>
    </view>

    <view v-if="task && task.pendingApproval" class="card approval-card">
      <text class="section-title">待远程审批</text>
      <text class="approval-title">{{ task.pendingApproval.title }}</text>
      <text class="muted block">{{ task.pendingApproval.detail }}</text>
      <view class="approval-actions">
        <button class="btn-danger flex1" @click="handleApproval(false)">拒绝</button>
        <button class="btn-primary flex1" @click="handleApproval(true)">允许执行</button>
      </view>
    </view>

    <view class="card">
      <text class="section-title">执行时间线</text>
      <view v-if="events.length === 0" class="muted">暂无执行日志</view>
      <view v-for="evt in events" :key="evt.seq" class="event-row">
        <text class="seq">#{{ evt.seq }}</text>
        <text class="event-msg">{{ evt.message }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { ref } from 'vue'
import {
  fetchTaskDetail,
  resolveApproval,
  type MobileTask,
  type MobileTaskEvent,
} from '../../api/relay'

const taskId = ref('')
const task = ref<MobileTask | null>(null)
const events = ref<MobileTaskEvent[]>([])
let timer: ReturnType<typeof setInterval> | null = null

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

async function handleApproval(approved: boolean) {
  const approval = task.value?.pendingApproval
  if (!approval) return
  try {
    await resolveApproval(approval.approvalId, approved)
    uni.showToast({ title: approved ? '已批准' : '已拒绝', icon: 'success' })
    await load()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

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
.page { padding: 24rpx; }
.title { font-size: 32rpx; font-weight: 600; display: block; }
.block { display: block; margin-top: 8rpx; }
.section-title { font-size: 30rpx; font-weight: 600; display: block; margin-bottom: 16rpx; }
.prompt-text { display: block; margin-top: 16rpx; color: #c7cedb; line-height: 1.6; }
.result-box { margin-top: 18rpx; padding: 18rpx; border-radius: 14rpx; background: rgba(126, 231, 164, 0.12); color: #7ee7a4; }
.error-box { margin-top: 18rpx; padding: 18rpx; border-radius: 14rpx; background: rgba(255, 123, 116, 0.12); color: #ff7b74; }
.approval-card { border-color: #5b4a1f; }
.approval-title { font-size: 30rpx; font-weight: 600; color: #f2cd6b; display: block; }
.approval-actions { display: flex; gap: 16rpx; margin-top: 20rpx; }
.flex1 { flex: 1; margin: 0; }
.event-row { display: flex; gap: 16rpx; padding: 12rpx 0; border-top: 1px solid #222630; }
.seq { color: #4fd6b8; font-size: 24rpx; }
.event-msg { flex: 1; font-size: 26rpx; }
</style>
