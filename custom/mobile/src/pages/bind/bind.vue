<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <!-- 顶部账号卡 -->
    <view class="paper-card profile-card">
      <view class="row-between">
        <view class="profile-left">
          <view class="avatar">{{ avatarChar }}</view>
          <view>
            <text class="profile-name">{{ accountUser ? accountUser.displayName : 'WuLi 用户' }}</text>
            <text class="muted block">
              {{ accountUser ? `@${accountUser.username}` : '本地模式' }}{{ bound ? ` · ${bound.name}` : '' }}
            </text>
          </view>
        </view>
        <text :class="['status-pill', bound?.online ? 'ok' : 'neutral']">
          {{ bound?.online ? '在线' : (accountUser ? '已登录' : '离线') }}
        </text>
      </view>
    </view>

    <!-- 常用入口 -->
    <view class="group-card">
      <view class="list-row" @click="goTemplates">
        <text class="row-name">场景模板</text>
        <text class="chevron">›</text>
      </view>
      <view class="list-row row-line" @click="goAllAssets">
        <text class="row-name">产出归档</text>
        <text class="chevron">›</text>
      </view>
      <view class="list-row row-line" @click="goGuide">
        <text class="row-name">使用指南</text>
        <text class="chevron">›</text>
      </view>
    </view>

    <!-- 偏好设置 -->
    <view class="group-card">
      <view class="list-row" @click="onToggleTheme">
        <text class="row-name">界面外观</text>
        <text class="value-text">{{ theme === 'dark' ? '深色' : '浅色' }} ›</text>
      </view>
      <view class="list-row row-line">
        <text class="row-name">自动同步消息</text>
        <switch :checked="prefs.autoPoll" color="#1F4E46" @change="onToggleAutoPoll" />
      </view>
    </view>

    <!-- 高级设置（默认折叠，清爽不占屏） -->
    <view class="group-card">
      <view class="list-row" @click="showAdvanced = !showAdvanced">
        <text class="row-name">高级设置</text>
        <text class="muted">{{ showAdvanced ? '收起' : '服务地址 / 密钥 / 配对' }}</text>
      </view>
    </view>

    <template v-if="showAdvanced">
      <!-- 服务地址 -->
      <view class="paper-card">
        <text class="section-title">服务地址</text>
        <input v-model="relayUrl" class="input mt12" placeholder="例如 https://你的域名/relay" />
        <view class="btn-row">
          <button class="btn-soft flex1" @click="saveUrl">保存地址</button>
          <button class="btn-soft flex1" @click="testRelay">测试连通</button>
        </view>
      </view>

      <!-- 模型 API 密钥（BYOK） -->
      <view v-if="accountUser" class="paper-card">
        <text class="section-title">模型密钥（BYOK）</text>
        <view v-for="item in byokList" :key="item.provider" class="row-between key-row">
          <text class="row-name">{{ item.provider }} · {{ item.masked }}</text>
          <text class="text-link" @click="removeByok(item.provider)">删除</text>
        </view>
        <input v-model="byokProvider" class="input mt12" placeholder="提供商（如 openai）" />
        <input v-model="byokSecret" class="input" password placeholder="API 密钥（加密保存）" />
        <button class="btn-soft" :disabled="authBusy" @click="saveByok">保存密钥</button>
      </view>

      <!-- 旧设备配对码（可选） -->
      <view class="paper-card">
        <view class="row-between">
          <text class="section-title">旧设备配对码</text>
          <text class="text-link" @click="scanPairCode">扫码</text>
        </view>
        <input v-model="pairCode" class="input mt12" type="number" maxlength="6" placeholder="输入 6 位配对码" />
        <view class="btn-row">
          <button class="btn-soft flex1" :disabled="binding" @click="bindDevice">配对</button>
          <button v-if="bound" class="btn-danger-soft flex1" @click="confirmUnbind">解绑</button>
        </view>
      </view>
    </template>

    <!-- 退出登录 -->
    <button class="btn-danger-soft logout-btn" @click="doLogout">退出登录</button>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import {
  claimPairCode,
  deleteUserKey,
  fetchCurrentUser,
  fetchDevices,
  getBoundDevice,
  getRelayUrl,
  getUserToken,
  listUserKeys,
  logoutAccount,
  saveUserKey,
  setBoundDevice,
  setClientToken,
  setRelayUrl,
  setUserToken,
  unbindClient,
  type MobileByokItem,
  type MobileDevice,
  type MobileUser,
} from '../../api/relay'
import { ensureLoggedIn } from '../../utils/auth-guard'
import { getPrefs, savePrefs, type MobilePrefs } from '../../utils/storage'
import { getTheme, toggleTheme, type MobileTheme } from '../../utils/theme'

