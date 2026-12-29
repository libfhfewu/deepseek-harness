<template>
  <view :class="['shell home-page', theme === 'dark' ? 'theme-dark' : '']">
    <!-- 顶部柔和晨光纸感背景图 -->
    <image class="hero-bg" src="/static/home-bg.jpg" mode="aspectFill" />
    <view class="hero-mask" />

    <view class="content" :style="{ paddingTop: topPadPx + 'px' }">
      <!-- 顶栏日期 -->
      <text class="date-label">{{ todayLabel }}</text>

      <!-- 大标题行：右侧放状态与主题切换，避开微信右上角胶囊 -->
      <view class="title-row">
        <text class="large-title">工作台</text>
        <view class="top-right">
          <view class="dot-status" @click="goBind">
            <view :class="['status-dot', device && device.online ? 'on' : 'off']" />
            <text class="status-text">{{ device ? (device.online ? '在线' : '离线') : '未登录' }}</text>
          </view>
          <text class="mode-toggle" @click="onToggleTheme">{{ theme === 'dark' ? '浅色' : '深色' }}</text>
        </view>
      </view>
      <text class="subtitle">
        {{ device ? `${device.name}已自动连通，随时可以协同办公与创作` : '登录同一账号即可自动连接网页版与桌面端，无需配对码' }}
      </text>

      <!-- 新用户引导卡（仅未连接时展示） -->
      <view v-if="!device" class="paper-card onboarding-card">
        <view class="row-between mb14">
          <text class="onboarding-title">登录同一账号，即刻互通</text>
          <text class="text-link" @click="goGuide">查看指引</text>
        </view>
        <view class="steps-row">
          <view class="step-item" @click="goBind">
            <text class="step-num">1</text>
            <text class="step-label">填写服务地址</text>
          </view>
          <text class="step-sep">›</text>
          <view class="step-item" @click="goBind">
            <text class="step-num">2</text>
            <text class="step-label">登录统一账号</text>
          </view>
          <text class="step-sep">›</text>
          <view class="step-item" @click="goTemplates">
            <text class="step-num">3</text>
            <text class="step-label">自动连通开聊</text>
          </view>
        </view>
        <button class="btn-accent onboarding-btn" @click="goBind">登录并自动连接</button>
      </view>

      <!-- 极简指令入口 -->
      <view class="search-trigger" hover-class="pressed" @click="goChat">
        <text class="trigger-text">记一件事、查资料，或让电脑执行任务…</text>
        <view class="trigger-go">→</view>
      </view>

      <!-- 4 项紧凑摘要栏 -->
      <view class="summary-strip">
        <view class="summary-item" @click="goChatFilter('active')">
          <text class="summary-num">{{ runningCount }}</text>
          <text class="summary-label">进行中</text>
        </view>
        <view class="summary-sep" />
        <view class="summary-item" @click="pendingApprovals.length ? openTask(pendingApprovals[0].taskId) : goChatFilter('waiting_approval')">
          <text :class="['summary-num', pendingApprovals.length ? 'warn-num' : '']">{{ pendingApprovals.length }}</text>
          <text class="summary-label">待确认</text>
        </view>
        <view class="summary-sep" />
        <view class="summary-item" @click="goTemplates">
          <text class="summary-num">{{ templateCount }}</text>
          <text class="summary-label">场景模板</text>
        </view>
        <view class="summary-sep" />
        <view class="summary-item" @click="goChatFilter('bookmarked')">
          <text class="summary-num">{{ bookmarkCount }}</text>
          <text class="summary-label">已收藏</text>
        </view>
      </view>

      <!-- 待确认审批 -->
      <view v-if="pendingApprovals.length > 0" class="paper-card approval-card">
        <view class="row-between">
          <text class="approval-tag">需要你确认 · {{ pendingApprovals.length }}</text>
          <text class="text-link" @click="openTask(pendingApprovals[0].taskId)">查看详情</text>
        </view>
        <text class="approval-title">{{ pendingApprovals[0].pendingApproval?.title }}</text>
        <text class="muted block">{{ pendingApprovals[0].pendingApproval?.detail }}</text>
        <view class="btn-row">
          <button class="btn-danger-soft flex1" @click="decide(pendingApprovals[0].pendingApproval!.approvalId, false)">拒绝</button>
          <button class="btn-accent flex1" @click="decide(pendingApprovals[0].pendingApproval!.approvalId, true)">允许执行</button>
        </view>
      </view>

      <!-- 常用能力：2 列 3 行 -->
      <view class="row-between group-header">
        <text class="group-title no-margin">常用功能</text>
        <text class="text-link" @click="load(true)">{{ refreshing ? '刷新中…' : '刷新状态' }}</text>
      </view>
      <view class="mod-grid">
        <view
          v-for="mod in modules"
          :key="mod.name"
          class="mod-card"
          hover-class="pressed"
          @click="handleModule(mod)"
        >
          <view class="mod-top">
            <view class="icon-badge" :style="{ background: mod.bg }">
              <text class="icon-glyph" :style="{ color: mod.tint }">{{ mod.badge }}</text>
            </view>
            <text class="mod-arrow">›</text>
          </view>
          <text class="mod-name">{{ mod.name }}</text>
          <text class="mod-desc">{{ mod.desc }}</text>
        </view>
      </view>

      <!-- 精选场景横滑推荐 -->
      <view class="row-between group-header">
        <text class="group-title no-margin">推荐场景</text>
        <text class="text-link" @click="goTemplates">全部模板 ›</text>
      </view>
      <scroll-view scroll-x class="tpl-scroll">
        <view class="tpl-track">
          <view
            v-for="tpl in featuredTemplates"
            :key="tpl.id"
            class="tpl-card"
            hover-class="pressed"
            @click="useTemplate(tpl)"
          >
            <view class="row-between mb8">
              <text class="tpl-cat">{{ templateCategoryLabel(tpl.category) }}</text>
              <text class="tpl-mode">{{ kindLabel(tpl.kind) }}</text>
            </view>
            <text class="tpl-title">{{ tpl.title }}</text>
            <text class="tpl-desc">{{ tpl.desc }}</text>
          </view>
        </view>
      </scroll-view>

      <!-- 最近记录 -->
      <view class="row-between group-header mt24">
        <text class="group-title no-margin">最近动态</text>
        <view class="header-links">
          <text class="text-link" @click="goAssets">产出归档</text>
          <text class="link-sep">·</text>
          <text class="text-link" @click="goGuide">使用指南</text>
        </view>
      </view>
      <view class="group-card">
        <view v-if="recentTasks.length === 0" class="empty-row">
          <text class="muted">还没有协同记录，从上方模板或常用功能开始吧</text>
        </view>
        <view
          v-for="(item, idx) in recentTasks"
          :key="item.taskId"
          :class="['list-row', idx > 0 ? 'row-line' : '']"
          hover-class="row-pressed"
          @click="openTask(item.taskId)"
        >
          <view class="row-main">
            <text class="row-name ellipsis">{{ item.title || item.prompt }}</text>
            <text class="row-desc">{{ kindLabel(item.kind) }} · {{ formatRelativeTime(item.updatedAt || item.createdAt) }}</text>
          </view>
          <text :class="['state-pill', statusTone(item.status)]">{{ statusLabel(item.status) }}</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import {
  fetchDevices,
  fetchTasks,
  getBoundDevice,
  isWorkspaceConnected,
  resolveApproval,
  setBoundDevice,
  type MobileDevice,
  type MobileTask,
  type RelayTaskKind,
} from '../../api/relay'
import {
  formatRelativeTime,
  isActiveStatus,
  kindLabel,
  statusLabel,
  statusTone,
} from '../../utils/format'
import {
  getAllTemplates,
  getBookmarkedTaskIds,
  templateCategoryLabel,
  type PromptTemplate,
} from '../../utils/storage'
import { ensureLoggedIn } from '../../utils/auth-guard'
import { getTheme, toggleTheme, type MobileTheme } from '../../utils/theme'

