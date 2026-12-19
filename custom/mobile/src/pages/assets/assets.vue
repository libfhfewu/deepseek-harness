<template>
  <view class="page">
    <scroll-view scroll-x class="filter-bar">
      <view class="filter-inner">
        <text
          v-for="tab in filters"
          :key="tab.value"
          :class="['pill', activeFilter === tab.value ? 'pill-on' : '']"
          @click="activeFilter = tab.value"
        >
          {{ tab.label }}
        </text>
      </view>
    </scroll-view>

    <view v-if="filtered.length === 0" class="card empty">
      <text class="muted">暂无该分类产物。完成视频导出、配音或图片生成后会自动汇总。</text>
    </view>

    <view v-for="(item, idx) in filtered" :key="idx" class="card art-card">
      <view class="icon-box">{{ item.kind === 'video' ? '🎬' : item.kind === 'audio' ? '🎙' : item.kind === 'image' ? '🖼' : '📄' }}</view>
      <view class="grow">
        <text class="art-title">{{ item.title }}</text>
        <text class="muted block">{{ item.kind }} · {{ item.taskTitle }}</text>
      </view>
      <button class="btn-ghost copy-btn" @click="copyUrl(item.url)">复制链接</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { fetchTasks, getBoundDevice, type MobileArtifact } from '../../api/relay'

interface ArtifactEntry extends MobileArtifact {
  taskTitle: string
}

const filters = [
  { value: 'all', label: '全部' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '配音' },
  { value: 'image', label: '图片' },
  { value: 'document', label: '字幕/文档' },
]

const activeFilter = ref('all')
const items = ref<ArtifactEntry[]>([])

const filtered = computed(() =>
  items.value.filter((item) => activeFilter.value === 'all' || item.kind === activeFilter.value),
)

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
.filter-bar { white-space: nowrap; margin-bottom: 20rpx; }
.filter-inner { display: inline-flex; gap: 12rpx; }
.pill { padding: 10rpx 26rpx; border-radius: 999rpx; background: #15171d; border: 1rpx solid rgba(255,255,255,0.08); color: #8b94a8; font-size: 24rpx; }
.pill-on { background: #4fd6b8; color: #06211b; border-color: #4fd6b8; font-weight: 600; }
.art-card { display: flex; align-items: center; gap: 20rpx; }
.icon-box { width: 80rpx; height: 80rpx; border-radius: 20rpx; background: rgba(79,214,184,0.14); display: flex; align-items: center; justify-content: center; font-size: 36rpx; flex-shrink: 0; }
.grow { flex: 1; min-width: 0; }
.art-title { font-size: 28rpx; font-weight: 600; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.block { display: block; margin-top: 6rpx; }
.copy-btn { font-size: 24rpx; padding: 8rpx 20rpx; margin: 0; }
.empty { text-align: center; padding: 48rpx 28rpx; }
</style>
