<template>
  <view :class="['shell login-page', themeCls]">
    <!-- 顶部柔和光晕装饰 -->
    <view class="bg-orb orb-a" />
    <view class="bg-orb orb-b" />

    <view class="login-wrap">
      <!-- 品牌头 -->
      <view class="brand">
        <view class="mark">
          <text class="mark-letter">W</text>
          <view class="mark-dot" />
        </view>
        <text class="brand-name">WuLi 工作台</text>
        <text class="brand-sub">手机、网页与桌面共用同一账号 · 登录后自动同步</text>
      </view>

      <!-- 主登录卡片 -->
      <view class="paper-card login-card">
        <view class="mode-tabs">
          <view :class="['mode-tab', mode === 'login' ? 'mode-on' : '']" @click="mode = 'login'">登录</view>
          <view :class="['mode-tab', mode === 'register' ? 'mode-on' : '']" @click="mode = 'register'">注册</view>
        </view>

        <text class="field-label">用户名</text>
        <input
          v-model="username"
          :class="['login-input', focused === 'user' ? 'input-focus' : '']"
          placeholder="3–32 位字母、数字、_ . -"
          confirm-type="next"
          @focus="focused = 'user'"
          @blur="focused = ''"
        />

        <template v-if="mode === 'register'">
          <text class="field-label">昵称（可选）</text>
          <input
            v-model="displayName"
            :class="['login-input', focused === 'nick' ? 'input-focus' : '']"
            placeholder="例如：林深"
            confirm-type="next"
            @focus="focused = 'nick'"
            @blur="focused = ''"
          />
        </template>

        <text class="field-label">密码</text>
        <input
          v-model="password"
          :class="['login-input', focused === 'pwd' ? 'input-focus' : '']"
          password
          placeholder="至少 6 位"
          confirm-type="done"
          @focus="focused = 'pwd'"
          @blur="focused = ''"
          @confirm="submit"
        />

        <button class="btn-accent submit-btn" hover-class="tap-fade" :disabled="busy" @click="submit">
          {{ busy ? '正在连接…' : (mode === 'login' ? '登录并进入工作台' : '注册并进入工作台') }}
        </button>

        <view v-if="errorMsg" class="err-box">{{ errorMsg }}</view>
      </view>

      <!-- 特性微标 -->
      <view class="trust-row">
        <text class="trust-pill">免配对直连</text>
        <text class="trust-pill">密钥零下发</text>
        <text class="trust-pill">多端同步</text>
      </view>

      <!-- 极简底部服务设置（默认折叠） -->
      <view class="server-toggle" @click="showServer = !showServer">
        <text class="muted">{{ showServer ? '收起服务设置' : '服务设置' }}</text>
      </view>
      <view v-if="showServer" class="paper-card server-card">
        <input
          v-model="relayUrl"
          class="login-input"
          placeholder="例如 https://你的域名/relay"
        />
        <view class="server-actions">
          <button class="btn-soft flex1" @click="saveServerUrl">保存地址</button>
          <button class="btn-soft flex1" @click="testServer">测试连通</button>
        </view>
        <text class="muted block mt10">微信开发者工具联调 HTTP 地址时，请在右上角「详情 → 本地设置」勾选不校验合法域名。</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import {
  fetchCurrentUser,
  fetchDevices,
  getRelayUrl,
  getUserToken,
  isWorkspaceConnected,
  loginAccount,
  registerAccount,
  setBoundDevice,
  setClientToken,
  setRelayUrl,
  setUserToken,
} from '../../api/relay'
import { getTheme, themeClass, type MobileTheme } from '../../utils/theme'

const theme = ref<MobileTheme>('light')
const themeCls = computed(() => themeClass(theme.value))
const mode = ref<'login' | 'register'>('login')
const username = ref('')
const displayName = ref('')
const password = ref('')
const relayUrl = ref('')
const focused = ref('')
const showServer = ref(false)
const busy = ref(false)
const errorMsg = ref('')

function saveServerUrl() {
  setRelayUrl(relayUrl.value)
  relayUrl.value = getRelayUrl()
  uni.showToast({ title: '已保存地址', icon: 'success' })
}

function testServer() {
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
    fail: () => uni.showToast({ title: '无法连接服务，请检查网络或地址', icon: 'none' }),
  })
}

