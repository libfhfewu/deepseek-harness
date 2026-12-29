<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <!-- 顶部个人工作台概览 -->
    <view class="paper-card profile-card">
      <view class="row-between">
        <view>
          <text class="profile-name">{{ bound ? bound.name : 'WuLi 工作台' }}</text>
          <text class="muted block">
            {{ bound ? `${bound.platform} · ${bound.online ? '当前在线' : '当前离线'}` : '尚未连接电脑端设备' }}
          </text>
        </view>
        <text :class="['status-pill', bound ? (bound.online ? 'ok' : 'neutral') : 'warn']">
          {{ bound ? (bound.online ? '在线' : '已绑定') : '未绑定' }}
        </text>
      </view>
      <view class="stats-row">
        <view class="stat-item" @click="goChatFilter('bookmarked')">
          <text class="stat-num">{{ bookmarkCount }}</text>
          <text class="stat-label">收藏任务</text>
        </view>
        <view class="stat-sep" />
        <view class="stat-item" @click="goTemplates">
          <text class="stat-num">{{ customTplCount }}</text>
          <text class="stat-label">自定义模板</text>
        </view>
        <view class="stat-sep" />
        <view class="stat-item" @click="goMemories">
          <text class="stat-num">{{ memoryCount }}</text>
          <text class="stat-label">记忆条数</text>
        </view>
        <view class="stat-sep" />
        <view class="stat-item" @click="goAllAssets">
          <text class="stat-num">{{ outputTotal }}</text>
          <text class="stat-label">产出文件</text>
        </view>
      </view>
    </view>

    <!-- 已绑定设备操作 -->
    <template v-if="bound">
      <text class="group-title">已连接设备</text>
      <view class="paper-card">
        <view v-if="bound.capabilities && bound.capabilities.length" class="caps">
          <text v-for="cap in bound.capabilities" :key="cap" class="cap">{{ cap }}</text>
        </view>
        <view class="btn-row">
          <button class="btn-soft flex1" @click="syncDevice">刷新状态</button>
          <button class="btn-danger-soft flex1" @click="confirmUnbind">解除绑定</button>
        </view>
      </view>
    </template>

    <!-- 云端账号与跨端直连（登录同一账号即自动连接网页版/桌面端，无需配对码） -->
    <text class="group-title">统一账号（登录即连，免配对码）</text>
    <view class="paper-card">
      <template v-if="!accountUser">
        <text class="muted block mb14">使用与网页版 / 桌面端相同的账号登录，自动连通名下所有工作区并同步聊天记录。</text>
        <input v-model="authUsername" class="input" placeholder="用户名（3–32 位字母/数字）" />
        <input v-model="authPassword" class="input" password placeholder="密码（至少 6 位）" />
        <view class="btn-row">
          <button class="btn-accent flex1" :disabled="authBusy" @click="doAuth('login')">登录并自动连接</button>
          <button class="btn-soft flex1" :disabled="authBusy" @click="doAuth('register')">注册</button>
        </view>
      </template>
      <template v-else>
        <view class="row-between mb14">
          <view>
            <text class="section-title">{{ accountUser.displayName }}</text>
            <text class="muted block">@{{ accountUser.username }} · 已与同账号端自动互通</text>
          </view>
          <text class="text-link" @click="doLogout">退出登录</text>
        </view>
        <view v-for="item in byokList" :key="item.provider" class="row-between mb10">
          <text class="row-name">{{ item.provider }} · {{ item.masked }}</text>
          <text class="text-link" @click="removeByok(item.provider)">删除</text>
        </view>
        <input v-model="byokProvider" class="input" placeholder="提供商（如 deepseek / openai）" />
        <input v-model="byokSecret" class="input" password placeholder="API 密钥（保存后仅脱敏显示）" />
        <button class="btn-soft" :disabled="authBusy" @click="saveByok">加密保存密钥</button>
      </template>
    </view>

    <!-- 配对设备（仅未登录或旧设备兼容时使用） -->
    <view v-if="bound && !showRebind" class="group-card">
      <view class="list-row" @click="showRebind = true">
        <view class="row-main">
          <text class="row-name">手动配对其他设备（可选）</text>
          <text class="row-desc">同账号登录会自动连接，无需输入配对码</text>
        </view>
        <text class="chevron">›</text>
      </view>
    </view>
    <view v-else class="paper-card">
      <view class="row-between mb14">
        <text class="section-title">{{ bound ? '更换绑定电脑' : '无账号配对旧设备（可选）' }}</text>
        <view class="row-actions">
          <text class="text-link" @click="scanPairCode">扫一扫</text>
          <text v-if="bound" class="muted cancel-link" @click="showRebind = false">收起</text>
        </view>
      </view>
      <text class="muted block">推荐直接登录上方统一账号自动连接；如需临时连接无账号设备，可输入 6 位配对码：</text>
      <input
        v-model="pairCode"
        class="input code-input"
        type="number"
        maxlength="6"
        placeholder="输入 6 位数字配对码"
      />
      <button class="btn-soft" :disabled="binding" @click="bindDevice">
        {{ binding ? '绑定中…' : (bound ? '更换并绑定' : '使用配对码连接') }}
      </button>
    </view>

    <!-- 常用工具与帮助 -->
    <text class="group-title">功能与帮助</text>
    <view class="group-card">
      <view class="list-row" @click="goTemplates">
        <view class="row-main">
          <text class="row-name">场景与指令中心</text>
          <text class="row-desc">浏览精选模板，管理自定义指令</text>
        </view>
        <text class="chevron">›</text>
      </view>
      <view class="list-row row-line" @click="goAllAssets">
        <view class="row-main">
          <text class="row-name">产出归档</text>
          <text class="row-desc">搜索并管理全部文档、图片与视频</text>
        </view>
        <text class="chevron">›</text>
      </view>
      <view class="list-row row-line" @click="goGuide">
        <view class="row-main">
          <text class="row-name">使用指南与常见问题</text>
          <text class="row-desc">查看 3 步连接指引与排查说明</text>
        </view>
        <text class="chevron">›</text>
      </view>
    </view>

    <!-- 最近产出预览 -->
    <template v-if="outputs.length > 0">
      <view class="row-between group-header">
        <text class="group-title no-margin">最近产出</text>
        <text class="text-link" @click="goAllAssets">查看全部</text>
      </view>
      <view class="group-card">
        <view v-for="(item, idx) in outputs" :key="idx" :class="['list-row', idx > 0 ? 'row-line' : '']">
          <view class="row-main">
            <text class="row-name ellipsis">{{ item.title }}</text>
            <text class="row-desc ellipsis">{{ artifactKindLabel(item.kind) }} · {{ item.taskTitle }}</text>
          </view>
          <text class="text-link" @click="copyTextWithToast(item.url, '已复制链接')">复制</text>
        </view>
      </view>
    </template>

    <!-- 偏好设置 -->
    <text class="group-title">偏好设置</text>
    <view class="group-card">
      <view class="list-row" @click="cycleDefaultKind">
        <view class="row-main">
          <text class="row-name">默认对话模式</text>
          <text class="row-desc">进入对话页时默认选中的任务类型</text>
        </view>
        <text class="value-text">{{ kindLabel(prefs.defaultKind) }} ›</text>
      </view>
      <view class="list-row row-line">
        <view class="row-main">
          <text class="row-name">自动同步任务状态</text>
          <text class="row-desc">有执行中任务时自动定时刷新结果</text>
        </view>
        <switch :checked="prefs.autoPoll" color="#1F4E46" @change="onToggleAutoPoll" />
      </view>
      <view class="list-row row-line" @click="onToggleTheme">
        <view class="row-main">
          <text class="row-name">界面外观</text>
          <text class="row-desc">支持温润浅色与炭灰深色</text>
        </view>
        <text class="value-text">{{ theme === 'dark' ? '深色炭灰' : '浅色纸感' }} ›</text>
      </view>
      <view class="list-row row-line" @click="confirmClearCache">
        <view class="row-main">
          <text class="row-name">清理临时缓存</text>
          <text class="row-desc">清空搜索历史与未发送草稿（不影响绑定）</text>
        </view>
        <text class="chevron">›</text>
      </view>
    </view>

    <!-- 服务连接配置 -->
    <text class="group-title">中继服务</text>
    <view class="paper-card">
      <text class="field-label">服务器地址</text>
      <input
        v-model="relayUrl"
        class="input"
        placeholder="输入你的 Relay 服务地址（如 https://...）"
      />
      <view class="btn-row">
        <button class="btn-soft flex1" @click="saveUrl">保存地址</button>
        <button class="btn-soft flex1" @click="testRelay">测试连通</button>
      </view>
      <text class="hint-text">微信小程序正式发布需使用已配置的 HTTPS 域名。</text>
    </view>

    <view class="footer-note">
      <text class="muted">WuLi Mobile · v0.2.0</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import {
  claimPairCode,
  deleteUserKey,
  fetchCurrentUser,
  fetchDevices,
  fetchTasks,
  getBoundDevice,
  getRelayUrl,
  getUserToken,
  listUserKeys,
  loginAccount,
  logoutAccount,
  registerAccount,
  saveUserKey,
  setBoundDevice,
  setClientToken,
  setRelayUrl,
  setUserToken,
  unbindClient,
  type MobileArtifact,
  type MobileByokItem,
  type MobileDevice,
  type MobileUser,
  type RelayTaskKind,
} from '../../api/relay'
import { artifactKindLabel, copyTextWithToast, kindLabel } from '../../utils/format'
import {
  clearAuxCache,
  getBookmarkedTaskIds,
  getCustomTemplates,
  getMemories,
  getPrefs,
  savePrefs,
  type MobilePrefs,
} from '../../utils/storage'
import { getTheme, toggleTheme, type MobileTheme } from '../../utils/theme'

