<template>
  <view class="page">
    <view class="card">
      <view class="row">
        <text class="section-title">远程任务产物</text>
        <text class="link" @click="load">刷新</text>
      </view>
      <view v-if="items.length === 0" class="muted empty">
        暂无产物。完成视频导出、配音或图片生成后会自动汇总到这里。
      </view>
      <view v-for="(item, idx) in items" :key="idx" class="artifact-row">
        <view class="grow">
          <text class="artifact-title">{{ item.title }}</text>
          <text class="muted block">{{ item.kind }} · {{ item.taskTitle }}</text>
        </view>
        <button class="btn-ghost copy-btn" @click="copyUrl(item.url)">复制链接</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { fetchTasks, getBoundDevice, type MobileArtifact } from '../../api/relay'

interface ArtifactEntry extends MobileArtifact {
  taskTitle: string
}

const items = ref<ArtifactEntry[]>([])

async function load() {
  const device = getBoundDevice()
  if (!device) {
    items.value = []
    return
  }
  try {
    const res = await fetchTasks(device.deviceId)
    const collected: ArtifactEntry[] = []
    for (const task of res.items || []) {
      for (const art of task.artifacts || []) {
        collected.push({ ...art, taskTitle: task.title })
      }
    }
    items.value = collected
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function copyUrl(url: string) {
  uni.setClipboardData({
    data: url,
    success: () => uni.showToast({ title: '已复制链接', icon: 'success' }),
  })
}

onShow(() => void load())
</script>

<style scoped>
.page { padding: 24rpx; }
.row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16rpx; }
.section-title { font-size: 30rpx; font-weight: 600; }
.link { color: #4fd6b8; font-size: 26rpx; }
.empty { padding: 30rpx 0; text-align: center; }
.artifact-row { display: flex; align-items: center; gap: 16rpx; padding: 18rpx 0; border-top: 1px solid #222630; }
.grow { flex: 1; }
.artifact-title { font-size: 28rpx; }
.block { display: block; margin-top: 6rpx; }
.copy-btn { font-size: 24rpx; padding: 8rpx 20rpx; margin: 0; }
</style>
