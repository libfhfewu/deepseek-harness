<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <!-- 已绑定设备 -->
    <text class="group-title">已连接设备</text>
    <view v-if="bound" class="paper-card">
      <view class="row-between">
        <view>
          <text class="device-name">{{ bound.name }}</text>
          <text class="muted block">{{ bound.deviceId }} · {{ bound.platform }}</text>
        </view>
        <text class="ok-pill">已绑定</text>
      </view>
      <view class="caps">
        <text v-for="cap in bound.capabilities" :key="cap" class="cap">{{ cap }}</text>
      </view>
      <view class="btn-row">
        <button class="btn-soft flex1" @click="syncDevice">刷新状态</button>
        <button class="btn-danger-soft flex1" @click="unbind">解除绑定</button>
      </view>
    </view>

    <!-- 配对新设备（未绑定默认展开；已绑定折叠为一行点击展开，界面更清爽） -->
    <view v-if="bound && !showRebind" class="group-card">
      <view class="list-row" @click="showRebind = true">
        <view class="row-main">
          <text class="row-name">更换绑定电脑</text>
          <text class="row-desc">扫码或填入新的 6 位配对码</text>
        </view>
        <text class="chevron">›</text>
      </view>
    </view>
    <view v-else class="paper-card">
      <view class="row-between mb14">
        <text class="section-title">{{ bound ? '更换绑定电脑' : '绑定我的电脑' }}</text>
        <view class="row-actions">
          <text class="text-link" @click="scanPairCode">扫一扫</text>
          <text v-if="bound" class="muted cancel-link" @click="showRebind = false">收起</text>
        </view>
      </view>
      <text class="muted block">在电脑端 `/bridge-api/pair` 获取 6 位配对码：</text>
      <input
        v-model="pairCode"
        class="input code-input"
        type="number"
        maxlength="6"
        placeholder="输入 6 位配对码"
      />
      <button class="btn-accent" :disabled="binding" @click="bindDevice">
        {{ binding ? '绑定中…' : (bound ? '更换并绑定' : '立即绑定') }}
      </button>
    </view>

    <!-- 最近产出物 -->
    <view class="row-between group-header">
      <text class="group-title no-margin">产出归档</text>
      <text class="text-link" @click="goAllAssets">查看全部</text>
    </view>
    <view class="group-card">
      <view v-if="outputs.length === 0" class="empty-row">
        <text class="muted">暂无产出，完成后会自动汇总在这里</text>
      </view>
      <view v-for="(item, idx) in outputs" :key="idx" :class="['list-row', idx > 0 ? 'row-line' : '']">
        <view class="row-main">
          <text class="row-name ellipsis">{{ item.title }}</text>
          <text class="row-desc">{{ item.kind }} · {{ item.taskTitle }}</text>
        </view>
        <text class="text-link" @click="copyUrl(item.url)">复制</text>
      </view>
    </view>

    <!-- 设置分组 -->
    <text class="group-title">设置</text>
    <view class="paper-card">
      <text class="field-label">中继服务器地址</text>
      <input
        v-model="relayUrl"
        class="input"
        placeholder="例如：http://106.53.82.58:3090"
      />
      <view class="btn-row">
        <button class="btn-soft flex1" @click="saveUrl">保存地址</button>
        <button class="btn-soft flex1" @click="testRelay">测试连通</button>
      </view>
      <view class="btn-row mt14">
        <button class="btn-soft flex1" @click="onToggleTheme">
          {{ theme === 'dark' ? '切为浅色纸感' : '切为深色炭灰' }}
        </button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import {
  claimPairCode,
  fetchDevices,
  fetchTasks,
  getBoundDevice,
  getRelayUrl,
  setBoundDevice,
  setClientToken,
  setRelayUrl,
  unbindClient,
  type MobileArtifact,
  type MobileDevice,
} from '../../api/relay'
import { getTheme, toggleTheme, type MobileTheme } from '../../utils/theme'

