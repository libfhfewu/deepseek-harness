<template>
  <view :class="['shell page', theme === 'light' ? 'theme-light' : '']">
    <!-- 极光 Hero 总览卡 -->
    <view class="hero-card">
      <view class="row-between">
        <view>
          <text class="eyebrow">WULI PERSONAL WORKSPACE</text>
          <text class="hero-title">你好，准备好工作了吗</text>
        </view>
        <view class="header-actions">
          <view class="theme-btn" @click="onToggleTheme">{{ theme === 'light' ? '月' : '日' }}</view>
          <text :class="['status-pill', device && device.online ? 'online' : 'offline']">
            {{ device ? (device.online ? '在线' : '离线') : '未绑定' }}
          </text>
        </view>
      </view>

      <view class="quick-bar" @click="goChat">
        <text class="spark">✦</text>
        <text class="muted flex1">问知识库、查代码或下发远程任务…</text>
        <text class="muted">›</text>
      </view>

      <view class="stats-grid">
        <view class="stat-tile" @click="goChat">
          <text class="stat-num">{{ runningCount }}</text>
          <text class="muted">进行中</text>
        </view>
        <view class="stat-tile warn" @click="goChat">
          <text class="stat-num warn-text">{{ pendingApprovals.length }}</text>
          <text class="warn-label">待审批</text>
        </view>
        <view class="stat-tile" @click="goDocs">
          <text class="stat-num">{{ kbCount }}</text>
          <text class="muted">知识检索</text>
        </view>
      </view>
    </view>

    <!-- 待审批置顶卡片 -->
    <view v-if="pendingApprovals.length > 0" class="glass-card approval-card">
      <view class="row-between">
        <text class="warn-label strong">需要你的确认</text>
        <text class="accent-link" @click="openTask(pendingApprovals[0].taskId)">查看详情 ›</text>
      </view>
      <text class="approval-title">{{ pendingApprovals[0].pendingApproval?.title }}</text>
      <text class="muted block">{{ pendingApprovals[0].pendingApproval?.detail }}</text>
      <view class="btn-row">
        <button class="btn-danger flex1" @click="decide(pendingApprovals[0].pendingApproval!.approvalId, false)">拒绝</button>
        <button class="btn-primary flex1" @click="decide(pendingApprovals[0].pendingApproval!.approvalId, true)">允许执行</button>
      </view>
    </view>

    <!-- 6 大工作台能力宫格 -->
    <view class="section-head">
      <text class="section-title">工作台能力</text>
      <text class="muted">6 项已就绪</text>
    </view>
    <view class="mod-grid">
      <view v-for="mod in modules" :key="mod.name" class="glass-card mod-tile" @click="handleModule(mod)">
        <view class="mod-icon" :style="{ background: mod.bg, color: mod.color }">{{ mod.glyph }}</view>
        <view class="mod-meta">
          <text class="mod-name">{{ mod.name }}</text>
          <text class="muted truncate">{{ mod.desc }}</text>
        </view>
      </view>
    </view>

    <!-- 最近动态 -->
    <view class="glass-card">
      <view class="row-between mb16">
        <text class="section-title">最近动态</text>
        <text class="accent-link" @click="goAssets">全部产出 ›</text>
      </view>
      <view v-if="recentTasks.length === 0" class="muted empty">暂无任务记录，点击上方能力开始使用</view>
      <view
        v-for="(item, idx) in recentTasks"
        :key="item.taskId"
        :class="['recent-row', idx > 0 ? 'divider' : '']"
        @click="openTask(item.taskId)"
      >
        <view class="recent-meta">
          <text class="recent-title">{{ item.title }}</text>
          <text class="muted block">{{ item.kind }} · {{ statusLabel(item.status) }}</text>
        </view>
        <text class="tag-pill">{{ statusLabel(item.status) }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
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
  glyph: string
  color: string
  bg: string
  action: 'docs' | 'memory' | 'chat'
  kind?: RelayTaskKind
  preset?: string
}

const modules: ModuleItem[] = [
  { name: '知识库', desc: '混合检索与引用', glyph: 'KB', color: 'var(--sky)', bg: 'var(--sky-soft)', action: 'docs' },
  { name: '长期记忆', desc: '偏好与规则沉淀', glyph: 'M', color: 'var(--indigo)', bg: 'var(--indigo-soft)', action: 'memory' },
  { name: '本地任务', desc: '脚本与代码维护', glyph: '>', color: 'var(--emerald)', bg: 'var(--emerald-soft)', action: 'chat', kind: 'agent', preset: '帮我跑一遍本地测试并汇总结果' },
  { name: '网页调研', desc: '抓取与资料对比', glyph: 'W', color: 'var(--amber)', bg: 'var(--amber-soft)', action: 'chat', kind: 'agent', preset: '帮我调研并总结最新技术资料' },
  { name: '媒体创作', desc: '分镜 / 配音 / 成片', glyph: 'V', color: 'var(--rose)', bg: 'var(--rose-soft)', action: 'chat', kind: 'canvas_create', preset: '生成 4 镜头产品介绍分镜' },
  { name: '自动化', desc: '定时巡检与日报', glyph: 'T', color: 'var(--accent)', bg: 'var(--accent-soft)', action: 'chat', kind: 'agent', preset: '查看当前定时自动化任务并生成日报' },
]