interface ModuleItem {
  name: string
  desc: string
  badge: string
  tint: string
  bg: string
  action: 'docs' | 'memory' | 'templates' | 'assets' | 'guide' | 'chat'
  kind?: RelayTaskKind
  preset?: string
}

const modules: ModuleItem[] = [
  { name: '场景与指令', desc: '12+ 即用模板与自定义', badge: '模', tint: '#1F4E46', bg: 'rgba(31, 78, 70, 0.10)', action: 'templates' },
  { name: '知识检索', desc: '查找文档、笔记与片段', badge: '知', tint: '#2B5B84', bg: 'rgba(43, 91, 132, 0.10)', action: 'docs' },
  { name: '长期记忆', desc: '管理你的习惯与偏好', badge: '记', tint: '#5B4F7A', bg: 'rgba(91, 79, 122, 0.10)', action: 'memory' },
  { name: '产出归档', desc: '文档、图片与视频汇总', badge: '档', tint: '#8C6239', bg: 'rgba(140, 98, 57, 0.10)', action: 'assets' },
  { name: '媒体创作', desc: '快速生成分镜与配音', badge: '创', tint: '#8E4A4A', bg: 'rgba(142, 74, 74, 0.10)', action: 'chat', kind: 'canvas_create', preset: '请帮我生成一个 4 镜头的短视频产品介绍分镜脚本，包含画面描述、时长和口播文案。' },
  { name: '使用指南', desc: '连接指引与常见问题', badge: '问', tint: '#4F6359', bg: 'rgba(79, 99, 89, 0.10)', action: 'guide' },
]

