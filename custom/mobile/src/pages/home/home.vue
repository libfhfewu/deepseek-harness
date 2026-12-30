<template>
  <view :class="['shell home-page', themeCls]">
    <!-- 顶部渐变晨光 + 柔和背景图融合 -->
    <view class="hero-band">
      <image class="hero-bg" src="/static/home-bg.jpg" mode="aspectFill" />
      <view class="hero-grad-mask" />
      <view class="hero-inner" :style="{ paddingTop: topPadPx + 'px' }">
        <view class="row-between">
          <view>
            <text class="hero-date">{{ todayLabel }} · {{ greetingText }}</text>
            <text class="hero-title">{{ accountUser ? accountUser.displayName : 'WuLi 工作台' }}</text>
          </view>
          <view class="hero-actions">
            <view class="hero-chip" @click="onCycleTheme">
              <text class="hero-chip-text">{{ themeLabel }}</text>
            </view>
          </view>
        </view>

        <!-- 连接状态与模型微条 -->
        <view class="status-strip" @click="goBind">
          <view :class="['pulse-dot', device && device.online ? 'on' : 'off']" />
          <text class="status-copy ellipsis">
            {{ device ? (device.online ? `${device.name} 在线 · ${(device.models?.length || 0)} 个模型就绪` : `${device.name} 当前离线（消息会排队）`) : '点击登录统一账号，自动连接工作区' }}
          </text>
          <text class="status-arrow">›</text>
        </view>

        <!-- 快捷搜索/指令入口 -->
        <view class="cmd-bar" hover-class="tap-fade" @click="goChat">
          <text class="cmd-placeholder">问 AI、搜知识库、画张图或指挥电脑…</text>
          <view class="cmd-go">→</view>
        </view>
      </view>
    </view>

    <view class="body-wrap">
      <!-- 4 格高质感数据看板 -->
      <view class="kpi-grid">
        <view class="kpi-card" hover-class="tap-fade" @click="goChat">
          <text class="kpi-num accent-text">{{ briefing ? briefing.tasksToday : runningCount }}</text>
          <text class="kpi-label">{{ briefing ? '今日任务' : '进行中' }}</text>
        </view>
        <view class="kpi-card" hover-class="tap-fade" @click="goStudio('gallery')">
          <text class="kpi-num ok-text">{{ briefing ? briefing.succeededWeek : artifactCount }}</text>
          <text class="kpi-label">{{ briefing ? '7日完成' : '生成产出' }}</text>
        </view>
        <view class="kpi-card" hover-class="tap-fade" @click="goKb('memory')">
          <text class="kpi-num blue-text">{{ briefing ? briefing.memoriesCount : memoryCount }}</text>
          <text class="kpi-label">长期记忆</text>
        </view>
        <view class="kpi-card" hover-class="tap-fade" @click="pendingApprovals.length ? openTask(pendingApprovals[0].taskId) : goBind()">
          <text :class="['kpi-num', pendingApprovals.length ? 'warn-text' : 'purple-text']">
            {{ pendingApprovals.length || (briefing ? briefing.conversationsCount : templateCount) }}
          </text>
          <text class="kpi-label">{{ pendingApprovals.length ? '待确认' : (briefing ? '话题数' : '模板数') }}</text>
        </view>
      </view>

      <!-- 待确认审批高亮横幅 -->
      <view v-if="pendingApprovals.length > 0" class="approval-banner">
        <view class="row-between mb10">
          <text class="approval-badge">需要你审批 · {{ pendingApprovals.length }}</text>
          <text class="text-link" @click="openTask(pendingApprovals[0].taskId)">详情 ›</text>
        </view>
        <text class="approval-title">{{ pendingApprovals[0].pendingApproval?.title }}</text>
        <text class="approval-detail">{{ pendingApprovals[0].pendingApproval?.detail }}</text>
        <view class="btn-row">
          <button class="btn-danger-soft flex1" @click="decide(pendingApprovals[0].pendingApproval!.approvalId, false)">拒绝</button>
          <button class="btn-accent flex1" @click="decide(pendingApprovals[0].pendingApproval!.approvalId, true)">允许执行</button>
        </view>
      </view>

      <!-- 8 宫格彩色快捷工坊（真正覆盖全工作台能力） -->
      <view class="row-between sec-head">
        <text class="sec-title">全能工具箱</text>
        <text class="text-link" @click="load(true)">{{ refreshing ? '同步中…' : '刷新状态' }}</text>
      </view>
      <view class="tool-grid">
        <view
          v-for="item in quickTools"
          :key="item.name"
          class="tool-tile"
          hover-class="tap-fade"
          @click="runTool(item)"
        >
          <view class="tool-icon-box" :style="{ background: item.bg }">
            <text class="tool-icon-char" :style="{ color: item.color }">{{ item.icon }}</text>
          </view>
          <text class="tool-name">{{ item.name }}</text>
          <text class="tool-sub">{{ item.sub }}</text>
        </view>
      </view>

      <!-- 创作工坊推荐双栏大卡 -->
      <view class="row-between sec-head">
        <text class="sec-title">创作工坊</text>
        <text class="text-link" @click="goStudio('image')">进入创作 ›</text>
      </view>
      <view class="banner-row">
        <view class="feature-card feat-a" hover-class="tap-fade" @click="goStudio('image')">
          <text class="feat-tag">AI 绘图</text>
          <text class="feat-title">一键出图</text>
          <text class="feat-desc">7 大风格 · 4 种比例</text>
        </view>
        <view class="feature-card feat-b" hover-class="tap-fade" @click="goStudio('storyboard')">
          <text class="feat-tag">短视频</text>
          <text class="feat-title">智能分镜</text>
          <text class="feat-desc">脚本 + 景别 + 配音</text>
        </view>
      </view>

      <!-- 每日简报快捷卡 -->
      <view class="brief-strip" hover-class="tap-fade" @click="askBriefing">
        <view class="brief-icon">✦</view>
        <view class="brief-main">
          <text class="brief-title">生成今日 AI 工作简报</text>
          <text class="brief-desc">汇总近期结论、任务进展与待跟进项</text>
        </view>
        <text class="brief-go">立即生成</text>
      </view>

      <!-- 精选灵感模板横滑 -->
      <view class="row-between sec-head">
        <text class="sec-title">灵感模板</text>
        <text class="text-link" @click="goTemplates">全部 {{ templateCount }} 个 ›</text>
      </view>
      <scroll-view scroll-x class="tpl-scroll" :show-scrollbar="false">
        <view class="tpl-track">
          <view
            v-for="tpl in featuredTemplates"
            :key="tpl.id"
            class="tpl-card"
            hover-class="tap-fade"
            @click="useTemplate(tpl)"
          >
            <view class="row-between mb8">
              <text class="tpl-cat">{{ templateCategoryLabel(tpl.category) }}</text>
              <text class="tpl-kind">{{ kindLabel(tpl.kind) }}</text>
            </view>
            <text class="tpl-title">{{ tpl.title }}</text>
            <text class="tpl-desc">{{ tpl.desc }}</text>
          </view>
        </view>
      </scroll-view>

      <!-- 最近动态流 -->
      <view class="row-between sec-head mt24">
        <text class="sec-title">最近动态</text>
        <view class="head-links">
          <text class="text-link" @click="goAssets">作品归档</text>
          <text class="sep-dot">·</text>
          <text class="text-link" @click="goGuide">指南</text>
        </view>
      </view>
      <view class="group-card">
        <view v-if="recentTasks.length === 0" class="empty-row">
          <text class="muted">暂无动态，点上方任意工具立即开始吧</text>
        </view>
        <view
          v-for="(item, idx) in recentTasks"
          :key="item.taskId"
          :class="['dyn-row', idx > 0 ? 'row-line' : '']"
          hover-class="tap-fade"
          @click="openTask(item.taskId)"
        >
          <view class="dyn-badge">{{ kindLabel(item.kind).slice(0, 2) }}</view>
          <view class="dyn-main">
            <text class="dyn-title ellipsis">{{ item.title || item.prompt }}</text>
            <text class="dyn-meta">{{ kindLabel(item.kind) }} · {{ formatRelativeTime(item.updatedAt || item.createdAt) }}</text>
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
  fetchCurrentUser,
  fetchDevices,
  fetchTasks,
  fetchUserBriefing,
  getBoundDevice,
  getUserToken,
  isWorkspaceConnected,
  resolveApproval,
  setBoundDevice,
  type MobileDevice,
  type MobileTask,
  type MobileUser,
  type UserBriefing,
} from '../../api/relay'
import { ensureLoggedIn } from '../../utils/auth-guard'
import {
  formatRelativeTime,
  isActiveStatus,
  kindLabel,
  statusLabel,
  statusTone,
} from '../../utils/format'
import {
  getAllTemplates,
  getMemories,
  templateCategoryLabel,
  type PromptTemplate,
} from '../../utils/storage'
import { getTheme, themeClass, toggleTheme, type MobileTheme } from '../../utils/theme'

