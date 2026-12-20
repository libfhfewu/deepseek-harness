<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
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

    <view class="row-between section-bar">
      <text class="muted">共 {{ filtered.length }} 项</text>
      <text class="text-link" @click="load(true)">刷新</text>
    </view>
    <view class="group-card">
      <view v-if="filtered.length === 0" class="empty-row">
        <text class="muted">暂无该分类产出</text>
      </view>
      <view
        v-for="(item, idx) in filtered"
        :key="idx"
        :class="['list-row', idx > 0 ? 'row-line' : '']"
      >
        <view class="row-main">
          <text class="row-name ellipsis">{{ item.title }}</text>
          <text class="row-desc">{{ item.kind }} · {{ item.taskTitle }}</text>
        </view>
        <text class="text-link" @click="copyUrl(item.url)">复制</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { fetchTasks, getBoundDevice, type MobileArtifact } from '../../api/relay'
import { getTheme, type MobileTheme } from '../../utils/theme'

interface ArtifactEntry extends MobileArtifact {
  taskTitle: string
}

const filters = [
  { value: 'all', label: '全部' },
  { value: 'document', label: '文档' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'image', label: '图片' },
]

const theme = ref<MobileTheme>('light')
const activeFilter = ref('all')
const items = ref<ArtifactEntry[]>([])

const filtered = computed(() =>
  items.value.filter((item) => activeFilter.value === 'all' || item.kind === activeFilter.value),
)

async function load(manual = false) {
  const device = getBoundDevice()
  if (!device) {
    items.value = []
    if (manual) uni.showToast({ title: '请先绑定电脑', icon: 'none' })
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
    if (manual) uni.showToast({ title: '已刷新', icon: 'none' })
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

onShow(() => {
  theme.value = getTheme()
  void load()
})
</script>

<style scoped>
.page { padding: 24rpx 32rpx 48rpx; }
.filter-bar { white-space: nowrap; margin-bottom: 18rpx; }
.section-bar { margin: 0 6rpx 14rpx; }
.filter-inner { display: inline-flex; gap: 12rpx; }
.pill { padding: 12rpx 26rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 24rpx; }
.pill-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; }
.list-row { display: flex; align-items: center; gap: 16rpx; padding: 24rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.row-main { flex: 1; min-width: 0; }
.row-name { display: block; font-size: 28rpx; font-weight: 500; color: var(--text); }
.row-desc { display: block; font-size: 23rpx; color: var(--muted); margin-top: 4rpx; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; flex-shrink: 0; }
.empty-row { text-align: center; padding: 48rpx 0; }
</style>
