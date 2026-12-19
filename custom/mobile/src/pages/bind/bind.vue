<template>
  <view class="page">
    <view v-if="bound" class="card hero-card">
      <view class="row">
        <view>
          <text class="device-name">{{ bound.name }}</text>
          <text class="muted block">{{ bound.deviceId }} · {{ bound.platform }}</text>
        </view>
        <text class="ok-badge">已绑定</text>
      </view>
      <view class="caps">
        <text v-for="cap in bound.capabilities" :key="cap" class="cap">{{ cap }}</text>
      </view>
      <button class="btn-danger" @click="unbind">解除绑定</button>
    </view>

    <view class="card">
      <view class="row mb16">
        <text class="section-title">绑定新电脑</text>
        <text class="scan-btn" @click="scanPairCode">📷 扫一扫</text>
      </view>
      <text class="muted block">在电脑端 `/bridge-api/pair` 获取 6 位配对码后填入：</text>
      <input
        v-model="pairCode"
        class="input code-input"
        type="number"
        maxlength="6"
        placeholder="输入 6 位配对码"
      />
      <button class="btn-primary" :disabled="binding" @click="bindDevice">
        {{ binding ? '绑定中…' : '立即配对绑定' }}
      </button>
    </view>

    <view class="card">
      <text class="section-title">云端中继地址（Relay）</text>
      <input
        v-model="relayUrl"
        class="input"
        placeholder="例如：https://ai.example.com/relay"
      />
      <button class="btn-ghost" @click="saveUrl">保存地址</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import {
  claimPairCode,
  getBoundDevice,
  getRelayUrl,
  setBoundDevice,
  setRelayUrl,
  type MobileDevice,
} from '../../api/relay'

const relayUrl = ref('')
const pairCode = ref('')
const binding = ref(false)
const bound = ref<MobileDevice | null>(null)

function saveUrl() {
  setRelayUrl(relayUrl.value)
  uni.showToast({ title: '已保存地址', icon: 'success' })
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
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    binding.value = false
  }
}

function unbind() {
  setBoundDevice(null)
  bound.value = null
  uni.showToast({ title: '已解绑', icon: 'none' })
}

onShow(() => {
  relayUrl.value = getRelayUrl()
  bound.value = getBoundDevice()
})
</script>

<style scoped>
.page { padding: 24rpx; }
.row { display: flex; justify-content: space-between; align-items: center; }
.mb16 { margin-bottom: 16rpx; }
.hero-card { background: linear-gradient(145deg, rgba(79,214,184,0.14), #15171d); }
.ok-badge { background: rgba(126,231,164,0.14); color: #7ee7a4; padding: 6rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; font-weight: 600; }
.scan-btn { background: rgba(79,214,184,0.14); color: #4fd6b8; padding: 8rpx 20rpx; border-radius: 999rpx; font-size: 24rpx; }
.section-title { font-size: 30rpx; font-weight: 600; display: block; margin-bottom: 12rpx; }
.block { display: block; margin: 8rpx 0 16rpx; }
.input { background: #090b0f; border: 1rpx solid rgba(255,255,255,0.1); border-radius: 16rpx; padding: 18rpx; margin-bottom: 18rpx; color: #edf1f7; }
.code-input { letter-spacing: 6rpx; }
.device-name { font-size: 32rpx; font-weight: 600; display: block; }
.caps { display: flex; flex-wrap: wrap; gap: 12rpx; margin: 18rpx 0; }
.cap { background: #191d27; border: 1rpx solid rgba(255,255,255,0.08); color: #edf1f7; padding: 6rpx 16rpx; border-radius: 999rpx; font-size: 22rpx; }
</style>