interface QuickTool {
  name: string
  sub: string
  icon: string
  color: string
  bg: string
  action: 'chat' | 'image' | 'storyboard' | 'speech' | 'kb' | 'memory' | 'briefing' | 'templates'
}

const quickTools: QuickTool[] = [
  { name: '智能对话', sub: '多轮问答', icon: '聊', color: '#1B4D43', bg: 'rgba(27, 77, 67, 0.12)', action: 'chat' },
  { name: 'AI 绘图', sub: '风格出图', icon: '画', color: '#B45309', bg: 'rgba(200, 150, 62, 0.16)', action: 'image' },
  { name: '视频分镜', sub: '镜头脚本', icon: '影', color: '#B03A3A', bg: 'rgba(180, 56, 56, 0.12)', action: 'storyboard' },
  { name: '语音配音', sub: '文字转声', icon: '声', color: '#644A9A', bg: 'rgba(100, 74, 154, 0.12)', action: 'speech' },
  { name: '搜知识库', sub: '文档检索', icon: '知', color: '#2563A6', bg: 'rgba(37, 99, 166, 0.12)', action: 'kb' },
  { name: '长期记忆', sub: '偏好同步', icon: '记', color: '#0F766E', bg: 'rgba(15, 118, 110, 0.12)', action: 'memory' },
  { name: '每日简报', sub: '进度汇总', icon: '报', color: '#9A5B13', bg: 'rgba(154, 91, 19, 0.12)', action: 'briefing' },
  { name: '场景模板', sub: '填空即用', icon: '模', color: '#475569', bg: 'rgba(71, 85, 105, 0.12)', action: 'templates' },
]

