<template>
  <view class="page">
    <view class="search-bar">
      <input
        v-model="query"
        class="search-input"
        placeholder="搜索本机知识库（混合检索 + Rerank）…"
        confirm-type="search"
        @confirm="search"
      />
      <button class="search-btn" @click="search">检索</button>
    </view>

    <view v-if="results.length === 0" class="card empty">
      <text class="muted">输入关键词后将向已绑定的电脑下发 `kb_search` 检索任务。</text>
    </view>

    <view v-for="item in results" :key="item.taskId" class="card result-card" @click="openTask(item.taskId)">
      <view class="row">
        <text class="badge">知识库</text>
        <text class="muted">{{ item.status }}</text>
      </view>
      <text class="title">{{ item.prompt }}</text>
      <text class="snippet">{{ item.resultText || '等待电脑端返回命中片段…' }}</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { createTask, fetchTasks, getBoundDevice, type MobileTask } from '../../api/relay'

const query = ref('')
const results = ref<MobileTask[]>([])

async function load() {
  const device = getBoundDevice()
  if (!device) {
    results.value = []
    return
  }
  try {
    const res = await fetchTasks(device.deviceId)
    results.value = (res.items || []).filter((item) => item.kind === 'kb_search')
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function search() {
  const device = getBoundDevice()
  if (!device) {
    uni.switchTab({ url: '/pages/bind/bind' })
    return
  }
  const text = query.value.trim()
  if (!text) return
  try {
    await createTask({ deviceId: device.deviceId, kind: 'kb_search', prompt: text })
    query.value = ''
    uni.showToast({ title: '已发起检索', icon: 'success' })
    await load()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function openTask(taskId: string) {
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
}

onShow(() => void load())
</script>

<style scoped>
.page { padding: 24rpx; }
.search-bar { display: flex; gap: 14rpx; margin-bottom: 24rpx; }
.search-input { flex: 1; background: #15171d; border: 1rpx solid rgba(255,255,255,0.1); border-radius: 999rpx; padding: 18rpx 28rpx; color: #edf1f7; }
.search-btn { background: #4fd6b8; color: #06211b; font-weight: 600; border-radius: 999rpx; padding: 0 32rpx; font-size: 26rpx; margin: 0; }
.row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12rpx; }
.badge { background: rgba(79,214,184,0.14); color: #4fd6b8; padding: 4rpx 16rpx; border-radius: 999rpx; font-size: 22rpx; }
.title { display: block; font-size: 30rpx; font-weight: 600; margin-bottom: 8rpx; }
.snippet { display: block; font-size: 26rpx; color: #c7cedb; line-height: 1.5; }
.empty { text-align: center; padding: 48rpx 28rpx; }
</style>