interface OutputEntry extends MobileArtifact {
  taskTitle: string
}

const defaultKindCycle: RelayTaskKind[] = ['agent', 'kb_search', 'canvas_create', 'speech']

const theme = ref<MobileTheme>('light')
const relayUrl = ref('')
const pairCode = ref('')
const binding = ref(false)
const showRebind = ref(false)
const bound = ref<MobileDevice | null>(null)
const outputs = ref<OutputEntry[]>([])
const outputTotal = ref(0)
const bookmarkCount = ref(0)
const customTplCount = ref(0)
const memoryCount = ref(0)
const prefs = ref<MobilePrefs>({ defaultKind: 'agent', autoPoll: true })

const accountUser = ref<MobileUser | null>(null)
const authUsername = ref('')
const authPassword = ref('')
const authBusy = ref(false)
const byokList = ref<MobileByokItem[]>([])
const byokProvider = ref('')
const byokSecret = ref('')

function onToggleTheme() {
  theme.value = toggleTheme()
}

function cycleDefaultKind() {
  const idx = defaultKindCycle.indexOf(prefs.value.defaultKind)
  const next = defaultKindCycle[(idx + 1) % defaultKindCycle.length]
  prefs.value = savePrefs({ defaultKind: next })
  uni.showToast({ title: `默认模式：${kindLabel(next)}`, icon: 'none' })
}

