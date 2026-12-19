<template>
  <view :class="['shell page', theme === 'light' ? 'theme-light' : '']">
    <!-- 已绑定设备 Hero 卡 -->
    <view v-if="bound" class="hero-card">
      <view class="row-between">
        <view>
          <text class="device-name">{{ bound.name }}</text>
          <text class="muted block">{{ bound.deviceId }} · {{ bound.platform }}</text>
        </view>
        <text class="ok-badge">已连接</text>
      </view>
      <view class="caps">
        <text v-for="cap in bound.capabilities" :key="cap" class="cap">{{ cap }}</text>
      </view>
      <button class="btn-danger" @click="unbind">解除设备绑定</button>
    </view>

    <!-- 最近产出物 -->
    <view class="glass-card">
      <view class="row-between mb16">
        <text class="section-title">最近产出物</text>
        <text class="accent-link" @click="goAllAssets">查看全部 ›</text>
      </view>
      <view v-if="outputs.length === 0" class="muted empty">完成任务后生成的文档、视频、配音会汇总在这里</view>
      <view v-for="(item, idx) in outputs" :key="idx" :class="['out-row', idx > 0 ? 'divider' : '']">
        <view class="out-meta">
          <text class="out-title">{{ item.title }}</text>
          <text class="muted block">{{ item.kind }} · {{ item.taskTitle }}</text>
        </view>
        <button class="btn-ghost copy-btn" @click="copyUrl(item.url)">复制</button>
      </view>
    </view>

    <!-- 绑定新设备 -->
    <view class="glass-card">
      <view class="row-between mb16">
        <text class="section-title">配对新设备</text>
        <text class="scan-btn" @click="scanPairCode">扫一扫</text>
      </view>
      <text class="muted block">在电脑端 `/bridge-api/pair` 获取 6 位配对码：</text>
      <input
        v-model="pairCode"
        class="input code-input"
        type="number"
        maxlength="6"
        placeholder="输入 6 位配对码"
      />
      <button class="btn-primary" :disabled="binding" @click="bindDevice">
        {{ binding ? '绑定中…' : '立即绑定电脑' }}
      </button>
    </view>

    <!-- 云端中继与主题 -->
    <view class="glass-card">
      <text class="section-title mb12">云端中继与外观</text>
      <input
        v-model="relayUrl"
        class="input"
        placeholder="例如：http://106.53.82.58:3090"
      />
      <view class="btn-row">
        <button class="btn-ghost flex1" @click="saveUrl">保存地址</button>
        <button class="btn-ghost flex1" @click="onToggleTheme">
          {{ theme === 'light' ? '切为深色' : '切为浅色' }}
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
  fetchTasks,
  getBoundDevice,
  getRelayUrl,
  setBoundDevice,
  setRelayUrl,
  type MobileArtifact,
  type MobileDevice,
} from '../../api/relay'
import { getTheme, toggleTheme, type MobileTheme } from '../../utils/theme'

interface OutputEntry extends MobileArtifact {
  taskTitle: string
}

const theme = ref<MobileTheme>('dark')
const relayUrl = ref('')
const pairCode = ref('')
const binding = ref(false)
const bound = ref<MobileDevice | null>(null)
const outputs = ref<OutputEntry[]>([])

function onToggleTheme() {
  theme.value = toggleTheme()
}

function saveUrl() {
  setRelayUrl(relayUrl.value)
  uni.showToast({ title: '已保存地址', icon: 'success' })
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
    setBoundDevice(res.device)
    bound.value = res.device
    pairCode.value = ''
    uni.showToast({ title: '绑定成功', icon: 'success' })
    await loadOutputs()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    binding.value = false
  }
}

function unbind() {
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
.page { padding: 24rpx 28rpx 40rpx; }
.mb12 { margin-bottom: 12rpx; }
.mb16 { margin-bottom: 16rpx; }
.block { display: block; margin: 8rpx 0 16rpx; }
.device-name { font-size: 34rpx; font-weight: 700; display: block; }
.ok-badge { background: var(--emerald-soft); color: var(--emerald); padding: 6rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; font-weight: 600; }
.caps { display: flex; flex-wrap: wrap; gap: 12rpx; margin: 20rpx 0; }
.cap { background: var(--surface-2); border: 1rpx solid var(--border); color: var(--text-2); padding: 8rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; }
.section-title { font-size: 30rpx; font-weight: 600; display: block; }
.accent-link { color: var(--accent); font-size: 24rpx; font-weight: 500; }
.scan-btn { background: var(--accent-soft); color: var(--accent); padding: 8rpx 22rpx; border-radius: 999rpx; font-size: 24rpx; font-weight: 500; }
.input { background: var(--surface-2); border: 1rpx solid var(--border); border-radius: 20rpx; padding: 18rpx 24rpx; margin-bottom: 18rpx; color: var(--text); }
.code-input { letter-spacing: 6rpx; }
.btn-row { display: flex; gap: 14rpx; }
.flex1 { flex: 1; margin: 0; }
.out-row { display: flex; align-items: center; gap: 16rpx; padding: 16rpx 0; }
.divider { border-top: 1rpx solid var(--border); }
.out-meta { flex: 1; min-width: 0; }
.out-title { font-size: 26rpx; font-weight: 500; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.copy-btn { font-size: 22rpx; padding: 6rpx 18rpx; margin: 0; }
.empty { text-align: center; padding: 20rpx 0; }
</style>