async function submit() {
  errorMsg.value = ''
  if (relayUrl.value.trim()) {
    setRelayUrl(relayUrl.value.trim())
  }
  const cleanUser = username.value.trim()
  if (!cleanUser) {
    errorMsg.value = '请输入用户名'
    return
  }
  if (password.value.length < 6) {
    errorMsg.value = '密码长度至少为 6 位'
    return
  }
  busy.value = true
  try {
    const res = mode.value === 'login'
      ? await loginAccount({ username: cleanUser, password: password.value })
      : await registerAccount({
          username: cleanUser,
          password: password.value,
          displayName: displayName.value.trim() || undefined,
        })
    setUserToken(res.accessToken)
    try {
      const devRes = await fetchDevices()
      const devices = devRes.items || []
      const preferred = devices.find((d) => d.online) || devices[0] || null
      setBoundDevice(preferred)
    } catch {
      // 暂无在线设备也可先进入工作台
    }
    uni.showToast({ title: mode.value === 'login' ? '登录成功' : '注册并登录成功', icon: 'success' })
    uni.switchTab({ url: '/pages/home/home' })
  } catch (err) {
    errorMsg.value = (err as Error).message || '登录失败，请重试'
  } finally {
    busy.value = false
  }
}

onShow(() => {
  theme.value = getTheme()
  relayUrl.value = getRelayUrl()
  if (getUserToken()) {
    fetchCurrentUser()
      .then(() => {
        uni.switchTab({ url: '/pages/home/home' })
      })
      .catch(() => {
        setUserToken('')
        setClientToken('')
        setBoundDevice(null)
      })
  } else if (isWorkspaceConnected()) {
    uni.switchTab({ url: '/pages/home/home' })
  }
})
</script>

<style scoped>
.login-page {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 56rpx 40rpx 64rpx;
  overflow: hidden;
}
.bg-orb {
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
  filter: blur(48px);
}
.orb-a {
  width: 460rpx;
  height: 460rpx;
  top: -120rpx;
  right: -120rpx;
  background: var(--bg-glow);
}
.orb-b {
  width: 380rpx;
  height: 380rpx;
  bottom: -100rpx;
  left: -120rpx;
  background: var(--accent-soft);
  opacity: 0.7;
}
.login-wrap { position: relative; z-index: 1; width: 100%; }
.brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-bottom: 44rpx;
  text-align: center;
}
.mark {
  position: relative;
  width: 104rpx;
  height: 104rpx;
  border-radius: 32rpx;
  background: linear-gradient(135deg, var(--accent), var(--accent-2));
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 22rpx;
  box-shadow: 0 14rpx 34rpx rgba(27, 77, 67, 0.24);
}
.mark-letter {
  color: var(--accent-ink);
  font-size: 50rpx;
  font-weight: 800;
  letter-spacing: -2rpx;
}
.mark-dot {
  position: absolute;
  right: 18rpx;
  bottom: 18rpx;
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #E2B366;
}
.brand-name {
  font-size: 46rpx;
  font-weight: 700;
  color: var(--text);
  letter-spacing: -0.5rpx;
}
.brand-sub {
  font-size: 24rpx;
  color: var(--muted);
  margin-top: 12rpx;
  line-height: 1.5;
}
.login-card {
  padding: 36rpx 34rpx;
  border-radius: 36rpx;
}
.mode-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8rpx;
  padding: 6rpx;
  border-radius: 22rpx;
  background: var(--surface-muted);
  margin-bottom: 26rpx;
}
.mode-tab {
  text-align: center;
  padding: 15rpx 0;
  border-radius: 18rpx;
  font-size: 27rpx;
  color: var(--text-2);
  transition: all 0.15s ease;
}
.mode-on {
  background: var(--surface);
  color: var(--text);
  font-weight: 600;
  box-shadow: var(--shadow-xs);
}
.field-label {
  display: block;
  font-size: 24rpx;
  color: var(--text-2);
  margin: 18rpx 0 8rpx;
  font-weight: 500;
}
.login-input {
  width: 100%;
  height: 86rpx;
  line-height: 86rpx;
  background: var(--surface-muted);
  border-radius: 20rpx;
  padding: 0 24rpx;
  font-size: 28rpx;
  color: var(--text);
  box-sizing: border-box;
  border: 2rpx solid transparent;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.input-focus {
  border-color: var(--accent);
  background: var(--surface);
}
.submit-btn {
  width: 100%;
  margin-top: 32rpx;
}
.err-box {
  margin-top: 18rpx;
  padding: 16rpx 20rpx;
  border-radius: 16rpx;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 24rpx;
  line-height: 1.45;
}
.trust-row {
  display: flex;
  justify-content: center;
  gap: 14rpx;
  margin: 6rpx 0 18rpx;
}
.trust-pill {
  font-size: 21rpx;
  color: var(--text-2);
  background: var(--surface);
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  border: 1rpx solid var(--line);
}
.server-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12rpx 0;
}
.server-card { padding: 26rpx; }
.server-actions { display: flex; gap: 14rpx; margin-top: 16rpx; }
.flex1 { flex: 1; margin: 0; }
.block { display: block; }
.mt10 { margin-top: 14rpx; line-height: 1.5; }
</style>
