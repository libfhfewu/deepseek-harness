<template>
  <view :class="['shell page', themeCls]">
    <view v-if="task" class="paper-card">
      <view class="row-between mb8">
        <text :class="['state-pill', statusTone(task.status)]">{{ statusLabel(task.status) }}</text>
        <text class="text-link" @click="onToggleBookmark">{{ bookmarked ? '已收藏' : '收藏任务' }}</text>
      </view>
      <text class="title">{{ task.title || task.prompt }}</text>
      <text class="muted block">
        {{ kindLabel(task.kind) }}
        <text v-if="task.updatedAt || task.createdAt"> · {{ formatRelativeTime(task.updatedAt || task.createdAt) }}</text>
      </text>
      <text class="prompt-text" selectable>{{ task.prompt }}</text>

      <view v-if="task.resultText" class="result-box">
        <text class="box-label">执行结果</text>
        <MdView :content="task.resultText" :streaming="isActiveStatus(task.status)" />
      </view>
      <view v-if="task.error" class="error-box">
        <text class="box-label">失败原因</text>
        <text class="box-body">{{ task.error }}</text>
      </view>

      <view class="btn-row">
        <button
          v-if="isActiveStatus(task.status)"
          class="btn-danger-soft flex1"
          @click="stopCurrent"
        >停止生成</button>
        <button class="btn-soft flex1" @click="copyFullRecord">复制全文</button>
        <button class="btn-soft flex1" @click="followUp">继续追问</button>
        <button
          v-if="task.status === 'failed' || task.status === 'canceled' || task.status === 'succeeded'"
          class="btn-accent flex1"
          @click="retryCurrent"
        >
          再次执行
        </button>
      </view>
    </view>

    <view v-else class="paper-card empty-row">
      <text class="muted">正在加载任务详情…</text>
    </view>

    <template v-if="task && task.artifacts && task.artifacts.length">
      <text class="group-title">任务产物（{{ task.artifacts.length }}）</text>
      <view class="group-card">
        <view v-for="(art, idx) in task.artifacts" :key="idx" :class="['art-card-wrap', idx > 0 ? 'row-line' : '']">
          <view class="event-row art-item-row">
            <image
              v-if="art.kind === 'image' && art.url"
              :src="resolveFileUrl(art.url)"
              mode="aspectFill"
              class="art-thumb"
              @click="previewImage(art.url)"
            />
            <view class="flex1">
              <text class="art-name">{{ art.title }}</text>
              <text class="muted block">{{ artifactKindLabel(art.kind) }}</text>
            </view>
            <view class="art-actions">
              <text v-if="art.kind === 'audio' && art.url" class="text-link" @click="toggleAudio(art.url)">
                {{ playingUrl === resolveFileUrl(art.url) ? '停止' : '试听' }}
              </text>
              <text v-if="art.kind === 'image' && art.url" class="text-link" @click="previewImage(art.url)">预览</text>
              <text v-if="art.kind === 'image' && art.url" class="text-link" @click="saveImage(art.url)">保存</text>
              <text v-if="art.kind === 'video' && art.url" class="text-link" @click="saveVideo(art.url)">保存</text>
              <text class="text-link" @click="copyTextWithToast(resolveFileUrl(art.url), '已复制签名链接')">复制</text>
            </view>
          </view>
          <video
            v-if="art.kind === 'video' && art.url"
            :src="resolveFileUrl(art.url)"
            controls
            object-fit="contain"
            class="task-video"
          />
        </view>
      </view>
    </template>

    <view v-if="task && task.pendingApproval" class="paper-card approval-card">
      <text class="approval-tag">需要你确认</text>
      <text class="approval-title">{{ task.pendingApproval.title }}</text>
      <text class="muted block">{{ task.pendingApproval.detail }}</text>
      <view class="btn-row">
        <button class="btn-danger-soft flex1" @click="handleApproval(false)">拒绝</button>
        <button class="btn-accent flex1" @click="handleApproval(true)">允许执行</button>
      </view>
    </view>

    <view class="row-between section-bar">
      <text class="group-title no-margin">执行时间轴（{{ events.length }}）</text>
      <text class="text-link" @click="load(true)">刷新</text>
    </view>
    <view class="group-card">
      <view v-if="events.length === 0" class="empty-row">
        <text class="muted">暂无执行日志</text>
      </view>
      <view v-for="(evt, idx) in events" :key="evt.seq" :class="['event-row', idx > 0 ? 'row-line' : '']">
        <view :class="['evt-dot', eventTone(evt.type)]" />
        <view class="evt-content">
          <text class="event-msg">{{ evt.message }}</text>
          <text class="event-time">#{{ String(evt.seq).padStart(2, '0') }} · {{ formatClockTime(evt.createdAt) }}</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onHide, onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import {
  cancelTask,
  createTask,
  fetchTaskDetail,
  resolveApproval,
  resolveFileUrl,
  type MobileTask,
  type MobileTaskEvent,
} from '../../api/relay'
import MdView from '../../components/MdView.vue'
import {
  artifactKindLabel,
  copyTextWithToast,
  eventTone,
  formatClockTime,
  formatRelativeTime,
  isActiveStatus,
  kindLabel,
  statusLabel,
  statusTone,
} from '../../utils/format'
import { stripMarkdown } from '../../utils/markdown'
import { previewMediaImage, saveMediaImageToAlbum, saveMediaVideoToAlbum } from '../../utils/media'
import { getBookmarkedTaskIds, toggleBookmarkTask } from '../../utils/storage'
import { getTheme, themeClass, type MobileTheme } from '../../utils/theme'

