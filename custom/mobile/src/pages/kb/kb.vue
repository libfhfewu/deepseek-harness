<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <view class="segment">
      <view :class="['seg-btn', activeTab === 'kb' ? 'seg-on' : '']" @click="activeTab = 'kb'">知识库</view>
      <view :class="['seg-btn', activeTab === 'memory' ? 'seg-on' : '']" @click="activeTab = 'memory'">长期记忆</view>
    </view>

    <view class="search-bar">
      <input
        v-model="query"
        class="search-input"
        :placeholder="activeTab === 'kb' ? '搜索文档与章节片段…' : '搜索个人偏好与规则…'"
        confirm-type="search"
        @confirm="search"
      />
      <text v-if="query" class="clear-x" @click="query = ''">×</text>
      <button v-if="activeTab === 'kb'" class="search-btn" :disabled="searching" @click="search">
        {{ searching ? '检索中' : '搜索' }}
      </button>
    </view>

    <template v-if="activeTab === 'kb'">
      <view class="row-between section-bar">
        <text class="muted">检索记录（{{ kbResults.length }}）</text>
        <text class="text-link" @click="load(true)">刷新</text>
      </view>
      <view v-if="kbResults.length === 0" class="paper-card empty">
        <text class="muted">{{ deviceBound ? '输入关键词，向已绑定电脑发起知识库检索' : '请先在「我的」页绑定电脑' }}</text>
      </view>
      <view v-for="item in kbResults" :key="item.taskId" class="paper-card" @click="openTask(item.taskId)">
        <view class="row-between mb10">
          <text class="small-tag">知识检索</text>
          <text class="muted">{{ item.status }}</text>
        </view>
        <text class="item-title">{{ item.prompt }}</text>
        <text class="item-snippet">{{ item.resultText || '等待电脑端返回命中片段…' }}</text>
        <view class="card-foot">
          <text class="text-link" @click.stop="quoteToChat(item.prompt)">引用到对话</text>
        </view>
      </view>
    </template>

    <template v-else>
      <view class="group-card">
        <view v-if="memories.length === 0" class="empty-row">
          <text class="muted">没有匹配的记忆条目</text>
        </view>
        <view v-for="(mem, idx) in memories" :key="mem.title" :class="['mem-row', idx > 0 ? 'row-line' : '']">
          <view class="row-between mb6">
            <text class="item-title no-margin">{{ mem.title }}</text>
            <text class="muted">{{ mem.tag }}</text>
          </view>
          <text class="item-snippet">{{ mem.text }}</text>
        </view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { createTask, fetchTasks, getBoundDevice, type MobileTask } from '../../api/relay'
import { getTheme, type MobileTheme } from '../../utils/theme'

const theme = ref<MobileTheme>('light')
const activeTab = ref<'kb' | 'memory'>('kb')
const query = ref('')
const tasks = ref<MobileTask[]>([])
const searching = ref(false)
const deviceBound = ref(false)

const defaultMemories = [
  { title: '开发环境偏好', text: 'Windows PowerShell 5.1，含中文的 .ps1 脚本使用 UTF-8 with BOM 编码。', tag: '长期' },
  { title: '交互语言习惯', text: '偏好简洁严谨的简体中文回复，专有名词与代码关键字保持英文。', tag: '长期' },
  { title: '工作台定位', text: '以个人效率与远程协同为核心，知识库、开发与自动化为主，媒体创作为子能力。', tag: '最新' },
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

async function load(manual = false) {
  const device = getBoundDevice()
  deviceBound.value = Boolean(device)
  if (!device) {
    tasks.value = []
    if (manual) uni.showToast({ title: '请先绑定电脑', icon: 'none' })
    return
  }
  try {
    const res = await fetchTasks(device.deviceId)
    tasks.value = res.items || []
    if (manual) uni.showToast({ title: '已刷新', icon: 'none' })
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
  searching.value = true
  try {
    await createTask({ deviceId: device.deviceId, kind: 'kb_search', prompt: text })
    query.value = ''
    uni.showToast({ title: '已发起检索', icon: 'success' })
    await load(false)
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    searching.value = false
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
.page { padding: 24rpx 32rpx 48rpx; }
.segment { display: grid; grid-template-columns: 1fr 1fr; gap: 6rpx; padding: 6rpx; border-radius: 22rpx; background: var(--surface-muted); margin-bottom: 22rpx; }
.seg-btn { text-align: center; padding: 14rpx 0; border-radius: 18rpx; font-size: 26rpx; color: var(--text-2); }
.seg-on { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: var(--shadow); }
.search-bar { display: flex; align-items: center; gap: 14rpx; margin-bottom: 20rpx; }
.clear-x { color: var(--muted); font-size: 36rpx; padding: 0 6rpx; line-height: 1; }
.section-bar { margin: 0 6rpx 16rpx; }
.search-input { flex: 1; height: 78rpx; line-height: 78rpx; background: var(--surface); border-radius: 22rpx; padding: 0 26rpx; color: var(--text); font-size: 26rpx; box-shadow: var(--shadow); box-sizing: border-box; }
.search-btn { background: var(--accent); color: var(--accent-ink); font-weight: 500; border-radius: 22rpx; padding: 0 32rpx; font-size: 26rpx; margin: 0; border: none; line-height: 78rpx; height: 78rpx; }
.mb6 { margin-bottom: 6rpx; }
.mb10 { margin-bottom: 10rpx; }
.small-tag { font-size: 21rpx; color: var(--accent); font-weight: 600; }
.item-title { display: block; font-size: 29rpx; font-weight: 600; margin-bottom: 8rpx; color: var(--text); }
.no-margin { margin: 0; }
.item-snippet { display: block; font-size: 25rpx; color: var(--text-2); line-height: 1.6; }
.card-foot { display: flex; justify-content: flex-end; margin-top: 16rpx; padding-top: 14rpx; border-top: 1rpx solid var(--line); }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; }
.mem-row { padding: 24rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.empty { text-align: center; padding: 56rpx 28rpx; }
.empty-row { text-align: center; padding: 36rpx 0; }
</style>
