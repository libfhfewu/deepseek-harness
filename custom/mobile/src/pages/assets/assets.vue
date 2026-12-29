<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <view class="search-wrap">
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜索产出标题或来源任务…"
        confirm-type="search"
      />
      <text v-if="keyword" class="clear-x" @click="keyword = ''">×</text>
    </view>

    <scroll-view scroll-x class="filter-bar">
      <view class="filter-inner">
        <text
          v-for="tab in filters"
          :key="tab.value"
          :class="['pill', activeFilter === tab.value ? 'pill-on' : '']"
          @click="activeFilter = tab.value"
        >
          {{ tab.label }}（{{ countByKind(tab.value) }}）
        </text>
      </view>
    </scroll-view>

    <view class="row-between section-bar">
      <text class="muted">共 {{ filtered.length }} 项产出</text>
      <text class="text-link" @click="load(true)">刷新</text>
    </view>

    <view class="group-card">
      <view v-if="filtered.length === 0" class="empty-row">
        <text class="muted">{{ keyword ? '没有匹配的产出文件' : '暂无该分类产出' }}</text>
      </view>
      <view
        v-for="(item, idx) in filtered"
        :key="`${item.taskId}-${idx}`"
        :class="['list-row', idx > 0 ? 'row-line' : '']"
        @click="openTask(item.taskId)"
      >
        <view class="kind-badge">{{ artifactKindLabel(item.kind) }}</view>
        <view class="row-main">
          <text class="row-name ellipsis">{{ item.title }}</text>
          <text class="row-desc ellipsis">
            {{ item.taskTitle }}
            <text v-if="item.createdAt"> · {{ formatRelativeTime(item.createdAt) }}</text>
          </text>
        </view>
        <view class="row-ops" @click.stop>
          <text v-if="item.kind === 'image' && item.url" class="text-link" @click="previewImage(item.url)">预览</text>
          <text class="text-link" @click="copyTextWithToast(item.url, '已复制链接')">复制</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { fetchTasks, isWorkspaceConnected, type MobileArtifact } from '../../api/relay'
import { ensureLoggedIn } from '../../utils/auth-guard'
import { artifactKindLabel, copyTextWithToast, formatRelativeTime } from '../../utils/format'
import { getTheme, type MobileTheme } from '../../utils/theme'

interface ArtifactEntry extends MobileArtifact {
  taskId: string
  taskTitle: string
  createdAt?: number
}

const filters = [
  { value: 'all', label: '全部' },
  { value: 'document', label: '文档' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'image', label: '图片' },
]

const theme = ref<MobileTheme>('light')
const keyword = ref('')
const activeFilter = ref('all')
const items = ref<ArtifactEntry[]>([])

function countByKind(kind: string): number {
  if (kind === 'all') return items.value.length
  return items.value.filter((item) => item.kind === kind).length
}

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return items.value.filter((item) => {
    const matchKind = activeFilter.value === 'all' || item.kind === activeFilter.value
    const matchKw = !kw || (item.title + item.taskTitle).toLowerCase().includes(kw)
    return matchKind && matchKw
  })
})

function openTask(taskId: string) {
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
}

function previewImage(url: string) {
  uni.previewImage({ urls: [url], current: url })
}

async function load(manual = false) {
  if (!isWorkspaceConnected()) {
    items.value = []
    if (manual) uni.showToast({ title: '请先登录统一账号', icon: 'none' })
    return
  }
  try {
    const res = await fetchTasks()
    const collected: ArtifactEntry[] = []
    for (const task of res.items || []) {
      for (const art of task.artifacts || []) {
        collected.push({
          ...art,
          taskId: task.taskId,
          taskTitle: task.title || task.prompt,
          createdAt: task.updatedAt || task.createdAt,
        })
      }
    }
    items.value = collected
    if (manual) uni.showToast({ title: '已刷新', icon: 'none' })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

onShow(() => {
  theme.value = getTheme()
  if (!ensureLoggedIn()) return
  void load()
})
</script>

<style scoped>
.page { padding: 24rpx 32rpx 48rpx; }
.search-wrap { display: flex; align-items: center; gap: 10rpx; margin-bottom: 18rpx; }
.search-input { flex: 1; height: 76rpx; line-height: 76rpx; background: var(--surface); border-radius: 22rpx; padding: 0 26rpx; font-size: 26rpx; color: var(--text); box-shadow: var(--shadow); box-sizing: border-box; }
.clear-x { color: var(--muted); font-size: 36rpx; padding: 0 8rpx; line-height: 1; }
.filter-bar { white-space: nowrap; margin-bottom: 18rpx; }
.section-bar { margin: 0 6rpx 14rpx; }
.filter-inner { display: inline-flex; gap: 12rpx; }
.pill { padding: 10rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 23rpx; }
.pill-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; }
.list-row { display: flex; align-items: center; gap: 16rpx; padding: 24rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.kind-badge { background: var(--accent-soft); color: var(--accent); font-size: 21rpx; font-weight: 600; padding: 8rpx 14rpx; border-radius: 14rpx; flex-shrink: 0; }
.row-main { flex: 1; min-width: 0; }
.row-name { display: block; font-size: 27rpx; font-weight: 500; color: var(--text); }
.row-desc { display: block; font-size: 22rpx; color: var(--muted); margin-top: 4rpx; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-ops { display: flex; align-items: center; gap: 18rpx; flex-shrink: 0; }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; flex-shrink: 0; }
.empty-row { text-align: center; padding: 48rpx 0; }
</style>