const theme = ref<MobileTheme>('light')
const themeCls = computed(() => themeClass(theme.value))
const taskId = ref('')
const task = ref<MobileTask | null>(null)
const events = ref<MobileTaskEvent[]>([])
const bookmarks = ref<string[]>([])
const playingUrl = ref('')
let timer: ReturnType<typeof setInterval> | null = null
let audioCtx: ReturnType<typeof uni.createInnerAudioContext> | null = null

const bookmarked = computed(() => Boolean(taskId.value && bookmarks.value.includes(taskId.value)))

function stopTimer() {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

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
    uni.showToast({ title: '音频加载失败', icon: 'none' })
  })
  audioCtx = ctx
  playingUrl.value = url
  ctx.play()
}

async function load(manual = false) {
  if (!taskId.value) return
  try {
    const res = await fetchTaskDetail(taskId.value)
    task.value = res.task
    events.value = res.events || []
    if (!isActiveStatus(res.task.status)) stopTimer()
    if (manual) uni.showToast({ title: '已刷新', icon: 'none' })
  } catch (err) {
    if (manual) uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function onToggleBookmark() {
  if (!taskId.value) return
  bookmarks.value = toggleBookmarkTask(taskId.value)
  uni.showToast({ title: bookmarked.value ? '已收藏' : '已取消收藏', icon: 'none' })
}

function copyFullRecord() {
  if (!task.value) return
  const parts = [
    `【任务】${task.value.title || task.value.prompt}`,
    `【类型】${kindLabel(task.value.kind)} · ${statusLabel(task.value.status)}`,
    `【指令】${task.value.prompt}`,
  ]
  if (task.value.resultText) parts.push(`【结果】\n${stripMarkdown(task.value.resultText)}`)
  if (task.value.error) parts.push(`【错误】\n${task.value.error}`)
  if (events.value.length > 0) {
    parts.push(`【执行记录】\n${events.value.map((e) => `#${e.seq} ${e.message}`).join('\n')}`)
  }
  copyTextWithToast(parts.join('\n\n'), '已复制完整记录')
}

function followUp() {
  if (!task.value) return
  const snippet = stripMarkdown(task.value.resultText || task.value.prompt).slice(0, 120)
  uni.setStorageSync('wuli_chat_preset', {
    kind: 'agent',
    prompt: `基于任务「${snippet}」，请继续帮我：`,
  })
  uni.switchTab({ url: '/pages/index/index' })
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

async function stopCurrent() {
  if (!task.value) return
  try {
    await cancelTask(task.value.taskId)
    uni.showToast({ title: '已发送停止指令', icon: 'none' })
    await load()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function retryCurrent() {
  if (!task.value) return
  try {
    const res = await createTask({
      deviceId: task.value.deviceId,
      conversationId: task.value.conversationId,
      kind: task.value.kind,
      prompt: task.value.prompt,
    })
    uni.showToast({ title: '已重新下发', icon: 'success' })
    taskId.value = res.task.taskId
    await load()
    stopTimer()
    timer = setInterval(() => void load(), 1500)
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
  bookmarks.value = getBookmarkedTaskIds()
})

onLoad((query) => {
  taskId.value = String(query?.taskId || '')
  void load()
  timer = setInterval(() => void load(), 1500)
})

onHide(stopAudio)
onUnload(() => {
  stopTimer()
  stopAudio()
})
</script>

<style scoped>
.page { padding: 24rpx 30rpx 52rpx; }
.mb8 { margin-bottom: 12rpx; }
.state-pill { font-size: 21rpx; padding: 6rpx 16rpx; border-radius: 999rpx; font-weight: 500; }
.state-pill.ok { background: var(--ok-soft); color: var(--ok); }
.state-pill.bad { background: var(--danger-soft); color: var(--danger); }
.state-pill.warn { background: var(--warn-soft); color: var(--warn); }
.state-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.title { font-size: 33rpx; font-weight: 700; display: block; color: var(--text); line-height: 1.35; }
.block { display: block; margin-top: 8rpx; }
.prompt-text { display: block; margin-top: 18rpx; color: var(--text-2); line-height: 1.6; font-size: 27rpx; }
.result-box { margin-top: 20rpx; padding: 20rpx 22rpx; border-radius: 20rpx; background: var(--surface-muted); }
.error-box { margin-top: 20rpx; padding: 20rpx 22rpx; border-radius: 20rpx; background: var(--danger-soft); color: var(--danger); }
.box-label { display: block; font-size: 21rpx; font-weight: 600; margin-bottom: 10rpx; color: var(--muted); }
.box-body { display: block; font-size: 26rpx; line-height: 1.6; }
.approval-card { background: var(--warn-soft); box-shadow: none; }
.approval-tag { font-size: 22rpx; font-weight: 600; color: var(--warn); }
.approval-title { font-size: 30rpx; font-weight: 600; color: var(--text); display: block; margin-top: 10rpx; }
.btn-row { display: flex; flex-wrap: wrap; gap: 12rpx; margin-top: 22rpx; }
.flex1 { flex: 1; min-width: 140rpx; margin: 0; font-size: 24rpx; }
.section-bar { margin: 8rpx 8rpx 14rpx; }
.group-title { display: block; font-size: 24rpx; font-weight: 600; color: var(--muted); margin: 8rpx 8rpx 14rpx; }
.no-margin { margin: 0; }
.event-row { display: flex; align-items: flex-start; gap: 18rpx; padding: 22rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.evt-dot { width: 14rpx; height: 14rpx; border-radius: 50%; margin-top: 12rpx; flex-shrink: 0; background: var(--muted); }
.evt-dot.ok { background: var(--ok); }
.evt-dot.bad { background: var(--danger); }
.evt-dot.warn { background: var(--warn); }
.evt-dot.accent { background: var(--accent); }
.evt-content { flex: 1; min-width: 0; }
.event-msg { display: block; font-size: 26rpx; color: var(--text); line-height: 1.5; }
.event-time { display: block; font-size: 21rpx; color: var(--muted); margin-top: 4rpx; font-variant-numeric: tabular-nums; }
.empty-row { text-align: center; padding: 36rpx 0; }
.art-card-wrap { padding-bottom: 8rpx; }
.task-video { width: 100%; height: 360rpx; border-radius: 20rpx; background: #121211; margin-bottom: 16rpx; display: block; }
.art-item-row { align-items: center; }
.art-thumb { width: 88rpx; height: 88rpx; border-radius: 16rpx; background: var(--surface-muted); flex-shrink: 0; }
.art-name { font-size: 27rpx; font-weight: 500; color: var(--text); }
.art-actions { display: flex; align-items: center; gap: 18rpx; flex-shrink: 0; }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; flex-shrink: 0; }
</style>
