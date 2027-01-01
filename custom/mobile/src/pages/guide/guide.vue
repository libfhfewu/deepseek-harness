<template>
  <view :class="['shell page', themeCls]">
    <!-- 顶部说明卡 -->
    <view class="paper-card intro-card">
      <text class="intro-title">WuLi 移动协同工作台</text>
      <text class="intro-desc">
        通过安全的中继服务，将手机与你的电脑端 AI 助手连接。出门在外也能查资料、发任务、确认关键操作与接收生成产物。
      </text>
      <button class="btn-accent intro-btn" @click="goBind">前往账号与设置</button>
    </view>

    <!-- 3 步快速开始 -->
    <text class="group-title">快速开始（3 步）</text>
    <view class="group-card">
      <view v-for="(step, idx) in steps" :key="step.title" :class="['step-row', idx > 0 ? 'row-line' : '']">
        <text class="step-idx">{{ idx + 1 }}</text>
        <view class="row-main">
          <text class="row-name">{{ step.title }}</text>
          <text class="row-desc">{{ step.desc }}</text>
        </view>
      </view>
    </view>

    <!-- 核心功能速览 -->
    <text class="group-title">核心能力</text>
    <view class="group-card">
      <view v-for="(feat, idx) in features" :key="feat.title" :class="['feat-row', idx > 0 ? 'row-line' : '']">
        <view class="row-main">
          <text class="row-name">{{ feat.title }}</text>
          <text class="row-desc">{{ feat.desc }}</text>
        </view>
      </view>
    </view>

    <!-- 常见问题 -->
    <text class="group-title">常见问题</text>
    <view class="group-card">
      <view v-for="(item, idx) in faqs" :key="item.q" :class="['faq-item', idx > 0 ? 'row-line' : '']">
        <view class="row-between" @click="toggleFaq(idx)">
          <text class="faq-q">{{ item.q }}</text>
          <text class="faq-arrow">{{ openFaq === idx ? '−' : '+' }}</text>
        </view>
        <text v-if="openFaq === idx" class="faq-a">{{ item.a }}</text>
      </view>
    </view>

    <view class="footer-note">
      <text class="muted">WuLi Mobile · 版本 v0.2.0</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { getTheme, themeClass, type MobileTheme } from '../../utils/theme'

const steps = [
  { title: '登录统一账号，自动默认对接', desc: '打开小程序直接输入与网页版 / 桌面端相同的账号密码，即刻自动接入云端默认工作站，无需配对码或扫码。' },
  { title: '开启全能对话与 AI 创作', desc: '在「工作台 / 对话 / 创作」页直接发消息、选模型、AI 绘图、生成 AI 视频与语音配音，多端记录实时同步。' },
  { title: '管理多台设备、知识库与记忆', desc: '本地电脑登录同一账号后自动出现在「我的 → 工作区设备」中，可随时切换默认设备、重命名或管理权限。' },
]

const features = [
  { title: '智能对话与多模式协同', desc: '支持智能助理、知识检索、视频分镜与语音合成，内置草稿记忆、追问、收藏与重试。' },
  { title: '远程审批与安全把关', desc: '当电脑端需要执行高风险操作时，会实时推送确认卡片，你可以在手机上直接允许或拒绝。' },
  { title: '场景与指令中心', desc: '内置办公、研究、写作、研发、媒体、生活 6 大类模板，也支持自由新建并收藏专属指令。' },
  { title: '资料检索与长期记忆', desc: '支持保留检索历史与一键引用；长期记忆完全在本地可增删改，随时带入新对话。' },
  { title: '产出归档与预览', desc: '自动汇总文档、图片、音频与视频链接，支持按类型筛选、搜索和图片直览。' },
]

const faqs = [
  {
    q: '为什么提示“无法连接服务器”？',
    a: '请检查「我的」页中的中继地址是否以 https:// 或 http:// 开头且没有多余斜杠，并确认手机网络可访问该地址。微信小程序正式发布时需使用 HTTPS 合法域名。',
  },
  {
    q: '多台电脑或云端工作站怎么切换？',
    a: '云端工作站开机即默认自动对接；你在本地电脑登录同一账号后也会自动上线。点击「对话」页顶部设备名，或在「我的 → 工作区设备」里即可一键切换默认设备或重命名。',
  },
  {
    q: '电脑离线时发送的任务会丢失吗？',
    a: '不会。任务会先保存在中继队列中显示为「排队中」，等电脑重新上线后会自动领取执行并回传结果。',
  },
  {
    q: '我的自定义模板、记忆和收藏存在哪里？',
    a: '这些个性化配置保存在当前手机小程序的本地存储中，仅在你主动点击「引用到对话」并发送后才会随指令发往电脑端。',
  },
  {
    q: '如何切换深浅色主题？',
    a: '在「工作台」右上角点击「深色 / 浅色」，或在「我的」页的设置区域切换，系统会自动记住你的偏好。',
  },
]

const theme = ref<MobileTheme>('light')
const themeCls = computed(() => themeClass(theme.value))
const openFaq = ref<number>(0)

function toggleFaq(idx: number) {
  openFaq.value = openFaq.value === idx ? -1 : idx
}

function goBind() {
  uni.switchTab({ url: '/pages/bind/bind' })
}

onShow(() => {
  theme.value = getTheme()
})
</script>

<style scoped>
.page { padding: 24rpx 32rpx 48rpx; }
.intro-card { background: var(--accent-soft); box-shadow: none; margin-bottom: 28rpx; }
.intro-title { display: block; font-size: 34rpx; font-weight: 700; color: var(--text); margin-bottom: 10rpx; }
.intro-desc { display: block; font-size: 25rpx; color: var(--text-2); line-height: 1.6; }
.intro-btn { margin-top: 24rpx; }
.group-title { display: block; font-size: 24rpx; font-weight: 600; color: var(--muted); margin: 12rpx 8rpx 14rpx; }
.step-row { display: flex; align-items: flex-start; gap: 20rpx; padding: 24rpx 0; }
.feat-row { padding: 22rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.step-idx { width: 42rpx; height: 42rpx; line-height: 42rpx; text-align: center; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font-size: 23rpx; font-weight: 600; flex-shrink: 0; margin-top: 4rpx; }
.row-main { flex: 1; min-width: 0; }
.row-name { display: block; font-size: 28rpx; font-weight: 600; color: var(--text); margin-bottom: 6rpx; }
.row-desc { display: block; font-size: 24rpx; color: var(--text-2); line-height: 1.55; }
.faq-item { padding: 24rpx 0; }
.faq-q { flex: 1; font-size: 27rpx; font-weight: 500; color: var(--text); padding-right: 16rpx; }
.faq-arrow { font-size: 34rpx; color: var(--accent); font-weight: 500; line-height: 1; flex-shrink: 0; }
.faq-a { display: block; font-size: 24rpx; color: var(--text-2); line-height: 1.6; margin-top: 12rpx; }
.footer-note { text-align: center; margin-top: 24rpx; }
</style>
