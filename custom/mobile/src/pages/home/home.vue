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
            <text class="status-text">{{ device ? (device.online ? '在线' : '离线') : '未绑定' }}</text>
          </view>
          <text class="mode-toggle" @click="onToggleTheme">{{ theme === 'dark' ? '浅色' : '深色' }}</text>
        </view>
      </view>
      <text class="subtitle">
        {{ device ? `${device.name}已连接，随时可以协同` : '绑定你的电脑后，即可在手机上远程调度' }}
      </text>

      <!-- 未绑定时的清晰引导条 -->
      <view v-if="!device" class="paper-card bind-banner" @click="goBind">
        <view class="row-main">
          <text class="row-name">还没有绑定电脑</text>
          <text class="row-desc">扫码或填入 6 位配对码即可连接工作台</text>
        </view>
        <text class="banner-cta">去绑定</text>
      </view>

      <!-- 极简指令入口 -->
      <view class="search-trigger" hover-class="pressed" @click="goChat">
        <text class="trigger-text">记一件事、查资料，或让电脑执行…</text>
        <view class="trigger-go">→</view>
      </view>

      <!-- 紧凑摘要栏 -->
      <view class="summary-strip">
        <view class="summary-item" @click="goChat">
          <text class="summary-num">{{ runningCount }}</text>
          <text class="summary-label">进行中</text>
        </view>
        <view class="summary-sep" />
        <view class="summary-item" @click="pendingApprovals.length ? openTask(pendingApprovals[0].taskId) : goChat()">
          <text :class="['summary-num', pendingApprovals.length ? 'warn-num' : '']">{{ pendingApprovals.length }}</text>
          <text class="summary-label">待确认</text>
        </view>
        <view class="summary-sep" />
        <view class="summary-item" @click="goDocs">
          <text class="summary-num">{{ kbCount }}</text>
          <text class="summary-label">知识检索</text>
        </view>
      </view>

      <!-- 待确认审批 -->
      <view v-if="pendingApprovals.length > 0" class="paper-card approval-card">
        <view class="row-between">
          <text class="approval-tag">需要确认 · {{ pendingApprovals.length }}</text>
          <text class="text-link" @click="openTask(pendingApprovals[0].taskId)">查看详情</text>
        </view>
        <text class="approval-title">{{ pendingApprovals[0].pendingApproval?.title }}</text>
        <text class="muted block">{{ pendingApprovals[0].pendingApproval?.detail }}</text>
        <view class="btn-row">
          <button class="btn-danger-soft flex1" @click="decide(pendingApprovals[0].pendingApproval!.approvalId, false)">拒绝</button>
          <button class="btn-accent flex1" @click="decide(pendingApprovals[0].pendingApproval!.approvalId, true)">允许执行</button>
        </view>
      </view>

      <!-- 常用能力：2 列 3 行紧凑纸卡网格，首屏即可同时看到最近动态 -->
      <view class="row-between group-header">
        <text class="group-title no-margin">常用</text>
        <text class="text-link" @click="load(true)">{{ refreshing ? '刷新中…' : '刷新' }}</text>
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
              <text class="icon-glyph" :style="{ color: mod.tint }">{{ mod.symbol }}</text>
            </view>
            <text class="mod-arrow">›</text>
          </view>
          <text class="mod-name">{{ mod.name }}</text>
          <text class="mod-desc">{{ mod.desc }}</text>
        </view>
      </view>

      <!-- 最近记录 -->
      <view class="row-between group-header">
        <text class="group-title no-margin">最近</text>
        <text class="text-link" @click="goAssets">全部产出</text>
      </view>
      <view class="group-card">
        <view v-if="recentTasks.length === 0" class="empty-row">
          <text class="muted">还没有记录，从上面点一项开始吧</text>
        </view>
        <view
          v-for="(item, idx) in recentTasks"
          :key="item.taskId"
          :class="['list-row', idx > 0 ? 'row-line' : '']"
          hover-class="row-pressed"
          @click="openTask(item.taskId)"
        >
          <view class="row-main">
            <text class="row-name ellipsis">{{ item.title }}</text>
            <text class="row-desc">{{ kindLabel(item.kind) }}</text>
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
  fetchTasks,
  getBoundDevice,
  resolveApproval,
  type MobileDevice,
  type MobileTask,
  type RelayTaskKind,
} from '../../api/relay'
import { getTheme, toggleTheme, type MobileTheme } from '../../utils/theme'