const theme = ref<MobileTheme>('light')
const themeCls = computed(() => themeClass(theme.value))
const themeLabel = computed(() => (theme.value === 'light' ? '纸感' : theme.value === 'aurora' ? '极光' : '暗色'))
const topPadPx = ref(56)

const accountUser = ref<MobileUser | null>(null)
const device = ref<MobileDevice | null>(null)
const briefing = ref<UserBriefing | null>(null)
const tasks = ref<MobileTask[]>([])
const templateCount = ref(0)
const memoryCount = ref(0)
const featuredTemplates = ref<PromptTemplate[]>([])
const refreshing = ref(false)

function measureSafeTop() {
  // #ifdef MP-WEIXIN
  try {
    const getMenu = (uni as { getMenuButtonBoundingClientRect?: () => { bottom?: number } }).getMenuButtonBoundingClientRect
    const rect = typeof getMenu === 'function' ? getMenu() : undefined
    if (rect && typeof rect.bottom === 'number' && rect.bottom > 0) {
      topPadPx.value = Math.round(rect.bottom + 8)
      return
    }
    const sys = uni.getSystemInfoSync()
    topPadPx.value = Math.round((sys.statusBarHeight || 24) + 12)
  } catch {
    topPadPx.value = 44
  }
  // #endif
  // #ifndef MP-WEIXIN
  topPadPx.value = 18
  // #endif
}

const todayLabel = computed(() => {
  const now = new Date()
  const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return `${now.getMonth() + 1}月${now.getDate()}日 ${weeks[now.getDay()]}`
})

const greetingText = computed(() => {
  const h = new Date().getHours()
  if (h < 6) return '夜深了'
  if (h < 12) return '早上好'
  if (h < 18) return '下午好'
  return '晚上好'
})

const runningCount = computed(() => tasks.value.filter((t) => isActiveStatus(t.status)).length)
const artifactCount = computed(() => tasks.value.reduce((sum, t) => sum + (t.artifacts?.length || 0), 0))
const pendingApprovals = computed(() => tasks.value.filter((t) => Boolean(t.pendingApproval)))
const recentTasks = computed(() => tasks.value.slice(0, 6))