const theme = ref<MobileTheme>('light')
const relayUrl = ref('')
const pairCode = ref('')
const binding = ref(false)
const showAdvanced = ref(false)
const bound = ref<MobileDevice | null>(null)
const prefs = ref<MobilePrefs>({ defaultKind: 'agent', autoPoll: true })

const accountUser = ref<MobileUser | null>(null)
const authBusy = ref(false)
const byokList = ref<MobileByokItem[]>([])
const byokProvider = ref('')
const byokSecret = ref('')

const avatarChar = computed(() => {
  const name = accountUser.value?.displayName || accountUser.value?.username || 'W'
  return Array.from(name)[0].toUpperCase()
})

function onToggleTheme() {
  theme.value = toggleTheme()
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

function goTemplates() {
  uni.navigateTo({ url: '/pages/templates/templates' })
}

function goGuide() {
  uni.navigateTo({ url: '/pages/guide/guide' })
}

function goAllAssets() {
  uni.navigateTo({ url: '/pages/assets/assets' })
}

function scanPairCode() {
  uni.scanCode({
    success: (res) => {
      const matched = /(\d{6})/.exec(String(res.result || ''))
      if (matched) pairCode.value = matched[1]
    },
  })
}

async function bindDevice() {
  if (pairCode.value.trim().length !== 6) {
    uni.showToast({ title: '请输入 6 位配对码', icon: 'none' })
    return
  }
  binding.value = true
  try {
    const res = await claimPairCode(pairCode.value.trim())
    setClientToken(res.clientToken)
    setBoundDevice(res.device)
    bound.value = res.device
    pairCode.value = ''
    uni.showToast({ title: '已配对', icon: 'success' })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    binding.value = false
  }
}

function confirmUnbind() {
  uni.showModal({
    title: '解除配对',
    content: '确认断开该设备配对吗？',
    success: (res) => {
      if (res.confirm) void unbind()
    },
  })
}

async function unbind() {
  try {
    await unbindClient()
  } catch {
    // 忽略远端失败
  }
  setClientToken('')
  setBoundDevice(null)
  bound.value = null
}

async function loadAccount() {
  if (!getUserToken()) {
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
      const list = devsRes.value.items || []
      const preferred = list.find((d) => d.online) || list[0] || null
      if (preferred) {
        setBoundDevice(preferred)
        bound.value = preferred
      }
    }
  } catch {
    // 401 已由 api 层统一清理跳转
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
.page { padding: 24rpx 32rpx 56rpx; }
.profile-card { margin-bottom: 24rpx; }
.profile-left { display: flex; align-items: center; gap: 20rpx; }
.avatar { width: 84rpx; height: 84rpx; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-size: 36rpx; font-weight: 700; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.profile-name { font-size: 34rpx; font-weight: 700; display: block; color: var(--text); }
.block { display: block; margin-top: 4rpx; }
.status-pill { padding: 6rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; font-weight: 500; flex-shrink: 0; }
.status-pill.ok { background: var(--ok-soft); color: var(--ok); }
.status-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.list-row { display: flex; align-items: center; justify-content: space-between; padding: 26rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.row-name { font-size: 28rpx; font-weight: 500; color: var(--text); }
.value-text { color: var(--text-2); font-size: 25rpx; }
.chevron { color: var(--muted); font-size: 36rpx; line-height: 1; }
.section-title { font-size: 28rpx; font-weight: 600; color: var(--text); }
.input { background: var(--surface-muted); border-radius: 18rpx; padding: 18rpx 22rpx; margin-bottom: 14rpx; color: var(--text); font-size: 26rpx; }
.mt12 { margin-top: 14rpx; }
.btn-row { display: flex; gap: 14rpx; }
.flex1 { flex: 1; margin: 0; }
.key-row { padding: 12rpx 0; border-bottom: 1rpx solid var(--line); }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; }
.logout-btn { width: 100%; margin-top: 12rpx; }
</style>