interface ModuleItem {
  name: string
  desc: string
  symbol: string
  tint: string
  bg: string
  action: 'docs' | 'memory' | 'chat'
  kind?: RelayTaskKind
  preset?: string
}

const modules: ModuleItem[] = [
  { name: '知识库', desc: '检索个人文档、笔记与章节原文', symbol: 'K', tint: '#2B5B84', bg: 'rgba(43, 91, 132, 0.09)', action: 'docs' },
  { name: '长期记忆', desc: '查看并管理工作习惯与规则', symbol: 'M', tint: '#5B4F7A', bg: 'rgba(91, 79, 122, 0.09)', action: 'memory' },
  { name: '本地任务', desc: '让电脑运行脚本、测试或整理文件', symbol: '>', tint: '#1F4E46', bg: 'rgba(31, 78, 70, 0.09)', action: 'chat', kind: 'agent', preset: '帮我跑一遍本地测试并汇总结果' },
  { name: '网页调研', desc: '收集资料并输出结构化摘要', symbol: 'W', tint: '#8C6239', bg: 'rgba(140, 98, 57, 0.09)', action: 'chat', kind: 'agent', preset: '帮我调研并总结最新技术资料' },
  { name: '媒体创作', desc: '分镜、配音与视频成片合成', symbol: 'V', tint: '#8E4A4A', bg: 'rgba(142, 74, 74, 0.09)', action: 'chat', kind: 'canvas_create', preset: '生成 4 镜头产品介绍分镜' },
  { name: '定时自动化', desc: '查看巡检与日报自动化', symbol: 'A', tint: '#4F6359', bg: 'rgba(79, 99, 89, 0.09)', action: 'chat', kind: 'agent', preset: '查看当前定时自动化任务并生成日报' },
]

const theme = ref<MobileTheme>('light')
const device = ref<MobileDevice | null>(null)
const tasks = ref<MobileTask[]>([])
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

const runningCount = computed(() =>
  tasks.value.filter((t) => t.status === 'queued' || t.status === 'dispatched' || t.status === 'running').length,
)
const pendingApprovals = computed(() => tasks.value.filter((t) => Boolean(t.pendingApproval)))
const kbCount = computed(() => tasks.value.filter((t) => t.kind === 'kb_search').length)
const recentTasks = computed(() => tasks.value.slice(0, 4))

function kindLabel(kind: string): string {
  const map: Record<string, string> = {
    agent: '助理任务',
    kb_search: '知识检索',
    canvas_create: '视频分镜',
    canvas_render: '成片导出',
    speech: '语音合成',
  }
  return map[kind] || kind
}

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

function statusTone(status: string): string {
  if (status === 'succeeded') return 'ok'
  if (status === 'failed' || status === 'canceled') return 'bad'
  if (status === 'waiting_approval') return 'warn'
  return 'neutral'
}

function onToggleTheme() {
  theme.value = toggleTheme()
}

function goChat() {
  uni.switchTab({ url: '/pages/index/index' })
}

function goDocs() {
  uni.switchTab({ url: '/pages/kb/kb' })
}

function goBind() {
  uni.switchTab({ url: '/pages/bind/bind' })
}

function goAssets() {
  uni.navigateTo({ url: '/pages/assets/assets' })
}

function openTask(taskId: string) {
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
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
  if (mod.preset) {
    uni.setStorageSync('wuli_chat_preset', { kind: mod.kind || 'agent', prompt: mod.preset })
  }
  uni.switchTab({ url: '/pages/index/index' })
}