function onToggleAutoPoll(evt: { detail?: { value?: boolean } }) {
  prefs.value = savePrefs({ autoPoll: Boolean(evt?.detail?.value) })
}

function confirmClearCache() {
  uni.showModal({
    title: '清理临时缓存',
    content: '将清空知识库搜索历史和对话草稿，不会影响设备绑定、收藏、模板或记忆。',
    success: (res) => {
      if (res.confirm) {
        clearAuxCache()
        uni.showToast({ title: '已清理缓存', icon: 'success' })
      }
    },
  })
}

function saveUrl() {
  setRelayUrl(relayUrl.value)
  uni.showToast({ title: '已保存地址', icon: 'success' })
}

function testRelay() {
  const url = relayUrl.value.trim().replace(/\/+$/, '')
  if (!url) {
    uni.showToast({ title: '请先填写服务地址', icon: 'none' })
    return
  }
  const start = Date.now()
  uni.request({
    url: `${url}/health`,
    method: 'GET',
    success: (res) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        uni.showToast({ title: `连通正常 · ${Date.now() - start}ms`, icon: 'success' })
      } else {
        uni.showToast({ title: `服务返回 ${res.statusCode}`, icon: 'none' })
      }
    },
    fail: () => uni.showToast({ title: '无法连接服务器', icon: 'none' }),
  })
}

