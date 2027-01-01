<template>
  <view :class="['shell page', themeCls]">
    <!-- 顶部渐变个人名片 -->
    <view class="hero-card">
      <view class="row-between">
        <view class="profile-left">
          <view class="avatar">{{ avatarChar }}</view>
          <view>
            <text class="hero-name">{{ accountUser ? accountUser.displayName : 'WuLi 用户' }}</text>
            <text class="hero-sub">
              {{ accountUser ? `@${accountUser.username}` : '本地模式' }}{{ bound ? ` · ${bound.name}` : '' }}
            </text>
          </view>
        </view>
        <view class="hero-pill">
          <view :class="['hero-dot', bound?.online ? 'dot-on' : '']" />
          <text>{{ bound?.online ? '在线' : (accountUser ? '已登录' : '离线') }}</text>
        </view>
      </view>
      <view class="hero-tags">
        <text class="hero-tag">{{ devices.length }} 台设备</text>
        <text class="hero-tag">{{ totalModels }} 个可用模型</text>
        <text class="hero-tag">{{ bookmarkCount }} 条收藏</text>
      </view>
    </view>

    <!-- 工作简报数据看板 -->
    <view v-if="briefing" class="paper-card stats-card">
      <view class="row-between mb14">
        <text class="section-title">工作数据总览</text>
        <text class="text-link" @click="goAskBriefing">生成 AI 简报 ›</text>
      </view>
      <view class="stats-grid">
        <view class="stat-cell">
          <text class="stat-num">{{ briefing.tasksToday }}</text>
          <text class="stat-lbl">今日任务</text>
        </view>
        <view class="stat-cell">
          <text class="stat-num">{{ briefing.succeededWeek }}</text>
          <text class="stat-lbl">7 日完成</text>
        </view>
        <view class="stat-cell">
          <text class="stat-num">{{ briefing.conversationsCount }}</text>
          <text class="stat-lbl">话题数</text>
        </view>
        <view class="stat-cell">
          <text class="stat-num">{{ briefing.memoriesCount }}</text>
          <text class="stat-lbl">云端记忆</text>
        </view>
      </view>
    </view>

    <!-- 3 套主题皮肤可视化切换 -->
    <view class="paper-card">
      <view class="row-between mb14">
        <text class="section-title">主题外观</text>
        <text class="muted">全端即时生效</text>
      </view>
      <view class="skin-grid">
        <view
          v-for="opt in themeOptions"
          :key="opt.value"
          :class="['skin-card', theme === opt.value ? 'skin-on' : '']"
          hover-class="tap-fade"
          @click="chooseTheme(opt.value)"
        >
          <view class="skin-swatch" :style="{ background: opt.swatch }" />
          <text class="skin-name">{{ opt.label }}</text>
          <text class="skin-desc">{{ opt.desc }}</text>
        </view>
      </view>
    </view>

    <!-- 已连接工作区设备（自动默认对接，点击展开模型与管理操作） -->
    <view v-if="devices.length > 0" class="group-card">
      <view class="card-head-row">
        <text class="section-title">工作区设备（{{ devices.length }}）</text>
        <text class="muted">{{ devices.filter((d) => d.online).length }} 在线 · 点击管理</text>
      </view>
      <view
        v-for="(dev, idx) in devices"
        :key="dev.deviceId"
        :class="['dev-block', idx > 0 ? 'row-line' : '']"
      >
        <view class="dev-row" @click="toggleDeviceExpand(dev.deviceId)">
          <view :class="['dev-dot', dev.online ? 'on' : 'off']" />
          <view class="dev-main">
            <view class="dev-title-line">
              <text class="row-name ellipsis">{{ dev.name }}</text>
              <text v-if="dev.shared" class="dev-tag-cloud">云端默认</text>
              <text v-if="bound && bound.deviceId === dev.deviceId" class="dev-tag-cur">当前</text>
            </view>
            <text class="muted block">
              {{ dev.platform }} · {{ (dev.models && dev.models.length) ? `${dev.models.length} 个可用模型` : (dev.capabilities.join(' / ') || '通用协同') }}
            </text>
          </view>
          <text :class="['dev-pill', dev.online ? 'dp-on' : '']">{{ dev.online ? '在线' : '离线' }}</text>
        </view>
        <view v-if="expandedDeviceId === dev.deviceId" class="dev-expand">
          <view v-if="dev.models && dev.models.length" class="dev-models">
            <text v-for="m in dev.models" :key="`${m.provider}:${m.model}`" class="dev-model-chip">{{ m.label }}</text>
          </view>
          <view class="dev-ops">
            <text
              v-if="!bound || bound.deviceId !== dev.deviceId"
              class="text-link"
              @click="setDefaultDevice(dev)"
            >设为当前工作区</text>
            <text class="text-link" @click="onRenameDevice(dev)">重命名</text>
            <text v-if="!dev.shared" class="danger-link" @click="onRemoveDevice(dev)">移除设备</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 快捷入口矩阵 -->
    <view class="group-card">
      <view class="list-row" hover-class="tap-fade" @click="openBookmarks">
        <view class="row-left">
          <view class="row-icon ri-gold">★</view>
          <text class="row-name">我的收藏任务</text>
        </view>
        <text class="value-text">{{ bookmarkCount }} 项 ›</text>
      </view>
      <view v-if="accountUser" class="list-row row-line" hover-class="tap-fade" @click="openAudit">
        <view class="row-left">
          <view class="row-icon ri-blue">审</view>
          <text class="row-name">安全审计日志</text>
        </view>
        <text class="value-text">登录 / 密钥记录 ›</text>
      </view>
      <view class="list-row row-line" hover-class="tap-fade" @click="goTemplates">
        <view class="row-left">
          <view class="row-icon ri-green">模</view>
          <text class="row-name">场景模板库</text>
        </view>
        <text class="chevron">›</text>
      </view>
      <view class="list-row row-line" hover-class="tap-fade" @click="goAllAssets">
        <view class="row-left">
          <view class="row-icon ri-purple">档</view>
          <text class="row-name">产出归档</text>
        </view>
        <text class="chevron">›</text>
      </view>
      <view class="list-row row-line" hover-class="tap-fade" @click="goGuide">
        <view class="row-left">
          <view class="row-icon ri-muted">问</view>
          <text class="row-name">使用指南</text>
        </view>
        <text class="chevron">›</text>
      </view>
    </view>

    <!-- 偏好与安全 -->
    <view class="group-card">
      <view class="list-row">
        <text class="row-name">自动同步消息</text>
        <switch :checked="prefs.autoPoll" color="#1B4D43" @change="onToggleAutoPoll" />
      </view>
      <view v-if="accountUser" class="list-row row-line" @click="showPwdModal = true">
        <text class="row-name">修改登录密码</text>
        <text class="value-text">改密后全端重登 ›</text>
      </view>
      <view class="list-row row-line" @click="onClearCache">
        <text class="row-name">清理本地缓存</text>
        <text class="value-text">草稿与搜索历史 ›</text>
      </view>
      <view class="list-row row-line" @click="showAdvanced = !showAdvanced">
        <text class="row-name">高级设置（服务地址 / 模型密钥）</text>
        <text class="value-text">{{ showAdvanced ? '收起' : '展开' }} ›</text>
      </view>
    </view>

    <template v-if="showAdvanced">
      <view class="paper-card">
        <text class="section-title">服务地址</text>
        <input v-model="relayUrl" class="input mt12" placeholder="例如 https://你的域名/relay" />
        <view class="btn-row">
          <button class="btn-soft flex1" @click="saveUrl">保存地址</button>
          <button class="btn-soft flex1" @click="testRelay">测试连通</button>
        </view>
      </view>

      <view v-if="accountUser" class="paper-card">
        <text class="section-title">模型密钥（BYOK）</text>
        <text class="muted block mt6">AES-256-GCM 加密保存在服务端，绝不回传明文。</text>
        <view v-for="item in byokList" :key="item.provider" class="row-between key-row">
          <text class="row-name">{{ item.provider }} · {{ item.masked }}</text>
          <text class="text-link" @click="removeByok(item.provider)">删除</text>
        </view>
        <input v-model="byokProvider" class="input mt12" placeholder="提供商（如 deepseek / openai）" />
        <input v-model="byokSecret" class="input" password placeholder="API 密钥（加密保存）" />
        <button class="btn-soft" :disabled="authBusy" @click="saveByok">保存密钥</button>
      </view>
    </template>

    <button class="btn-danger-soft logout-btn" hover-class="tap-fade" @click="doLogout">退出登录</button>
    <text class="ver-note">WuLi Mobile · v0.1.25</text>

    <!-- 我的收藏任务弹层 -->
    <view v-if="showBookmarks" class="modal-mask" @click="showBookmarks = false">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
        <view class="row-between mb14">
          <text class="modal-title">我的收藏任务</text>
          <text class="muted" @click="showBookmarks = false">关闭</text>
        </view>
        <view v-if="bookmarkedTasks.length === 0" class="empty-mini">
          <text class="muted">还没有收藏的任务，在对话中长按消息即可收藏</text>
        </view>
        <view
          v-for="(t, idx) in bookmarkedTasks"
          :key="t.taskId"
          :class="['bm-row', idx > 0 ? 'row-line' : '']"
          @click="openTask(t.taskId)"
        >
          <view class="bm-main">
            <text class="row-name ellipsis">{{ t.title || t.prompt }}</text>
            <text class="muted block">{{ formatRelativeTime(t.updatedAt || t.createdAt) }}</text>
          </view>
          <text class="text-link">查看 ›</text>
        </view>
      </view>
    </view>

    <!-- 安全审计日志弹层 -->
    <view v-if="showAudit" class="modal-mask" @click="showAudit = false">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
        <view class="row-between mb14">
          <text class="modal-title">安全审计日志</text>
          <text class="muted" @click="showAudit = false">关闭</text>
        </view>
        <view v-if="auditLogs.length === 0" class="empty-mini">
          <text class="muted">暂无审计记录</text>
        </view>
        <view
          v-for="(log, idx) in auditLogs"
          :key="log.id"
          :class="['bm-row', idx > 0 ? 'row-line' : '']"
        >
          <view class="bm-main">
            <text class="row-name">{{ auditActionLabel(log.action) }}</text>
            <text class="muted block">{{ log.target || log.actorType }} {{ log.detail ? `· ${log.detail}` : '' }}</text>
          </view>
          <text class="muted">{{ formatRelativeTime(log.createdAt) }}</text>
        </view>
      </view>
    </view>

    <!-- 修改密码弹层 -->
    <view v-if="showPwdModal" class="modal-mask" @click="showPwdModal = false">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
        <view class="row-between mb14">
          <text class="modal-title">修改登录密码</text>
          <text class="muted" @click="showPwdModal = false">关闭</text>
        </view>
        <text class="muted block">修改成功后，所有已登录的网页版、桌面端与小程序会话将自动失效，请用新密码重新登录。</text>
        <text class="form-label">原密码</text>
        <input v-model="oldPwd" class="form-input" password placeholder="输入当前密码" />
        <text class="form-label">新密码</text>
        <input v-model="newPwd" class="form-input" password placeholder="至少 6 位" />
        <text class="form-label">确认新密码</text>
        <input v-model="confirmPwd" class="form-input" password placeholder="再次输入新密码" />
        <view class="btn-row mt24">
          <button class="btn-soft flex1" @click="showPwdModal = false">取消</button>
          <button class="btn-accent flex1" :disabled="pwdBusy" @click="submitPassword">确认修改</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import {
  changePassword,
  deleteUserKey,
  fetchAuditLogs,
  fetchCurrentUser,
  fetchDevices,
  fetchTasks,
  fetchUserBriefing,
  getBoundDevice,
  getRelayUrl,
  getUserToken,
  listUserKeys,
  logoutAccount,
  removeDevice,
  renameDevice,
  saveUserKey,
  setBoundDevice,
  setClientToken,
  setRelayUrl,
  setUserToken,
  type AuditLogItem,
  type MobileByokItem,
  type MobileDevice,
  type MobileTask,
  type MobileUser,
  type UserBriefing,
} from '../../api/relay'
import { ensureLoggedIn } from '../../utils/auth-guard'
import { formatRelativeTime } from '../../utils/format'
import { clearAuxCache, getBookmarkedTaskIds, getPrefs, savePrefs, type MobilePrefs } from '../../utils/storage'
import { getTheme, setTheme, THEME_OPTIONS, themeClass, type MobileTheme } from '../../utils/theme'

