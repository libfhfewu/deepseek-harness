<template>
  <view :class="['shell page', themeCls]">
    <view class="search-wrap">
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜索产出标题或来源任务…"
        confirm-type="search"
      />
      <text v-if="keyword" class="clear-x" @click="keyword = ''">×</text>
    </view>

    <scroll-view scroll-x class="filter-bar" :show-scrollbar="false">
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
        <image
          v-if="item.kind === 'image' && item.url"
          :src="resolveFileUrl(item.url)"
          mode="aspectFill"
          class="thumb"
          @click.stop="previewImage(item.url)"
        />
        <view v-else :class="['kind-badge', `k-${item.kind}`]">
          {{ artifactKindLabel(item.kind) }}
        </view>

        <view class="row-main">
          <text class="row-name ellipsis">{{ item.title }}</text>
          <text class="row-desc ellipsis">
            {{ item.taskTitle }}
            <text v-if="item.createdAt"> · {{ formatRelativeTime(item.createdAt) }}</text>
          </text>
        </view>

        <view class="row-ops" @click.stop>
          <text
            v-if="item.kind === 'audio' && item.url"
            class="text-link"
            @click="toggleAudio(item.url)"
          >
            {{ playingUrl === resolveFileUrl(item.url) ? '停止' : '试听' }}
          </text>
          <text
            v-if="item.kind === 'image' && item.url"
            class="text-link"
            @click="previewImage(item.url)"
          >预览</text>
          <text
            v-if="item.kind === 'image' && item.url"
            class="text-link"
            @click="saveImage(item.url)"
          >保存</text>
          <text
            v-if="item.kind === 'video' && item.url"
            class="text-link"
            @click="openVideoPlayer(item.title, item.url)"
          >播放</text>
          <text
            v-if="item.kind === 'video' && item.url"
            class="text-link"
            @click="saveVideo(item.url)"
          >保存</text>
          <text class="text-link" @click="copyTextWithToast(resolveFileUrl(item.url), '已复制签名链接')">复制</text>
        </view>
      </view>
    </view>

    <!-- 视频直放弹层 -->
    <view v-if="videoModalUrl" class="modal-mask" @click="videoModalUrl = ''">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
        <view class="row-between mb12">
          <text class="modal-title ellipsis">{{ videoModalTitle }}</text>
          <text class="muted" @click="videoModalUrl = ''">关闭</text>
        </view>
        <video :src="videoModalUrl" controls autoplay object-fit="contain" class="modal-video" />
        <view class="modal-video-ops">
          <button class="btn-soft flex1" @click="copyTextWithToast(videoModalUrl, '已复制视频链接')">复制链接</button>
          <button class="btn-accent flex1" @click="saveVideo(videoModalUrl)">保存相册</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { fetchTasks, isWorkspaceConnected, resolveFileUrl, type MobileArtifact } from '../../api/relay'
import { ensureLoggedIn } from '../../utils/auth-guard'
import { artifactKindLabel, copyTextWithToast, formatRelativeTime } from '../../utils/format'
import { previewMediaImage, saveMediaImageToAlbum, saveMediaVideoToAlbum } from '../../utils/media'
import { getTheme, themeClass, type MobileTheme } from '../../utils/theme'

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
const themeCls = computed(() => themeClass(theme.value))
const keyword = ref('')
const activeFilter = ref('all')
const items = ref<ArtifactEntry[]>([])
const playingUrl = ref('')
const videoModalUrl = ref('')
const videoModalTitle = ref('')
let audioCtx: ReturnType<typeof uni.createInnerAudioContext> | null = null

function stopAudio() {
  if (audioCtx) {
    try {
      audioCtx.stop()
      audioCtx.destroy()
    } catch {
      // 忽略已销毁
    }
    audioCtx = null
  }
  playingUrl.value = ''
}

function toggleAudio(rawUrl: string) {
  const url = resolveFileUrl(rawUrl)
  if (!url) return
  if (playingUrl.value === url) {
    stopAudio()
    return
  }
  stopAudio()
  const ctx = uni.createInnerAudioContext()
  ctx.src = url
  ctx.onEnded(() => stopAudio())
  ctx.onError(() => {
    stopAudio()
    uni.showToast({ title: '音频无法直接播放，可复制链接查看', icon: 'none' })
  })
  audioCtx = ctx
  playingUrl.value = url
  ctx.play()
}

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

function previewImage(rawUrl: string) {
  previewMediaImage(rawUrl)
}

function saveImage(rawUrl: string) {
  saveMediaImageToAlbum(rawUrl)
}

function saveVideo(rawUrl: string) {
  saveMediaVideoToAlbum(rawUrl)
}

function openVideoPlayer(title: string, rawUrl: string) {
  videoModalTitle.value = title || 'AI 视频'
  videoModalUrl.value = resolveFileUrl(rawUrl)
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

onHide(stopAudio)
onUnload(stopAudio)
</script>

<style scoped>
.page { padding: 24rpx 30rpx 52rpx; }
.search-wrap { display: flex; align-items: center; gap: 10rpx; margin-bottom: 18rpx; }
.search-input { flex: 1; height: 78rpx; line-height: 78rpx; background: var(--surface); border-radius: 22rpx; padding: 0 26rpx; font-size: 26rpx; color: var(--text); box-shadow: var(--shadow-xs); border: 1rpx solid var(--line); box-sizing: border-box; }
.clear-x { color: var(--muted); font-size: 36rpx; padding: 0 8rpx; line-height: 1; }
.filter-bar { white-space: nowrap; margin-bottom: 18rpx; }
.section-bar { margin: 0 6rpx 14rpx; }
.filter-inner { display: inline-flex; gap: 12rpx; }
.pill { padding: 10rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 23rpx; }
.pill-on { background: var(--accent); color: var(--accent-ink); font-weight: 600; }
.list-row { display: flex; align-items: center; gap: 16rpx; padding: 22rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.thumb { width: 84rpx; height: 84rpx; border-radius: 16rpx; background: var(--surface-muted); flex-shrink: 0; }
.kind-badge { width: 84rpx; height: 84rpx; border-radius: 16rpx; background: var(--accent-soft); color: var(--accent); font-size: 22rpx; font-weight: 600; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.k-audio { background: var(--warn-soft); color: var(--warn); }
.k-video { background: var(--ok-soft); color: var(--ok); }
.row-main { flex: 1; min-width: 0; }
.row-name { display: block; font-size: 27rpx; font-weight: 600; color: var(--text); }
.row-desc { display: block; font-size: 22rpx; color: var(--muted); margin-top: 6rpx; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-ops { display: flex; align-items: center; gap: 16rpx; flex-shrink: 0; }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; flex-shrink: 0; }
.empty-row { text-align: center; padding: 48rpx 0; }
.mb12 { margin-bottom: 16rpx; }
.modal-video { width: 100%; height: 420rpx; border-radius: 22rpx; background: #121211; display: block; }
.modal-video-ops { display: flex; gap: 14rpx; margin-top: 20rpx; }
.flex1 { flex: 1; margin: 0; }
</style>