async function syncDevice() {
  if (!bound.value) return
  try {
    const res = await fetchDevices()
    const fresh = (res.items || [])[0]
    if (fresh) {
      setBoundDevice(fresh)
      bound.value = fresh
      uni.showToast({ title: fresh.online ? '设备在线' : '设备离线', icon: 'none' })
    }
    await loadOutputs()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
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

function goMemories() {
  uni.setStorageSync('wuli_docs_tab', 'memory')
  uni.switchTab({ url: '/pages/kb/kb' })
}

function goChatFilter(filter: string) {
  uni.setStorageSync('wuli_chat_filter', filter)
  uni.switchTab({ url: '/pages/index/index' })
}

function scanPairCode() {
  uni.scanCode({
    success: (res) => {
      const matched = /(\d{6})/.exec(String(res.result || ''))
      if (matched) {
        pairCode.value = matched[1]
        uni.showToast({ title: '扫码成功', icon: 'success' })
      } else {
        uni.showToast({ title: '未识别到 6 位配对码', icon: 'none' })
      }
    },
    fail: () => uni.showToast({ title: '已取消扫码', icon: 'none' }),
  })
}

async function loadOutputs() {
  if (!bound.value) {
    outputs.value = []
    outputTotal.value = 0
    return
  }
  try {
    const res = await fetchTasks(bound.value.deviceId)
    const collected: OutputEntry[] = []
    for (const task of res.items || []) {
      for (const art of task.artifacts || []) {
        collected.push({ ...art, taskTitle: task.title || task.prompt })
      }
    }
    outputTotal.value = collected.length
    outputs.value = collected.slice(0, 3)
  } catch {
    outputs.value = []
    outputTotal.value = 0
  }
}

async function bindDevice() {
  if (!relayUrl.value.trim()) {
    uni.showToast({ title: '请先在下方填写服务器地址', icon: 'none' })
    return
  }
  setRelayUrl(relayUrl.value)
  if (pairCode.value.trim().length !== 6) {
    uni.showToast({ title: '请输入 6 位数字配对码', icon: 'none' })
    return
  }
  binding.value = true
  try {
    const res = await claimPairCode(pairCode.value.trim())
    setClientToken(res.clientToken)
    setBoundDevice(res.device)
    bound.value = res.device
    pairCode.value = ''
    showRebind.value = false
    uni.showToast({ title: '绑定成功', icon: 'success' })
    await loadOutputs()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    binding.value = false
  }
}

function confirmUnbind() {
  uni.showModal({
    title: '解除绑定',
    content: '解绑后将断开与当前电脑的连接，如需继续使用请重新配对。',
    success: (res) => {
      if (res.confirm) void unbind()
    },
  })
}

async function unbind() {
  try {
    await unbindClient()
  } catch {
    // 远端不可达时仍清理本地凭证。
  }
  setClientToken('')
  setBoundDevice(null)
  bound.value = null
  outputs.value = []
  outputTotal.value = 0
  uni.showToast({ title: '已解绑', icon: 'none' })
}

function refreshStats() {
  prefs.value = getPrefs()
  bookmarkCount.value = getBookmarkedTaskIds().length
  customTplCount.value = getCustomTemplates().length
  memoryCount.value = getMemories().length
}

async function loadAccount() {
  if (!getRelayUrl() || !getUserToken()) {
    accountUser.value = null
    byokList.value = []
    return
  }
  try {
    const me = await fetchCurrentUser()
    accountUser.value = me.user
    const [keysRes, devsRes] = await Promise.allSettled([listUserKeys(), fetchDevices()])
    if (keysRes.status === 'fulfilled') byokList.value = keysRes.value.items || []
    if (devsRes.status === 'fulfilled') {
      const devices = devsRes.value.items || []
      const preferred = devices.find((d) => d.online) || devices[0] || null
      if (preferred) {
        setBoundDevice(preferred)
        bound.value = preferred
        await loadOutputs()
      }
    }
  } catch {
    setUserToken('')
    accountUser.value = null
    byokList.value = []
  }
}

async function doAuth(mode: 'login' | 'register') {
  if (!relayUrl.value.trim()) {
    uni.showToast({ title: '请先填写中继地址', icon: 'none' })
    return
  }
  setRelayUrl(relayUrl.value)
  if (!authUsername.value.trim() || authPassword.value.length < 6) {
    uni.showToast({ title: '请输入用户名与至少 6 位密码', icon: 'none' })
    return
  }
  authBusy.value = true
  try {
    const res = mode === 'login'
      ? await loginAccount({ username: authUsername.value.trim(), password: authPassword.value })
      : await registerAccount({ username: authUsername.value.trim(), password: authPassword.value })
    setUserToken(res.accessToken)
    accountUser.value = res.user
    authPassword.value = ''
    await loadAccount()
    const tip = bound.value
      ? `已连通「${bound.value.name}」`
      : (mode === 'login' ? '已登录，打开网页端/桌面端即可自动连接' : '注册并登录成功')
    uni.showToast({ title: tip, icon: 'none' })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    authBusy.value = false
  }
}

async function doLogout() {
  try {
    await logoutAccount()
  } catch {
    // 忽略远端失败
  }
  setUserToken('')
  accountUser.value = null
  byokList.value = []
  uni.showToast({ title: '已退出登录', icon: 'none' })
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
    uni.showToast({ title: '密钥已加密保存', icon: 'success' })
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
    uni.showToast({ title: '已删除', icon: 'none' })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

onShow(() => {
  theme.value = getTheme()
  relayUrl.value = getRelayUrl()
  bound.value = getBoundDevice()
  refreshStats()
  void loadOutputs()
  void loadAccount()
})
</script>

<style scoped>
.page { padding: 24rpx 32rpx 48rpx; }
.profile-card { margin-bottom: 26rpx; }
.profile-name { font-size: 36rpx; font-weight: 700; display: block; color: var(--text); }
.stats-row { display: flex; align-items: center; margin-top: 26rpx; padding-top: 22rpx; border-top: 1rpx solid var(--line); }
.stat-item { flex: 1; text-align: center; }
.stat-num { display: block; font-size: 34rpx; font-weight: 600; color: var(--text); font-variant-numeric: tabular-nums; }
.stat-label { display: block; font-size: 21rpx; color: var(--muted); margin-top: 4rpx; }
.stat-sep { width: 1rpx; height: 36rpx; background: var(--line); }
.status-pill { padding: 6rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; font-weight: 500; flex-shrink: 0; }
.status-pill.ok { background: var(--ok-soft); color: var(--ok); }
.status-pill.warn { background: var(--warn-soft); color: var(--warn); }
.status-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.group-header { margin: 8rpx 8rpx 14rpx; }
.group-title { display: block; font-size: 24rpx; font-weight: 600; color: var(--muted); margin: 10rpx 8rpx 14rpx; }
.no-margin { margin: 0; }
.mb14 { margin-bottom: 14rpx; }
.block { display: block; margin: 8rpx 0 18rpx; }
.caps { display: flex; flex-wrap: wrap; gap: 10rpx; margin-bottom: 22rpx; }
.cap { background: var(--surface-muted); color: var(--text-2); padding: 6rpx 16rpx; border-radius: 999rpx; font-size: 22rpx; }
.section-title { font-size: 30rpx; font-weight: 600; color: var(--text); }
.field-label { display: block; font-size: 24rpx; color: var(--text-2); margin-bottom: 12rpx; }
.hint-text { display: block; font-size: 21rpx; color: var(--muted); margin-top: 14rpx; line-height: 1.5; }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; flex-shrink: 0; }
.value-text { color: var(--text-2); font-size: 24rpx; flex-shrink: 0; }
.input { background: var(--surface-muted); border-radius: 20rpx; padding: 20rpx 24rpx; margin-bottom: 18rpx; color: var(--text); font-size: 26rpx; }
.code-input { letter-spacing: 6rpx; }
.btn-row { display: flex; gap: 14rpx; }
.row-actions { display: flex; align-items: center; gap: 20rpx; }
.cancel-link { font-size: 24rpx; }
.chevron { color: var(--muted); font-size: 36rpx; line-height: 1; }
.flex1 { flex: 1; margin: 0; }
.list-row { display: flex; align-items: center; gap: 16rpx; padding: 24rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.row-main { flex: 1; min-width: 0; }
.row-name { display: block; font-size: 27rpx; font-weight: 500; color: var(--text); }
.row-desc { display: block; font-size: 22rpx; color: var(--muted); margin-top: 4rpx; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.footer-note { text-align: center; margin-top: 16rpx; }
</style>