const themeOptions = THEME_OPTIONS
const theme = ref<MobileTheme>('light')
const themeCls = computed(() => themeClass(theme.value))

const relayUrl = ref('')
const showAdvanced = ref(false)
const expandedDeviceId = ref('')
const devices = ref<MobileDevice[]>([])
const bound = ref<MobileDevice | null>(null)
const prefs = ref<MobilePrefs>({ defaultKind: 'agent', autoPoll: true })

const accountUser = ref<MobileUser | null>(null)
const briefing = ref<UserBriefing | null>(null)
const authBusy = ref(false)
const byokList = ref<MobileByokItem[]>([])
const byokProvider = ref('')
const byokSecret = ref('')

const bookmarkIds = ref<string[]>([])
const bookmarkCount = computed(() => bookmarkIds.value.length)
const showBookmarks = ref(false)
const bookmarkedTasks = ref<MobileTask[]>([])

const showAudit = ref(false)
const auditLogs = ref<AuditLogItem[]>([])

const showPwdModal = ref(false)
const oldPwd = ref('')
const newPwd = ref('')
const confirmPwd = ref('')
const pwdBusy = ref(false)

const avatarChar = computed(() => {
  const name = accountUser.value?.displayName || accountUser.value?.username || 'W'
  return Array.from(name)[0].toUpperCase()
})