const theme = ref<MobileTheme>('light')
const device = ref<MobileDevice | null>(null)
const tasks = ref<MobileTask[]>([])
const templateCount = ref(0)
const bookmarkCount = ref(0)
const featuredTemplates = ref<PromptTemplate[]>([])
const refreshing = ref(false)
const topPadPx = ref(56)

function measureSafeTop() {
  try {
    const getMenu = (uni as unknown as { getMenuButtonBoundingClientRect?: () => { bottom?: number } }).getMenuButtonBoundingClientRect
    const rect = typeof getMenu === 'function' ? getMenu() : undefined
    if (rect && typeof rect.bottom === 'number' && rect.bottom > 0) {
      topPadPx.value = Math.round(rect.bottom + 14)
      return
    }
    const sys = uni.getSystemInfoSync()
    topPadPx.value = Math.round((sys.statusBarHeight || 24) + 50)
  } catch {
    topPadPx.value = 64
  }
}

const todayLabel = computed(() => {
  const now = new Date()
  const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${weeks[now.getDay()]}`
})

const runningCount = computed(() => tasks.value.filter((t) => isActiveStatus(t.status)).length)
const pendingApprovals = computed(() => tasks.value.filter((t) => Boolean(t.pendingApproval)))
const recentTasks = computed(() => tasks.value.slice(0, 5))

function onToggleTheme() {
  theme.value = toggleTheme()
}

function goChat() {
  uni.switchTab({ url: '/pages/index/index' })
}

function goChatFilter(filter: string) {
  uni.setStorageSync('wuli_chat_filter', filter)
  uni.switchTab({ url: '/pages/index/index' })
}

function goBind() {
  uni.switchTab({ url: '/pages/bind/bind' })
}

function goAssets() {
  uni.navigateTo({ url: '/pages/assets/assets' })
}

function goTemplates() {
  uni.navigateTo({ url: '/pages/templates/templates' })
}

function goGuide() {
  uni.navigateTo({ url: '/pages/guide/guide' })
}

function openTask(taskId: string) {
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
}

function useTemplate(tpl: PromptTemplate) {
  uni.setStorageSync('wuli_chat_preset', { kind: tpl.kind, prompt: tpl.prompt })
  uni.switchTab({ url: '/pages/index/index' })
}

function handleModule(mod: ModuleItem) {
  if (mod.action === 'docs') {
    uni.setStorageSync('wuli_docs_tab', 'kb')
    uni.switchTab({ url: '/pages/kb/kb' })
    return
  }
  if (mod.action === 'memory') {
    uni.setStorageSync('wuli_docs_tab', 'memory')
    uni.switchTab({ url: '/pages/kb/kb' })
    return
  }
  if (mod.action === 'templates') {
    goTemplates()
    return
  }
  if (mod.action === 'assets') {
    goAssets()
    return
  }
  if (mod.action === 'guide') {
    goGuide()
    return
  }
  if (mod.preset) {
    uni.setStorageSync('wuli_chat_preset', { kind: mod.kind || 'agent', prompt: mod.preset })
  }
  uni.switchTab({ url: '/pages/index/index' })
}

function syncLocalStats() {
  const all = getAllTemplates()
  templateCount.value = all.length
  featuredTemplates.value = all.slice(0, 6)
  bookmarkCount.value = getBookmarkedTaskIds().length
}

async function load(manual = false) {
  syncLocalStats()
  if (!isWorkspaceConnected()) {
    device.value = null
    tasks.value = []
    if (manual) uni.showToast({ title: '请先登录统一账号', icon: 'none' })
    uni.stopPullDownRefresh()
    return
  }
  refreshing.value = true
  try {
    const [devRes, taskRes] = await Promise.allSettled([
      fetchDevices(),
      fetchTasks(),
    ])
    if (devRes.status === 'fulfilled') {
      const devices = devRes.value.items || []
      const preferred = devices.find((d) => d.online) || devices[0] || null
      device.value = preferred
      setBoundDevice(preferred)
    }
    if (taskRes.status === 'fulfilled') {
      tasks.value = taskRes.value.items || []
      if (manual) uni.showToast({ title: '已更新', icon: 'none' })
    } else if (manual) {
      uni.showToast({ title: '刷新失败，请检查网络', icon: 'none' })
    }
  } finally {
    refreshing.value = false
    uni.stopPullDownRefresh()
  }
}

async function decide(approvalId: string, approved: boolean) {
  try {
    await resolveApproval(approvalId, approved)
    uni.showToast({ title: approved ? '已允许执行' : '已拒绝', icon: 'success' })
    await load()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

onShow(() => {
  measureSafeTop()
  theme.value = getTheme()
  if (!ensureLoggedIn()) return
  device.value = getBoundDevice()
  void load()
})

onPullDownRefresh(() => {
  device.value = getBoundDevice()
  void load()
})
</script>

<style scoped>
.home-page { position: relative; overflow: hidden; }
.hero-bg { position: absolute; top: 0; left: 0; width: 100%; height: 560rpx; opacity: 0.94; pointer-events: none; }
.theme-dark .hero-bg { opacity: 0.14; }
.hero-mask { position: absolute; top: 0; left: 0; right: 0; height: 560rpx; background: linear-gradient(180deg, rgba(245, 244, 240, 0.06) 0%, var(--bg) 96%); pointer-events: none; }
.theme-dark .hero-mask { background: linear-gradient(180deg, rgba(23, 23, 23, 0.42) 0%, var(--bg) 96%); }
.content { position: relative; z-index: 1; padding: 0 36rpx calc(48rpx + env(safe-area-inset-bottom)); }
.date-label { display: block; font-size: 23rpx; color: var(--text-2); letter-spacing: 0.6rpx; }
.title-row { display: flex; align-items: baseline; justify-content: space-between; margin: 6rpx 0 8rpx; }
.top-right { display: flex; align-items: center; gap: 16rpx; }
.dot-status { display: flex; align-items: center; gap: 8rpx; padding: 6rpx 16rpx; border-radius: 999rpx; background: var(--surface); box-shadow: var(--shadow); }
.status-dot { width: 11rpx; height: 11rpx; border-radius: 50%; }
.status-dot.on { background: var(--ok); }
.status-dot.off { background: var(--muted); }
.status-text { font-size: 22rpx; color: var(--text-2); font-weight: 500; }
.mode-toggle { font-size: 22rpx; color: var(--accent); font-weight: 500; padding: 6rpx 14rpx; border-radius: 999rpx; background: var(--accent-soft); }
.large-title { font-size: 56rpx; font-weight: 700; letter-spacing: -1.5rpx; color: var(--text); line-height: 1.15; }
.subtitle { display: block; font-size: 24rpx; color: var(--text-2); margin-bottom: 24rpx; line-height: 1.5; }
.onboarding-card { background: var(--accent-soft); box-shadow: none; margin-bottom: 22rpx; padding: 26rpx 28rpx; }
.onboarding-title { font-size: 28rpx; font-weight: 600; color: var(--text); }
.mb14 { margin-bottom: 18rpx; }
.mb8 { margin-bottom: 8rpx; }
.mt24 { margin-top: 28rpx; }
.steps-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 22rpx; }
.step-item { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 8rpx; background: var(--surface); border-radius: 18rpx; padding: 14rpx 8rpx; }
.step-num { width: 34rpx; height: 34rpx; line-height: 34rpx; text-align: center; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-size: 20rpx; font-weight: 600; }
.step-label { font-size: 22rpx; color: var(--text-2); font-weight: 500; }
.step-sep { color: var(--muted); font-size: 28rpx; padding: 0 8rpx; }
.onboarding-btn { margin-top: 4rpx; }
.search-trigger { display: flex; align-items: center; justify-content: space-between; background: var(--surface); border-radius: 26rpx; padding: 24rpx 28rpx; box-shadow: var(--shadow); margin-bottom: 22rpx; transition: transform 0.12s ease; }
.pressed { opacity: 0.88; transform: scale(0.985); }
.trigger-text { font-size: 27rpx; color: var(--muted); }
.trigger-go { width: 52rpx; height: 52rpx; line-height: 52rpx; text-align: center; border-radius: 50%; background: var(--accent-soft); color: var(--accent); font-weight: 600; font-size: 26rpx; }
.summary-strip { display: flex; align-items: center; background: var(--surface); border-radius: 26rpx; padding: 24rpx 8rpx; box-shadow: var(--shadow); margin-bottom: 34rpx; }
.summary-item { flex: 1; text-align: center; }
.summary-num { display: block; font-size: 38rpx; font-weight: 600; color: var(--text); line-height: 1.1; font-variant-numeric: tabular-nums; }
.warn-num { color: var(--warn); }
.summary-label { display: block; font-size: 21rpx; color: var(--muted); margin-top: 8rpx; }
.summary-sep { width: 1rpx; height: 42rpx; background: var(--line); }
.approval-card { background: var(--warn-soft); box-shadow: none; margin-bottom: 30rpx; }
.approval-tag { font-size: 22rpx; font-weight: 600; color: var(--warn); }
.approval-title { display: block; font-size: 30rpx; font-weight: 600; margin-top: 12rpx; color: var(--text); }
.block { display: block; margin-top: 8rpx; }
.btn-row { display: flex; gap: 16rpx; margin-top: 22rpx; }
.flex1 { flex: 1; margin: 0; }
.group-header { margin: 8rpx 6rpx 14rpx; }
.header-links { display: flex; align-items: center; gap: 10rpx; }
.link-sep { color: var(--muted); font-size: 22rpx; }
.group-title { display: block; font-size: 24rpx; font-weight: 600; color: var(--muted); letter-spacing: 0.6rpx; }
.no-margin { margin: 0; }
.text-link { font-size: 23rpx; color: var(--accent); font-weight: 500; }
.mod-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16rpx; margin-bottom: 28rpx; }
.mod-card { background: var(--surface); border-radius: 26rpx; padding: 22rpx 24rpx; box-shadow: var(--shadow); transition: transform 0.12s ease; }
.mod-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16rpx; }
.icon-badge { width: 54rpx; height: 54rpx; border-radius: 18rpx; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.icon-glyph { font-size: 24rpx; font-weight: 700; }
.mod-arrow { color: var(--muted); font-size: 32rpx; line-height: 1; }
.mod-name { display: block; font-size: 28rpx; font-weight: 600; color: var(--text); }
.mod-desc { display: block; font-size: 21rpx; color: var(--muted); margin-top: 6rpx; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tpl-scroll { white-space: nowrap; margin: 0 -36rpx; padding: 0 36rpx; box-sizing: border-box; }
.tpl-track { display: inline-flex; gap: 16rpx; padding-bottom: 8rpx; }
.tpl-card { width: 296rpx; background: var(--surface); border-radius: 24rpx; padding: 22rpx 24rpx; box-shadow: var(--shadow); white-space: normal; vertical-align: top; }
.tpl-cat { font-size: 20rpx; font-weight: 600; color: var(--accent); background: var(--accent-soft); padding: 4rpx 12rpx; border-radius: 999rpx; }
.tpl-mode { font-size: 20rpx; color: var(--muted); }
.tpl-title { display: block; font-size: 27rpx; font-weight: 600; color: var(--text); margin-bottom: 6rpx; }
.tpl-desc { display: block; font-size: 22rpx; color: var(--text-2); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.list-row { display: flex; align-items: center; gap: 22rpx; padding: 22rpx 0; }
.row-pressed { opacity: 0.72; }
.row-line { border-top: 1rpx solid var(--line); }
.row-main { flex: 1; min-width: 0; }
.row-name { display: block; font-size: 28rpx; font-weight: 500; color: var(--text); }
.row-desc { display: block; font-size: 22rpx; color: var(--muted); margin-top: 4rpx; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.state-pill { font-size: 21rpx; padding: 6rpx 16rpx; border-radius: 999rpx; flex-shrink: 0; font-weight: 500; }
.state-pill.ok { background: var(--ok-soft); color: var(--ok); }
.state-pill.bad { background: var(--danger-soft); color: var(--danger); }
.state-pill.warn { background: var(--warn-soft); color: var(--warn); }
.state-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.empty-row { text-align: center; padding: 38rpx 0; }
</style>