async function load(manual = false) {
  if (!device.value) {
    tasks.value = []
    if (manual) uni.showToast({ title: '请先绑定电脑', icon: 'none' })
    return
  }
  refreshing.value = true
  try {
    const res = await fetchTasks(device.value.deviceId)
    tasks.value = res.items || []
    if (manual) uni.showToast({ title: '已更新', icon: 'none' })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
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
.top-right { display: flex; align-items: center; gap: 18rpx; }
.dot-status { display: flex; align-items: center; gap: 8rpx; padding: 6rpx 16rpx; border-radius: 999rpx; background: var(--surface); box-shadow: var(--shadow); }
.status-dot { width: 11rpx; height: 11rpx; border-radius: 50%; }
.status-dot.on { background: var(--ok); }
.status-dot.off { background: var(--muted); }
.status-text { font-size: 22rpx; color: var(--text-2); font-weight: 500; }
.mode-toggle { font-size: 22rpx; color: var(--accent); font-weight: 500; padding: 6rpx 14rpx; border-radius: 999rpx; background: var(--accent-soft); }
.large-title { font-size: 56rpx; font-weight: 700; letter-spacing: -1.5rpx; color: var(--text); line-height: 1.15; }
.subtitle { display: block; font-size: 24rpx; color: var(--text-2); margin-bottom: 26rpx; line-height: 1.5; }
.bind-banner { display: flex; align-items: center; gap: 18rpx; background: var(--accent-soft); box-shadow: none; margin-bottom: 22rpx; padding: 24rpx 28rpx; }
.banner-cta { font-size: 24rpx; font-weight: 600; color: var(--accent); flex-shrink: 0; }
.search-trigger { display: flex; align-items: center; justify-content: space-between; background: var(--surface); border-radius: 26rpx; padding: 26rpx 28rpx; box-shadow: var(--shadow); margin-bottom: 24rpx; transition: transform 0.12s ease; }
.pressed { opacity: 0.88; transform: scale(0.985); }
.trigger-text { font-size: 27rpx; color: var(--muted); }
.trigger-go { width: 52rpx; height: 52rpx; line-height: 52rpx; text-align: center; border-radius: 50%; background: var(--accent-soft); color: var(--accent); font-weight: 600; font-size: 26rpx; }
.summary-strip { display: flex; align-items: center; background: var(--surface); border-radius: 26rpx; padding: 26rpx 16rpx; box-shadow: var(--shadow); margin-bottom: 38rpx; }
.summary-item { flex: 1; text-align: center; }
.summary-num { display: block; font-size: 40rpx; font-weight: 600; color: var(--text); line-height: 1.1; font-variant-numeric: tabular-nums; }
.warn-num { color: var(--warn); }
.summary-label { display: block; font-size: 22rpx; color: var(--muted); margin-top: 8rpx; }
.summary-sep { width: 1rpx; height: 44rpx; background: var(--line); }
.approval-card { background: var(--warn-soft); box-shadow: none; margin-bottom: 34rpx; }
.approval-tag { font-size: 22rpx; font-weight: 600; color: var(--warn); }
.approval-title { display: block; font-size: 30rpx; font-weight: 600; margin-top: 12rpx; color: var(--text); }
.block { display: block; margin-top: 8rpx; }
.btn-row { display: flex; gap: 16rpx; margin-top: 22rpx; }
.flex1 { flex: 1; margin: 0; }
.group-header { margin: 8rpx 8rpx 14rpx; }
.group-title { display: block; font-size: 24rpx; font-weight: 600; color: var(--muted); letter-spacing: 0.6rpx; }
.no-margin { margin: 0; }
.text-link { font-size: 24rpx; color: var(--accent); font-weight: 500; }
.mod-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16rpx; margin-bottom: 32rpx; }
.mod-card { background: var(--surface); border-radius: 26rpx; padding: 24rpx; box-shadow: var(--shadow); transition: transform 0.12s ease; }
.mod-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 18rpx; }
.icon-badge { width: 56rpx; height: 56rpx; border-radius: 18rpx; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.icon-glyph { font-size: 24rpx; font-weight: 700; font-family: "SF Mono", Menlo, monospace; }
.mod-arrow { color: var(--muted); font-size: 32rpx; line-height: 1; }
.mod-name { display: block; font-size: 28rpx; font-weight: 600; color: var(--text); }
.mod-desc { display: block; font-size: 21rpx; color: var(--muted); margin-top: 6rpx; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.list-row { display: flex; align-items: center; gap: 22rpx; padding: 24rpx 0; }
.row-pressed { opacity: 0.72; }
.row-line { border-top: 1rpx solid var(--line); }
.row-main { flex: 1; min-width: 0; }
.row-name { display: block; font-size: 29rpx; font-weight: 500; color: var(--text); }
.row-desc { display: block; font-size: 23rpx; color: var(--muted); margin-top: 4rpx; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chevron { color: var(--muted); font-size: 36rpx; line-height: 1; }
.state-pill { font-size: 21rpx; padding: 6rpx 16rpx; border-radius: 999rpx; flex-shrink: 0; font-weight: 500; }
.state-pill.ok { background: var(--ok-soft); color: var(--ok); }
.state-pill.bad { background: var(--danger-soft); color: var(--danger); }
.state-pill.warn { background: var(--warn-soft); color: var(--warn); }
.state-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.empty-row { text-align: center; padding: 38rpx 0; }
</style>