const totalModels = computed(() => devices.value.reduce((s, d) => s + (d.models?.length || 0), 0))

function auditActionLabel(action: string): string {
  const map: Record<string, string> = {
    'auth.register': '账号注册',
    'auth.login': '账号登录',
    'auth.password_change': '修改密码',
    'byok.upsert': '更新模型密钥',
    'byok.delete': '删除模型密钥',
    'device.bind': '关联设备',
    'device.auto_bind': '账号自动直连',
    'device.rename': '重命名设备',
    'device.remove': '移除离线设备',
  }
  return map[action] || action
}

function toggleDeviceExpand(deviceId: string) {
  expandedDeviceId.value = expandedDeviceId.value === deviceId ? '' : deviceId
}

function onClearCache() {
  uni.showModal({
    title: '清理本地缓存',
    content: '将清空未发送草稿和知识库搜索历史，不会退出账号或删除记忆。',
    success: (res) => {
      if (res.confirm) {
        clearAuxCache()
        uni.showToast({ title: '缓存已清理', icon: 'success' })
      }
    },
  })
}

function chooseTheme(next: MobileTheme) {
  theme.value = next
  setTheme(next)
}

function onToggleAutoPoll(evt: { detail?: { value?: boolean } }) {
  prefs.value = savePrefs({ autoPoll: Boolean(evt?.detail?.value) })
}