function onCycleTheme() {
  theme.value = toggleTheme()
  uni.showToast({ title: `已切换：${themeLabel.value}`, icon: 'none' })
}

function goChat() {
  uni.switchTab({ url: '/pages/index/index' })
}

function goStudio(tab: 'image' | 'storyboard' | 'speech' | 'gallery') {
  uni.setStorageSync('wuli_studio_tab', tab)
  uni.switchTab({ url: '/pages/studio/studio' })
}

function goKb(tab: 'kb' | 'memory' | 'templates') {
  uni.setStorageSync('wuli_docs_tab', tab)
  uni.switchTab({ url: '/pages/kb/kb' })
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

function askBriefing() {
  uni.setStorageSync('wuli_chat_preset', {
    kind: 'briefing',
    prompt: '请帮我汇总近期的对话、任务进展与待跟进事项',
  })
  uni.switchTab({ url: '/pages/index/index' })
}

function useTemplate(tpl: PromptTemplate) {
  uni.setStorageSync('wuli_chat_preset', { kind: tpl.kind, prompt: tpl.prompt })
  uni.switchTab({ url: '/pages/index/index' })
}

function runTool(tool: QuickTool) {
  if (tool.action === 'chat') return goChat()
  if (tool.action === 'image') return goStudio('image')
  if (tool.action === 'storyboard') return goStudio('storyboard')
  if (tool.action === 'speech') return goStudio('speech')
  if (tool.action === 'kb') return goKb('kb')
  if (tool.action === 'memory') return goKb('memory')
  if (tool.action === 'briefing') return askBriefing()
  goTemplates()
}

async function load(manual = false) {
  const all = getAllTemplates()
  templateCount.value = all.length
  featuredTemplates.value = all.slice(0, 6)
  memoryCount.value = getMemories().length

  if (!isWorkspaceConnected()) {
    uni.stopPullDownRefresh()
    return
  }
  refreshing.value = true
  try {
    const jobs: Array<Promise<unknown>> = [fetchDevices(), fetchTasks()]
    if (getUserToken()) {
      jobs.push(fetchCurrentUser(), fetchUserBriefing())
    }
    const results = await Promise.allSettled(jobs)
    const devRes = results[0] as PromiseSettledResult<{ items: MobileDevice[] }>
    const taskRes = results[1] as PromiseSettledResult<{ items: MobileTask[] }>
    if (devRes.status === 'fulfilled') {
      const list = devRes.value.items || []
      const preferred = list.find((d) => d.online) || list[0] || null
      device.value = preferred
      setBoundDevice(preferred)
    }
    if (taskRes.status === 'fulfilled') {
      tasks.value = taskRes.value.items || []
    }
    if (results[2] && results[2].status === 'fulfilled') {
      accountUser.value = (results[2].value as { user: MobileUser }).user
    }
    if (results[3] && results[3].status === 'fulfilled') {
      briefing.value = (results[3].value as { briefing: UserBriefing }).briefing
    }
    if (manual) uni.showToast({ title: '已刷新', icon: 'none' })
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
  void load(true)
})
</script>

<style scoped>
.home-page { padding-bottom: calc(44rpx + var(--window-bottom, 0px)); }
.hero-band { position: relative; overflow: hidden; border-radius: 0 0 42rpx 42rpx; background: var(--hero-grad); }
.hero-bg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; opacity: 0.16; pointer-events: none; }
.hero-grad-mask { position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: var(--hero-grad); opacity: 0.86; pointer-events: none; }
.hero-inner { position: relative; z-index: 1; padding: 12rpx 32rpx 36rpx; }
.hero-date { display: block; font-size: 22rpx; color: rgba(255, 255, 255, 0.82); letter-spacing: 0.5rpx; }
.hero-title { display: block; font-size: 46rpx; font-weight: 800; color: #FFFFFF; margin-top: 6rpx; letter-spacing: -0.5rpx; }
.hero-actions { display: flex; align-items: center; gap: 12rpx; }
.hero-chip { padding: 10rpx 22rpx; border-radius: 999rpx; background: rgba(255, 255, 255, 0.18); border: 1rpx solid rgba(255, 255, 255, 0.28); }
.hero-chip-text { color: #FFFFFF; font-size: 22rpx; font-weight: 600; }

.status-strip {
  display: flex; align-items: center; gap: 12rpx;
  margin-top: 20rpx; padding: 14rpx 20rpx;
  border-radius: 20rpx;
  background: rgba(255, 255, 255, 0.14);
  border: 1rpx solid rgba(255, 255, 255, 0.2);
}
.pulse-dot { width: 12rpx; height: 12rpx; border-radius: 50%; flex-shrink: 0; }
.pulse-dot.on { background: #7BF0B8; box-shadow: 0 0 0 5rpx rgba(123, 240, 184, 0.26); }
.pulse-dot.off { background: rgba(255, 255, 255, 0.5); }
.status-copy { flex: 1; min-width: 0; font-size: 23rpx; color: #FFFFFF; font-weight: 500; }
.status-arrow { color: rgba(255, 255, 255, 0.8); font-size: 30rpx; line-height: 1; }

.cmd-bar {
  display: flex; align-items: center; justify-content: space-between;
  margin-top: 18rpx; padding: 16rpx 16rpx 16rpx 26rpx;
  border-radius: 999rpx;
  background: #FFFFFF;
  box-shadow: 0 12rpx 30rpx rgba(0, 0, 0, 0.14);
}
.cmd-placeholder { font-size: 25rpx; color: #7C7770; flex: 1; }
.cmd-go {
  width: 56rpx; height: 56rpx; line-height: 56rpx; text-align: center;
  border-radius: 50%; background: var(--hero-grad); color: #FFFFFF; font-size: 28rpx; font-weight: 700;
}

.body-wrap { padding: 22rpx 28rpx 20rpx; }

/* 4 格 KPI */
.kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12rpx; margin-bottom: 24rpx; }
.kpi-card {
  background: var(--surface); border-radius: 24rpx; padding: 20rpx 8rpx;
  text-align: center; box-shadow: var(--shadow-xs); border: 1rpx solid var(--line);
}
.kpi-num { display: block; font-size: 36rpx; font-weight: 800; line-height: 1.15; font-variant-numeric: tabular-nums; }
.accent-text { color: var(--accent); }
.ok-text { color: var(--ok); }
.blue-text { color: var(--blue); }
.purple-text { color: var(--purple); }
.warn-text { color: var(--warn); }
.kpi-label { display: block; font-size: 20rpx; color: var(--muted); margin-top: 6rpx; }

/* 待审批 */
.approval-banner {
  background: var(--warn-soft); border-radius: 28rpx; padding: 24rpx 26rpx;
  margin-bottom: 24rpx; border: 1rpx solid rgba(163, 93, 14, 0.16);
}
.approval-badge { font-size: 21rpx; font-weight: 700; color: var(--warn); }
.approval-title { display: block; font-size: 29rpx; font-weight: 700; color: var(--text); }
.approval-detail { display: block; font-size: 23rpx; color: var(--text-2); margin-top: 6rpx; }
.mb8 { margin-bottom: 8rpx; }
.mb10 { margin-bottom: 10rpx; }
.mt24 { margin-top: 26rpx; }
.btn-row { display: flex; gap: 14rpx; margin-top: 18rpx; }
.flex1 { flex: 1; margin: 0; }

/* 分节头 */
.sec-head { margin: 8rpx 6rpx 14rpx; }
.sec-title { font-size: 29rpx; font-weight: 700; color: var(--text); }
.head-links { display: flex; align-items: center; gap: 10rpx; }
.sep-dot { color: var(--muted); }
.text-link { font-size: 23rpx; color: var(--accent); font-weight: 600; }

/* 8 宫格工具箱 */
.tool-grid {
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 12rpx;
  background: var(--surface); border-radius: 30rpx; padding: 22rpx 14rpx;
  box-shadow: var(--shadow); border: 1rpx solid var(--line); margin-bottom: 26rpx;
}
.tool-tile { display: flex; flex-direction: column; align-items: center; padding: 8rpx 4rpx; }
.tool-icon-box {
  width: 80rpx; height: 80rpx; border-radius: 24rpx;
  display: flex; align-items: center; justify-content: center; margin-bottom: 10rpx;
}
.tool-icon-char { font-size: 32rpx; font-weight: 800; }
.tool-name { font-size: 23rpx; font-weight: 600; color: var(--text); }
.tool-sub { font-size: 19rpx; color: var(--muted); margin-top: 2rpx; }

/* 创作双栏大卡 */
.banner-row { display: grid; grid-template-columns: 1fr 1fr; gap: 14rpx; margin-bottom: 22rpx; }
.feature-card { border-radius: 28rpx; padding: 26rpx 24rpx; color: #FFFFFF; box-shadow: var(--shadow); }
.feat-a { background: linear-gradient(135deg, #B45309 0%, #D97706 100%); }
.feat-b { background: linear-gradient(135deg, #4338CA 0%, #2563EB 100%); }
.feat-tag { display: inline-block; font-size: 19rpx; font-weight: 600; background: rgba(255, 255, 255, 0.22); padding: 4rpx 12rpx; border-radius: 999rpx; }
.feat-title { display: block; font-size: 32rpx; font-weight: 800; margin-top: 14rpx; }
.feat-desc { display: block; font-size: 21rpx; opacity: 0.88; margin-top: 6rpx; }

/* 简报横幅 */
.brief-strip {
  display: flex; align-items: center; gap: 18rpx;
  background: var(--surface); border-radius: 26rpx; padding: 22rpx 24rpx;
  border: 1rpx solid var(--line); box-shadow: var(--shadow); margin-bottom: 26rpx;
}
.brief-icon {
  width: 64rpx; height: 64rpx; border-radius: 20rpx;
  background: var(--gold-soft); color: var(--gold);
  font-size: 30rpx; font-weight: 700; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.brief-main { flex: 1; min-width: 0; }
.brief-title { display: block; font-size: 27rpx; font-weight: 700; color: var(--text); }
.brief-desc { display: block; font-size: 21rpx; color: var(--muted); margin-top: 4rpx; }
.brief-go { font-size: 22rpx; font-weight: 600; color: var(--accent); background: var(--accent-soft); padding: 10rpx 20rpx; border-radius: 999rpx; flex-shrink: 0; }

/* 横滑模板 */
.tpl-scroll { white-space: nowrap; margin: 0 -28rpx; padding: 0 28rpx; box-sizing: border-box; }
.tpl-track { display: inline-flex; gap: 14rpx; padding: 0 28rpx 6rpx 0; }
.tpl-card {
  width: 288rpx; flex-shrink: 0; background: var(--surface); border-radius: 26rpx; padding: 22rpx 24rpx;
  border: 1rpx solid var(--line); box-shadow: var(--shadow-xs); white-space: normal; vertical-align: top;
}
.tpl-cat { font-size: 19rpx; font-weight: 600; color: var(--accent); background: var(--accent-soft); padding: 4rpx 12rpx; border-radius: 999rpx; }
.tpl-kind { font-size: 19rpx; color: var(--muted); }
.tpl-title { display: block; font-size: 26rpx; font-weight: 700; color: var(--text); margin-bottom: 6rpx; }
.tpl-desc { display: block; font-size: 21rpx; color: var(--text-2); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

/* 动态列表 */
.dyn-row { display: flex; align-items: center; gap: 16rpx; padding: 22rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.dyn-badge {
  width: 60rpx; height: 60rpx; border-radius: 18rpx;
  background: var(--accent-soft); color: var(--accent);
  font-size: 21rpx; font-weight: 700; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.dyn-main { flex: 1; min-width: 0; }
.dyn-title { display: block; font-size: 27rpx; font-weight: 600; color: var(--text); }
.dyn-meta { display: block; font-size: 21rpx; color: var(--muted); margin-top: 4rpx; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.state-pill { font-size: 20rpx; padding: 6rpx 14rpx; border-radius: 999rpx; flex-shrink: 0; font-weight: 600; }
.state-pill.ok { background: var(--ok-soft); color: var(--ok); }
.state-pill.bad { background: var(--danger-soft); color: var(--danger); }
.state-pill.warn { background: var(--warn-soft); color: var(--warn); }
.state-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.empty-row { text-align: center; padding: 40rpx 0; }
</style>