const theme = ref<MobileTheme>('dark')
const device = ref<MobileDevice | null>(null)
const tasks = ref<MobileTask[]>([])

const runningCount = computed(() =>
  tasks.value.filter((t) => t.status === 'queued' || t.status === 'dispatched' || t.status === 'running').length,
)
const pendingApprovals = computed(() => tasks.value.filter((t) => Boolean(t.pendingApproval)))
const kbCount = computed(() => tasks.value.filter((t) => t.kind === 'kb_search').length)
const recentTasks = computed(() => tasks.value.slice(0, 4))

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    queued: '排队中',
    dispatched: '已领取',
    running: '执行中',
    waiting_approval: '待审批',
    succeeded: '已完成',
    failed: '失败',
    canceled: '已取消',
  }
  return map[status] || status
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

async function load() {
  if (!device.value) {
    tasks.value = []
    return
  }
  try {
    const res = await fetchTasks(device.value.deviceId)
    tasks.value = res.items || []
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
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
  theme.value = getTheme()
  device.value = getBoundDevice()
  void load()
})
</script>

<style scoped>
.page { padding: 24rpx 28rpx 40rpx; }
.eyebrow { display: block; font-size: 20rpx; letter-spacing: 2rpx; color: var(--muted); }
.hero-title { display: block; font-size: 38rpx; font-weight: 700; margin-top: 8rpx; }
.header-actions { display: flex; align-items: center; gap: 12rpx; }
.theme-btn { width: 52rpx; height: 52rpx; line-height: 52rpx; text-align: center; border-radius: 50%; background: var(--surface-2); border: 1rpx solid var(--border); font-size: 22rpx; color: var(--text-2); }
.status-pill { padding: 8rpx 20rpx; border-radius: 999rpx; font-size: 22rpx; font-weight: 600; }
.status-pill.online { background: var(--emerald-soft); color: var(--emerald); }
.status-pill.offline { background: var(--surface-2); color: var(--muted); }
.quick-bar { display: flex; align-items: center; gap: 14rpx; margin-top: 26rpx; padding: 20rpx 24rpx; border-radius: 26rpx; background: var(--surface); border: 1rpx solid var(--border); }
.spark { color: var(--accent); font-size: 28rpx; }
.flex1 { flex: 1; margin: 0; }
.stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14rpx; margin-top: 22rpx; }
.stat-tile { background: var(--surface-2); border: 1rpx solid var(--border); border-radius: 24rpx; padding: 20rpx; }
.stat-tile.warn { background: var(--amber-soft); border-color: rgba(251, 191, 36, 0.28); }
.stat-num { display: block; font-size: 36rpx; font-weight: 700; margin-bottom: 6rpx; }
.warn-text, .warn-label { color: var(--amber); font-size: 24rpx; }
.strong { font-weight: 600; }
.approval-card { border-color: rgba(251, 191, 36, 0.35); }
.approval-title { display: block; font-size: 30rpx; font-weight: 600; margin-top: 12rpx; }
.block { display: block; margin-top: 8rpx; }
.btn-row { display: flex; gap: 16rpx; margin-top: 20rpx; }
.section-head { display: flex; justify-content: space-between; align-items: center; padding: 0 6rpx; margin-bottom: 16rpx; }
.section-title { font-size: 28rpx; font-weight: 600; }
.accent-link { color: var(--accent); font-size: 24rpx; font-weight: 500; }
.mod-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16rpx; margin-bottom: 24rpx; }
.mod-tile { display: flex; align-items: center; gap: 18rpx; padding: 22rpx; margin-bottom: 0; border-radius: 30rpx; }
.mod-icon { width: 68rpx; height: 68rpx; border-radius: 22rpx; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 24rpx; flex-shrink: 0; }
.mod-meta { min-width: 0; flex: 1; }
.mod-name { display: block; font-size: 28rpx; font-weight: 600; }
.truncate { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 4rpx; }
.mb16 { margin-bottom: 16rpx; }
.recent-row { display: flex; align-items: center; justify-content: space-between; gap: 16rpx; padding: 18rpx 0; }
.divider { border-top: 1rpx solid var(--border); }
.recent-meta { min-width: 0; flex: 1; }
.recent-title { display: block; font-size: 26rpx; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag-pill { padding: 6rpx 16rpx; border-radius: 999rpx; background: var(--surface-2); color: var(--text-2); font-size: 20rpx; flex-shrink: 0; }
.empty { text-align: center; padding: 28rpx 0; }
</style>