function saveUrl() {
  setRelayUrl(relayUrl.value)
  relayUrl.value = getRelayUrl()
  uni.showToast({ title: '已保存', icon: 'success' })
}

function testRelay() {
  const url = relayUrl.value.trim().replace(/\/+$/, '')
  if (!url) return
  const start = Date.now()
  uni.request({
    url: `${url}/health`,
    method: 'GET',
    success: (res) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        uni.showToast({ title: `正常 · ${Date.now() - start}ms`, icon: 'success' })
      } else {
        uni.showToast({ title: `返回 ${res.statusCode}`, icon: 'none' })
      }
    },
    fail: () => uni.showToast({ title: '无法连接', icon: 'none' }),
  })
}

async function openBookmarks() {
  showBookmarks.value = true
  bookmarkIds.value = getBookmarkedTaskIds()
  if (bookmarkIds.value.length === 0) {
    bookmarkedTasks.value = []
    return
  }
  try {
    const res = await fetchTasks()
    const idSet = new Set(bookmarkIds.value)
    bookmarkedTasks.value = (res.items || []).filter((t) => idSet.has(t.taskId))
  } catch {
    bookmarkedTasks.value = []
  }
}

async function openAudit() {
  showAudit.value = true
  try {
    const res = await fetchAuditLogs(30)
    auditLogs.value = res.items || []
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function openTask(taskId: string) {
  showBookmarks.value = false
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
}

function goTemplates() {
  uni.navigateTo({ url: '/pages/templates/templates' })
}

function goGuide() {
  uni.navigateTo({ url: '/pages/guide/guide' })
}

function goAllAssets() {
  uni.navigateTo({ url: '/pages/assets/assets' })
}

function goAskBriefing() {
  uni.setStorageSync('wuli_chat_preset', {
    kind: 'briefing',
    prompt: '请帮我汇总近期的对话、任务与待办事项',
  })
  uni.switchTab({ url: '/pages/index/index' })
}

function setDefaultDevice(dev: MobileDevice) {
  bound.value = dev
  setBoundDevice(dev)
  uni.showToast({ title: `已切换至 ${dev.name}`, icon: 'success' })
}

function onRenameDevice(dev: MobileDevice) {
  uni.showModal({
    title: '重命名工作区设备',
    editable: true,
    content: dev.name,
    placeholderText: '例如：家用电脑 / 云端工作站',
    success: async (res) => {
      if (!res.confirm || !(res.content || '').trim()) return
      try {
        await renameDevice(dev.deviceId, res.content.trim())
        await loadAccount()
        uni.showToast({ title: '已更新设备名称', icon: 'success' })
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' })
      }
    },
  })
}

function onRemoveDevice(dev: MobileDevice) {
  uni.showModal({
    title: '移除设备',
    content: `确认从当前账号下移除「${dev.name}」吗？`,
    success: async (res) => {
      if (!res.confirm) return
      try {
        await removeDevice(dev.deviceId)
        if (bound.value?.deviceId === dev.deviceId) {
          setBoundDevice(null)
          bound.value = null
        }
        await loadAccount()
        uni.showToast({ title: '已移除设备', icon: 'none' })
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' })
      }
    },
  })
}

async function loadAccount() {
  bookmarkIds.value = getBookmarkedTaskIds()
  if (!getUserToken()) {
    accountUser.value = null
    briefing.value = null
    byokList.value = []
    return
  }
  try {
    const me = await fetchCurrentUser()
    accountUser.value = me.user
    const [keysRes, devsRes, briefRes] = await Promise.allSettled([
      listUserKeys(),
      fetchDevices(),
      fetchUserBriefing(),
    ])
    if (keysRes.status === 'fulfilled') byokList.value = keysRes.value.items || []
    if (briefRes.status === 'fulfilled') briefing.value = briefRes.value.briefing || null
    if (devsRes.status === 'fulfilled') {
      const list = devsRes.value.items || []
      devices.value = list
      const preferred = list.find((d) => d.online) || list[0] || null
      if (preferred) {
        setBoundDevice(preferred)
        bound.value = preferred
      }
    }
  } catch {
    // 401 已由 api 层处理
  }
}

async function submitPassword() {
  if (!oldPwd.value || newPwd.value.length < 6) {
    uni.showToast({ title: '请填写原密码与至少 6 位的新密码', icon: 'none' })
    return
  }
  if (newPwd.value !== confirmPwd.value) {
    uni.showToast({ title: '两次输入的新密码不一致', icon: 'none' })
    return
  }
  pwdBusy.value = true
  try {
    await changePassword(oldPwd.value, newPwd.value)
    showPwdModal.value = false
    oldPwd.value = ''
    newPwd.value = ''
    confirmPwd.value = ''
    uni.showToast({ title: '密码已更新，请重新登录', icon: 'success' })
    setUserToken('')
    setClientToken('')
    setBoundDevice(null)
    setTimeout(() => {
      uni.reLaunch({ url: '/pages/login/login' })
    }, 600)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    pwdBusy.value = false
  }
}

async function doLogout() {
  try {
    await logoutAccount()
  } catch {
    // 忽略远端失败
  }
  setUserToken('')
  setClientToken('')
  setBoundDevice(null)
  uni.reLaunch({ url: '/pages/login/login' })
}

async function saveByok() {
  if (!byokProvider.value.trim() || !byokSecret.value.trim()) {
    uni.showToast({ title: '请填写提供商和密钥', icon: 'none' })
    return
  }
  authBusy.value = true
  try {
    await saveUserKey(byokProvider.value.trim(), byokSecret.value.trim())
    byokProvider.value = ''
    byokSecret.value = ''
    await loadAccount()
    uni.showToast({ title: '已保存', icon: 'success' })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    authBusy.value = false
  }
}

async function removeByok(provider: string) {
  try {
    await deleteUserKey(provider)
    await loadAccount()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

onShow(() => {
  theme.value = getTheme()
  if (!ensureLoggedIn()) return
  relayUrl.value = getRelayUrl()
  bound.value = getBoundDevice()
  prefs.value = getPrefs()
  void loadAccount()
})
</script>

<style scoped>
.page { padding: 24rpx 28rpx calc(56rpx + var(--window-bottom, 0px)); }
.hero-card {
  border-radius: 36rpx; padding: 34rpx 30rpx 26rpx; margin-bottom: 22rpx;
  background: var(--hero-grad); box-shadow: var(--shadow-lg);
}
.profile-left { display: flex; align-items: center; gap: 20rpx; }
.avatar {
  width: 92rpx; height: 92rpx; border-radius: 50%;
  background: rgba(255, 255, 255, 0.2); color: #FFFFFF;
  font-size: 40rpx; font-weight: 800;
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0; border: 3rpx solid rgba(255, 255, 255, 0.34);
}
.hero-name { font-size: 36rpx; font-weight: 800; display: block; color: #FFFFFF; }
.hero-sub { font-size: 23rpx; display: block; color: rgba(255, 255, 255, 0.8); margin-top: 6rpx; }
.hero-pill {
  display: flex; align-items: center; gap: 8rpx;
  padding: 8rpx 20rpx; border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.18); color: #FFFFFF; font-size: 22rpx; font-weight: 600; flex-shrink: 0;
}
.hero-dot { width: 10rpx; height: 10rpx; border-radius: 50%; background: rgba(255, 255, 255, 0.55); }
.dot-on { background: #7BF0B8; box-shadow: 0 0 0 4rpx rgba(123, 240, 184, 0.28); }
.hero-tags { display: flex; gap: 12rpx; margin-top: 22rpx; flex-wrap: wrap; }
.hero-tag { font-size: 21rpx; color: #FFFFFF; background: rgba(255, 255, 255, 0.14); padding: 6rpx 16rpx; border-radius: 999rpx; }

.stats-card { padding: 26rpx 28rpx; }
.mb14 { margin-bottom: 16rpx; }
.stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10rpx; text-align: center; }
.stat-cell { background: var(--surface-muted); border-radius: 20rpx; padding: 18rpx 8rpx; }
.stat-num { display: block; font-size: 34rpx; font-weight: 800; color: var(--text); font-variant-numeric: tabular-nums; }
.stat-lbl { display: block; font-size: 20rpx; color: var(--muted); margin-top: 4rpx; }

.skin-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12rpx; }
.skin-card {
  background: var(--surface-muted); border-radius: 22rpx; padding: 16rpx 12rpx;
  text-align: center; border: 2rpx solid transparent;
}
.skin-on { background: var(--accent-soft); border-color: var(--accent); }
.skin-swatch { height: 48rpx; border-radius: 14rpx; margin-bottom: 10rpx; }
.skin-name { display: block; font-size: 24rpx; font-weight: 700; color: var(--text); white-space: nowrap; }
.skin-desc { display: block; font-size: 18rpx; color: var(--muted); margin-top: 4rpx; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.card-head-row { display: flex; align-items: center; justify-content: space-between; padding: 22rpx 0 10rpx; }
.dev-block { padding: 0; }
.dev-row { display: flex; align-items: center; gap: 16rpx; padding: 20rpx 0; }
.dev-title-line { display: flex; align-items: center; gap: 10rpx; min-width: 0; }
.dev-tag-cloud { font-size: 18rpx; color: var(--blue); background: var(--blue-soft); padding: 2rpx 10rpx; border-radius: 999rpx; font-weight: 600; flex-shrink: 0; }
.dev-tag-cur { font-size: 18rpx; color: var(--accent); background: var(--accent-soft); padding: 2rpx 10rpx; border-radius: 999rpx; font-weight: 600; flex-shrink: 0; }
.dev-expand { padding: 0 0 18rpx 28rpx; }
.dev-models { display: flex; flex-wrap: wrap; gap: 8rpx; margin-bottom: 12rpx; }
.dev-model-chip { font-size: 20rpx; color: var(--accent); background: var(--accent-soft); padding: 4rpx 14rpx; border-radius: 999rpx; }
.dev-ops { display: flex; align-items: center; gap: 26rpx; padding-top: 6rpx; }
.danger-link { color: var(--danger); font-size: 24rpx; font-weight: 500; }
.dev-dot { width: 12rpx; height: 12rpx; border-radius: 50%; flex-shrink: 0; }
.dev-dot.on { background: var(--ok); }
.dev-dot.off { background: var(--muted); }
.dev-main { flex: 1; min-width: 0; }
.dev-pill { font-size: 20rpx; color: var(--muted); background: var(--surface-muted); padding: 4rpx 14rpx; border-radius: 999rpx; flex-shrink: 0; }
.dp-on { background: var(--ok-soft); color: var(--ok); font-weight: 600; }

.list-row { display: flex; align-items: center; justify-content: space-between; padding: 24rpx 0; }
.row-left { display: flex; align-items: center; gap: 16rpx; }
.row-icon {
  width: 52rpx; height: 52rpx; border-radius: 16rpx;
  font-size: 24rpx; font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.ri-gold { background: var(--gold-soft); color: var(--gold); }
.ri-blue { background: var(--blue-soft); color: var(--blue); }
.ri-green { background: var(--accent-soft); color: var(--accent); }
.ri-purple { background: var(--purple-soft); color: var(--purple); }
.ri-muted { background: var(--surface-muted); color: var(--text-2); }
.row-line { border-top: 1rpx solid var(--line); }
.row-name { font-size: 27rpx; font-weight: 600; color: var(--text); }
.value-text { color: var(--text-2); font-size: 24rpx; }
.chevron { color: var(--muted); font-size: 36rpx; line-height: 1; }
.section-title { font-size: 27rpx; font-weight: 700; color: var(--text); }
.block { display: block; }
.mt6 { margin-top: 6rpx; }
.mt12 { margin-top: 14rpx; }
.mt24 { margin-top: 26rpx; }
.input { background: var(--surface-muted); border-radius: 18rpx; padding: 18rpx 22rpx; margin-bottom: 14rpx; color: var(--text); font-size: 26rpx; }
.btn-row { display: flex; gap: 14rpx; }
.flex1 { flex: 1; margin: 0; }
.key-row { padding: 14rpx 0; border-bottom: 1rpx solid var(--line); }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 600; }
.logout-btn { width: 100%; margin-top: 14rpx; }
.ver-note { display: block; text-align: center; font-size: 21rpx; color: var(--muted); margin-top: 22rpx; }
.bm-row { display: flex; align-items: center; justify-content: space-between; padding: 20rpx 0; gap: 14rpx; }
.bm-main { flex: 1; min-width: 0; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.empty-mini { text-align: center; padding: 36rpx 0; }
</style>
