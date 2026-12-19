<template>
  <view :class="['shell page', theme === 'light' ? 'theme-light' : '']">
    <!-- 顶部分段切换 -->
    <view class="segment">
      <view :class="['seg-btn', activeTab === 'kb' ? 'seg-on' : '']" @click="activeTab = 'kb'">知识库文档</view>
      <view :class="['seg-btn', activeTab === 'memory' ? 'seg-on' : '']" @click="activeTab = 'memory'">跨会话记忆</view>
    </view>

    <!-- 搜索栏 -->
    <view class="search-bar">
      <input
        v-model="query"
        class="search-input"
        :placeholder="activeTab === 'kb' ? '搜索本地知识库与片段…' : '搜索个人偏好与规则…'"
        confirm-type="search"
        @confirm="search"
      />
      <button class="search-btn" @click="search">检索</button>
    </view>

    <!-- 知识库检索记录 -->
    <template v-if="activeTab === 'kb'">
      <view v-if="kbResults.length === 0" class="glass-card empty">
        <text class="muted">输入关键词后将向已绑定电脑发起知识库混合检索。</text>
      </view>
      <view v-for="item in kbResults" :key="item.taskId" class="glass-card" @click="openTask(item.taskId)">
        <view class="row-between mb12">
          <text class="badge sky">知识库</text>
          <text class="muted">{{ item.status }}</text>
        </view>
        <text class="item-title">{{ item.prompt }}</text>
        <text class="item-snippet">{{ item.resultText || '等待电脑端返回命中片段…' }}</text>
        <view class="card-foot">
          <text class="accent-link" @click.stop="quoteToChat(item.prompt)">引用到对话 ›</text>
        </view>
      </view>
    </template>

    <!-- 跨会话记忆 -->
    <template v-else>
      <view v-if="memories.length === 0" class="glass-card empty">
        <text class="muted">暂无匹配的长期记忆记录。</text>
      </view>
      <view v-for="mem in memories" :key="mem.title" class="glass-card">
        <view class="row-between mb12">
          <text class="mem-title">{{ mem.title }}</text>
          <text class="badge indigo">{{ mem.tag }}</text>
        </view>
        <text class="item-snippet">{{ mem.text }}</text>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { createTask, fetchTasks, getBoundDevice, type MobileTask } from '../../api/relay'
import { getTheme, type MobileTheme } from '../../utils/theme'

const theme = ref<MobileTheme>('dark')
const activeTab = ref<'kb' | 'memory'>('kb')
const query = ref('')
const tasks = ref<MobileTask[]>([])

const defaultMemories = [
  { title: '开发环境偏好', text: 'Windows PowerShell 5.1，含中文的 .ps1 脚本必须使用 UTF-8 with BOM 编码。', tag: '长期' },
  { title: '交互语言习惯', text: '回复偏好简洁严谨的简体中文，品牌名与代码关键字保留英文原样。', tag: '长期' },
  { title: '产品核心定位', text: '以个人 AI 工作台为主体，知识库、开发与自动化为核心，媒体创作为子能力。', tag: '最新' },
]

const kbResults = computed(() =>
  tasks.value.filter(
    (item) =>
      item.kind === 'kb_search' &&
      (!query.value.trim() || (item.prompt + item.resultText).toLowerCase().includes(query.value.trim().toLowerCase())),
  ),
)

const memories = computed(() =>
  defaultMemories.filter(
    (mem) => !query.value.trim() || (mem.title + mem.text).toLowerCase().includes(query.value.trim().toLowerCase()),
  ),
)

async function load() {
  const device = getBoundDevice()
  if (!device) {
    tasks.value = []
    return
  }
  try {
    const res = await fetchTasks(device.deviceId)
    tasks.value = res.items || []
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

async function search() {
  if (activeTab.value === 'memory') return
  const device = getBoundDevice()
  if (!device) {
    uni.switchTab({ url: '/pages/bind/bind' })
    return
  }
  const text = query.value.trim()
  if (!text) return
  try {
    await createTask({ deviceId: device.deviceId, kind: 'kb_search', prompt: text })
    query.value = ''
    uni.showToast({ title: '已发起检索', icon: 'success' })
    await load()
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function quoteToChat(text: string) {
  uni.setStorageSync('wuli_chat_preset', { kind: 'agent', prompt: `基于「${text}」继续总结重点` })
  uni.switchTab({ url: '/pages/index/index' })
}

function openTask(taskId: string) {
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
}

onShow(() => {
  theme.value = getTheme()
  const wanted = uni.getStorageSync('wuli_docs_tab')
  if (wanted === 'kb' || wanted === 'memory') {
    activeTab.value = wanted
    uni.removeStorageSync('wuli_docs_tab')
  }
  void load()
})
</script>

<style scoped>
.page { padding: 24rpx 28rpx 40rpx; }
.segment { display: grid; grid-template-columns: 1fr 1fr; gap: 8rpx; padding: 8rpx; border-radius: 26rpx; background: var(--surface); border: 1rpx solid var(--border); margin-bottom: 20rpx; }
.seg-btn { text-align: center; padding: 16rpx 0; border-radius: 20rpx; font-size: 26rpx; color: var(--muted); font-weight: 500; }
.seg-on { background: var(--accent); color: var(--accent-ink); font-weight: 600; }
.search-bar { display: flex; gap: 14rpx; margin-bottom: 24rpx; }
.search-input { flex: 1; background: var(--surface); border: 1rpx solid var(--border); border-radius: 999rpx; padding: 18rpx 28rpx; color: var(--text); font-size: 26rpx; }
.search-btn { background: var(--accent); color: var(--accent-ink); font-weight: 600; border-radius: 999rpx; padding: 0 32rpx; font-size: 26rpx; margin: 0; border: none; }
.mb12 { margin-bottom: 12rpx; }
.badge { padding: 6rpx 16rpx; border-radius: 999rpx; font-size: 22rpx; font-weight: 500; }
.badge.sky { background: var(--sky-soft); color: var(--sky); }
.badge.indigo { background: var(--indigo-soft); color: var(--indigo); }
.item-title { display: block; font-size: 30rpx; font-weight: 600; margin-bottom: 8rpx; }
.mem-title { font-size: 28rpx; font-weight: 600; color: var(--indigo); }
.item-snippet { display: block; font-size: 26rpx; color: var(--text-2); line-height: 1.55; }
.card-foot { display: flex; justify-content: flex-end; margin-top: 16rpx; padding-top: 14rpx; border-top: 1rpx solid var(--border); }
.accent-link { color: var(--accent); font-size: 24rpx; font-weight: 500; }
.empty { text-align: center; padding: 48rpx 28rpx; }
</style>
