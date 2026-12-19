<template>
  <view class="page">
    <view class="card">
      <text class="section-title">云端中继地址（Relay）</text>
      <input
        v-model="relayUrl"
        class="input"
        placeholder="例如：https://ai.example.com/relay"
      />
      <button class="btn-ghost" @click="saveUrl">保存地址</button>
    </view>

    <view class="card">
      <text class="section-title">绑定本地电脑</text>
      <text class="muted block">在电脑端 WuLi 设置或 `/bridge-api/pair` 获取 6 位配对码后填入：</text>
      <input
        v-model="pairCode"
        class="input"
        type="number"
        maxlength="6"
        placeholder="输入 6 位配对码"
      />
      <button class="btn-primary" :disabled="binding" @click="bindDevice">
        {{ binding ? '绑定中…' : '立即绑定设备' }}
      </button>
    </view>

    <view v-if="bound" class="card">
      <text class="section-title">当前已绑定设备</text>
      <text class="device-name">{{ bound.name }}</text>
      <text class="muted block">设备 ID：{{ bound.deviceId }} · 平台：{{ bound.platform }}</text>
      <view class="caps">
        <text v-for="cap in bound.capabilities" :key="cap" class="cap">{{ cap }}</text>
      </view>
      <button class="btn-danger" @click="unbind">解除绑定</button>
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
.section-title { font-size: 30rpx; font-weight: 600; display: block; margin-bottom: 16rpx; }
.block { display: block; margin-bottom: 16rpx; }
.input { background: #101218; border: 1px solid #2a2f39; border-radius: 14rpx; padding: 18rpx; margin-bottom: 18rpx; color: #e9edf5; }
.device-name { font-size: 32rpx; font-weight: 600; display: block; }
.caps { display: flex; flex-wrap: wrap; gap: 12rpx; margin: 18rpx 0; }
.cap { background: rgba(79, 214, 184, 0.14); color: #4fd6b8; padding: 6rpx 16rpx; border-radius: 999rpx; font-size: 22rpx; }
</style>