interface OutputEntry extends MobileArtifact {
  taskTitle: string
}

const theme = ref<MobileTheme>('light')
const relayUrl = ref('')
const pairCode = ref('')
const binding = ref(false)
const showRebind = ref(false)
const bound = ref<MobileDevice | null>(null)
const outputs = ref<OutputEntry[]>([])

function onToggleTheme() {
  theme.value = toggleTheme()
}

function saveUrl() {
  setRelayUrl(relayUrl.value)
  uni.showToast({ title: '已保存地址', icon: 'success' })
}

function testRelay() {
  const url = relayUrl.value.trim().replace(/\/+$/, '')
  if (!url) {
    uni.showToast({ title: '请先填写地址', icon: 'none' })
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

function goAllAssets() {
  uni.navigateTo({ url: '/pages/assets/assets' })
}

function copyUrl(url: string) {
  uni.setClipboardData({
    data: url,
    success: () => uni.showToast({ title: '已复制链接', icon: 'success' }),
  })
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
    return
  }
  try {
    const res = await fetchTasks(bound.value.deviceId)
    const collected: OutputEntry[] = []
    for (const task of res.items || []) {
      for (const art of task.artifacts || []) {
        collected.push({ ...art, taskTitle: task.title })
      }
    }
    outputs.value = collected.slice(0, 4)
  } catch {
    outputs.value = []
  }
}

async function bindDevice() {
  if (!relayUrl.value.trim()) {
    uni.showToast({ title: '请先填写中继地址', icon: 'none' })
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
  uni.showToast({ title: '已解绑', icon: 'none' })
}

onShow(() => {
  theme.value = getTheme()
  relayUrl.value = getRelayUrl()
  bound.value = getBoundDevice()
  void loadOutputs()
})
</script>

<style scoped>
.page { padding: 24rpx 32rpx 48rpx; }
.group-header { margin: 8rpx 8rpx 14rpx; }
.group-title { display: block; font-size: 24rpx; font-weight: 600; color: var(--muted); margin: 8rpx 8rpx 14rpx; }
.no-margin { margin: 0; }
.mb14 { margin-bottom: 14rpx; }
.block { display: block; margin: 8rpx 0 18rpx; }
.device-name { font-size: 34rpx; font-weight: 600; display: block; color: var(--text); }
.ok-pill { background: var(--ok-soft); color: var(--ok); padding: 6rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; font-weight: 500; }
.caps { display: flex; flex-wrap: wrap; gap: 10rpx; margin: 20rpx 0 24rpx; }
.cap { background: var(--surface-muted); color: var(--text-2); padding: 6rpx 16rpx; border-radius: 999rpx; font-size: 22rpx; }
.section-title { font-size: 30rpx; font-weight: 600; color: var(--text); }
.field-label { display: block; font-size: 24rpx; color: var(--text-2); margin-bottom: 12rpx; }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; flex-shrink: 0; }
.input { background: var(--surface-muted); border-radius: 20rpx; padding: 20rpx 24rpx; margin-bottom: 18rpx; color: var(--text); font-size: 26rpx; }
.code-input { letter-spacing: 6rpx; }
.btn-row { display: flex; gap: 14rpx; }
.row-actions { display: flex; align-items: center; gap: 20rpx; }
.cancel-link { font-size: 24rpx; }
.chevron { color: var(--muted); font-size: 36rpx; line-height: 1; }
.mt14 { margin-top: 14rpx; }
.flex1 { flex: 1; margin: 0; }
.list-row { display: flex; align-items: center; gap: 16rpx; padding: 24rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.row-main { flex: 1; min-width: 0; }
.row-name { display: block; font-size: 27rpx; font-weight: 500; color: var(--text); }
.row-desc { display: block; font-size: 23rpx; color: var(--muted); margin-top: 4rpx; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.empty-row { text-align: center; padding: 32rpx 0; }
</style>
