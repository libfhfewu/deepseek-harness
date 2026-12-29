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
        :placeholder="activeTab === 'kb' ? '输入关键词检索电脑端资料…' : '搜索记忆标题或内容…'"
        confirm-type="search"
        @confirm="search"
      />
      <text v-if="query" class="clear-x" @click="query = ''">×</text>
      <button v-if="activeTab === 'kb'" class="search-btn" :disabled="searching" @click="search">
        {{ searching ? '检索中' : '搜索' }}
      </button>
      <button v-else class="search-btn" @click="openMemoryEditor()">新增</button>
    </view>

    <!-- 知识库 -->
    <template v-if="activeTab === 'kb'">
      <!-- 热门检索词与历史 -->
      <view v-if="searchHistory.length > 0" class="history-box">
        <view class="row-between mb10">
          <text class="muted">最近搜索</text>
          <text class="text-link" @click="clearHistory">清空</text>
        </view>
        <view class="tag-wrap">
          <text
            v-for="word in searchHistory"
            :key="word"
            class="hist-tag"
            @click="applySearchWord(word)"
          >
            {{ word }}
          </text>
        </view>
      </view>
      <view v-else class="history-box">
        <text class="muted block mb10">试试检索这些主题</text>
        <view class="tag-wrap">
          <text
            v-for="word in hotKeywords"
            :key="word"
            class="hist-tag"
            @click="applySearchWord(word)"
          >
            {{ word }}
          </text>
        </view>
      </view>

      <view class="row-between section-bar">
        <text class="muted">检索记录（{{ kbResults.length }}）</text>
        <text class="text-link" @click="load(true)">刷新</text>
      </view>
      <view v-if="kbResults.length === 0" class="paper-card empty">
        <text class="empty-title">{{ deviceBound ? '还没有相关检索记录' : '尚未绑定电脑' }}</text>
        <text class="muted block">
          {{ deviceBound ? '输入关键词点击搜索，电脑端会自动查找并返回匹配片段' : '绑定电脑后即可随时在手机上查笔记和文档' }}
        </text>
        <button v-if="!deviceBound" class="btn-accent empty-btn" @click="goBind">去绑定电脑</button>
      </view>

      <view v-for="item in kbResults" :key="item.taskId" class="paper-card" @click="openTask(item.taskId)">
        <view class="row-between mb10">
          <text :class="['state-pill', statusTone(item.status)]">{{ statusLabel(item.status) }}</text>
          <text class="muted">{{ formatRelativeTime(item.updatedAt || item.createdAt) }}</text>
        </view>
        <text class="item-title">{{ item.prompt }}</text>
        <text :class="['item-snippet', isExpanded(item.taskId) ? '' : 'clamp-3']">
          {{ item.resultText || '等待电脑端返回命中片段…' }}
        </text>
        <view class="card-foot" @click.stop>
          <text
            v-if="item.resultText && item.resultText.length > 90"
            class="text-link"
            @click="toggleExpand(item.taskId)"
          >
            {{ isExpanded(item.taskId) ? '收起' : '展开' }}
          </text>
          <view class="foot-right">
            <text v-if="item.resultText" class="text-link" @click="copyTextWithToast(item.resultText, '已复制片段')">复制</text>
            <text class="text-link" @click="quoteToChat(item.prompt)">引用到对话</text>
          </view>
        </view>
      </view>
    </template>

    <!-- 长期记忆 -->
    <template v-else>
      <scroll-view scroll-x class="cat-scroll">
        <view class="cat-inner">
          <text
            v-for="cat in memoryCategories"
            :key="cat.value"
            :class="['cat-pill', activeMemCat === cat.value ? 'cat-on' : '']"
            @click="activeMemCat = cat.value"
          >
            {{ cat.label }}
          </text>
        </view>
      </scroll-view>

      <view class="row-between section-bar">
        <text class="muted">共 {{ filteredMemories.length }} 条 · {{ deviceBound ? '支持云端同步' : '本地保存' }}</text>
        <view class="foot-right">
          <text v-if="deviceBound" class="text-link" @click="syncMemoriesFromCloud">{{ syncingMem ? '同步中…' : '云端同步' }}</text>
          <text class="text-link" @click="openMemoryEditor()">+ 新增</text>
        </view>
      </view>

      <view class="group-card">
        <view v-if="filteredMemories.length === 0" class="empty-row">
          <text class="muted">暂无该分类的记忆，点右上角「新增」记录你的偏好</text>
        </view>
        <view
          v-for="(mem, idx) in filteredMemories"
          :key="mem.id"
          :class="['mem-row', idx > 0 ? 'row-line' : '']"
        >
          <view class="row-between mb8">
            <text class="item-title no-margin">{{ mem.title }}</text>
            <text class="cat-badge">{{ memoryCategoryLabel(mem.category) }}</text>
          </view>
          <text class="item-snippet">{{ mem.text }}</text>
          <view class="mem-actions">
            <text class="text-link" @click="quoteMemory(mem)">引用到对话</text>
            <view class="foot-right">
              <text class="text-link" @click="openMemoryEditor(mem)">编辑</text>
              <text class="danger-link" @click="removeMemory(mem.id)">删除</text>
            </view>
          </view>
        </view>
      </view>
    </template>

    <!-- 记忆新增/编辑底部弹层 -->
    <view v-if="showEditor" class="modal-mask" @click="showEditor = false">
      <view class="modal-sheet" @click.stop>
        <view class="row-between mb10">
          <text class="modal-title">{{ editingId ? '编辑记忆' : '新增记忆' }}</text>
          <text class="muted" @click="showEditor = false">关闭</text>
        </view>

        <text class="form-label">分类</text>
        <view class="tag-wrap">
          <text
            v-for="cat in editableMemoryCats"
            :key="cat.value"
            :class="['hist-tag', formCategory === cat.value ? 'tag-on' : '']"
            @click="formCategory = cat.value"
          >
            {{ cat.label }}
          </text>
        </view>

        <text class="form-label">标题</text>
        <input v-model="formTitle" class="form-input" maxlength="30" placeholder="例如：周报输出格式" />

        <text class="form-label">内容</text>
        <textarea
          v-model="formText"
          class="form-textarea"
          maxlength="500"
          placeholder="记录你的习惯、背景信息或希望助手遵守的规则…"
        />

        <view class="modal-btns">
          <button class="btn-soft flex1" @click="showEditor = false">取消</button>
          <button class="btn-accent flex1" @click="submitMemory">保存</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import {
  createTask,
  deleteRemoteMemory,
  fetchTasks,
  getBoundDevice,
  isWorkspaceConnected,
  listRemoteMemories,
  upsertRemoteMemory,
  type MobileTask,
} from '../../api/relay'
import {
  copyTextWithToast,
  formatRelativeTime,
  statusLabel,
  statusTone,
} from '../../utils/format'
import {
  deleteMemory,
  getMemories,
  getSearchHistory,
  MEMORY_CATEGORIES,
  memoryCategoryLabel,
  pushSearchHistory,
  removeSearchHistory,
  saveMemory,
  type MemoryCategory,
  type MemoryItem,
} from '../../utils/storage'
import { ensureLoggedIn } from '../../utils/auth-guard'
import { getTheme, type MobileTheme } from '../../utils/theme'

const hotKeywords = ['会议纪要', '项目架构', '周报模板', '部署文档']

const theme = ref<MobileTheme>('light')
const activeTab = ref<'kb' | 'memory'>('kb')
const query = ref('')
const tasks = ref<MobileTask[]>([])
const searching = ref(false)
const deviceBound = ref(false)
const expandedIds = ref<string[]>([])

const searchHistory = ref<string[]>([])
const memories = ref<MemoryItem[]>([])
const memoryCategories = MEMORY_CATEGORIES
const editableMemoryCats = MEMORY_CATEGORIES.filter(
  (c): c is { value: MemoryCategory; label: string } => c.value !== 'all',
)
const activeMemCat = ref<MemoryCategory | 'all'>('all')

const showEditor = ref(false)
const syncingMem = ref(false)
const editingId = ref('')
const formTitle = ref('')
const formCategory = ref<MemoryCategory>('style')
const formText = ref('')

const kbResults = computed(() =>
  tasks.value.filter(
    (item) =>
      item.kind === 'kb_search' &&
      (!query.value.trim() || (item.prompt + item.resultText).toLowerCase().includes(query.value.trim().toLowerCase())),
  ),
)

const filteredMemories = computed(() => {
  const kw = query.value.trim().toLowerCase()
  return memories.value.filter((mem) => {
    const matchCat = activeMemCat.value === 'all' || mem.category === activeMemCat.value
    const matchKw = !kw || (mem.title + mem.text).toLowerCase().includes(kw)
    return matchCat && matchKw
  })
})

function isExpanded(taskId: string): boolean {
  return expandedIds.value.includes(taskId)
}

function toggleExpand(taskId: string) {
  expandedIds.value = isExpanded(taskId)
    ? expandedIds.value.filter((id) => id !== taskId)
    : [...expandedIds.value, taskId]
}

function goBind() {
  uni.switchTab({ url: '/pages/bind/bind' })
}

async function load(manual = false) {
  const connected = isWorkspaceConnected()
  deviceBound.value = connected
  searchHistory.value = getSearchHistory()
  memories.value = getMemories()
  if (!connected) {
    tasks.value = []
    if (manual) uni.showToast({ title: '请先登录统一账号', icon: 'none' })
    return
  }
  try {
    const res = await fetchTasks()
    tasks.value = res.items || []
    if (manual) uni.showToast({ title: '已刷新', icon: 'none' })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  }
}

function applySearchWord(word: string) {
  query.value = word
  void search()
}

function clearHistory() {
  searchHistory.value = removeSearchHistory()
  uni.showToast({ title: '已清空历史', icon: 'none' })
}

async function search() {
  if (activeTab.value === 'memory') return
  if (!isWorkspaceConnected()) {
    uni.showToast({ title: '请先登录统一账号后检索', icon: 'none' })
    goBind()
    return
  }
  const text = query.value.trim()
  if (!text) return
  searching.value = true
  try {
    await createTask({ deviceId: getBoundDevice()?.deviceId, kind: 'kb_search', prompt: text })
    searchHistory.value = pushSearchHistory(text)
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

function quoteMemory(mem: MemoryItem) {
  uni.setStorageSync('wuli_chat_preset', { kind: 'agent', prompt: `请参考我的偏好（${mem.title}：${mem.text}）来回答：` })
  uni.switchTab({ url: '/pages/index/index' })
}

function openTask(taskId: string) {
  uni.navigateTo({ url: `/pages/task/task?taskId=${encodeURIComponent(taskId)}` })
}

function openMemoryEditor(mem?: MemoryItem) {
  if (mem) {
    editingId.value = mem.id
    formTitle.value = mem.title
    formCategory.value = mem.category
    formText.value = mem.text
  } else {
    editingId.value = ''
    formTitle.value = ''
    formCategory.value = activeMemCat.value === 'all' ? 'style' : activeMemCat.value
    formText.value = ''
  }
  showEditor.value = true
}

async function syncMemoriesFromCloud() {
  if (!isWorkspaceConnected() || syncingMem.value) return
  syncingMem.value = true
  try {
    const res = await listRemoteMemories()
    const remoteItems = (res.items || []).filter((r) => !r.deleted)
    const localList = getMemories()
    const existingKeys = new Set(localList.map((m) => m.title))
    let pulled = 0
    for (const item of remoteItems) {
      if (!existingKeys.has(item.topicKey)) {
        saveMemory({ title: item.topicKey, category: 'context', text: item.content })
        pulled += 1
      }
    }
    memories.value = getMemories()
    uni.showToast({ title: pulled > 0 ? `已拉取 ${pulled} 条云端记忆` : '已是最新', icon: 'none' })
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' })
  } finally {
    syncingMem.value = false
  }
}

function submitMemory() {
  const title = formTitle.value.trim()
  const text = formText.value.trim()
  if (!title || !text) {
    uni.showToast({ title: '请填写标题和内容', icon: 'none' })
    return
  }
  memories.value = saveMemory({
    id: editingId.value || undefined,
    title,
    category: formCategory.value,
    text,
  })
  if (isWorkspaceConnected()) {
    void upsertRemoteMemory({ topicKey: title, category: formCategory.value, content: text }).catch(() => {
      // 离线或弱网时保留本地记录，下次同步再推
    })
  }
  showEditor.value = false
  uni.showToast({ title: editingId.value ? '已更新记忆' : '已新增记忆', icon: 'success' })
}

function removeMemory(id: string) {
  const target = memories.value.find((m) => m.id === id)
  uni.showModal({
    title: '删除记忆',
    content: '确认删除这条记忆吗？删除后无法恢复。',
    success: (res) => {
      if (res.confirm) {
        memories.value = deleteMemory(id)
        if (target && isWorkspaceConnected()) {
          void deleteRemoteMemory(target.title).catch(() => {
            // 离线时仅删除本地记录
          })
        }
        uni.showToast({ title: '已删除', icon: 'none' })
      }
    },
  })
}

onShow(() => {
  theme.value = getTheme()
  if (!ensureLoggedIn()) return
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
.segment { display: grid; grid-template-columns: 1fr 1fr; gap: 6rpx; padding: 6rpx; border-radius: 22rpx; background: var(--surface-muted); margin-bottom: 20rpx; }
.seg-btn { text-align: center; padding: 14rpx 0; border-radius: 18rpx; font-size: 26rpx; color: var(--text-2); }
.seg-on { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: var(--shadow); }
.search-bar { display: flex; align-items: center; gap: 12rpx; margin-bottom: 18rpx; }
.clear-x { color: var(--muted); font-size: 36rpx; padding: 0 6rpx; line-height: 1; }
.search-input { flex: 1; height: 78rpx; line-height: 78rpx; background: var(--surface); border-radius: 22rpx; padding: 0 26rpx; color: var(--text); font-size: 26rpx; box-shadow: var(--shadow); box-sizing: border-box; }
.search-btn { background: var(--accent); color: var(--accent-ink); font-weight: 500; border-radius: 22rpx; padding: 0 30rpx; font-size: 26rpx; margin: 0; border: none; line-height: 78rpx; height: 78rpx; flex-shrink: 0; }
.history-box { margin: 4rpx 4rpx 22rpx; }
.tag-wrap { display: flex; flex-wrap: wrap; gap: 12rpx; }
.hist-tag { padding: 8rpx 20rpx; border-radius: 999rpx; background: var(--surface); color: var(--text-2); font-size: 22rpx; box-shadow: var(--shadow); }
.tag-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; }
.cat-scroll { white-space: nowrap; margin-bottom: 16rpx; }
.cat-inner { display: inline-flex; gap: 12rpx; }
.cat-pill { padding: 8rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 23rpx; }
.cat-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; }
.section-bar { margin: 0 6rpx 16rpx; }
.mb8 { margin-bottom: 8rpx; }
.mb10 { margin-bottom: 10rpx; }
.block { display: block; }
.state-pill { font-size: 21rpx; padding: 4rpx 14rpx; border-radius: 999rpx; font-weight: 500; }
.state-pill.ok { background: var(--ok-soft); color: var(--ok); }
.state-pill.bad { background: var(--danger-soft); color: var(--danger); }
.state-pill.warn { background: var(--warn-soft); color: var(--warn); }
.state-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.cat-badge { font-size: 20rpx; color: var(--accent); background: var(--accent-soft); padding: 4rpx 14rpx; border-radius: 999rpx; }
.item-title { display: block; font-size: 29rpx; font-weight: 600; margin-bottom: 8rpx; color: var(--text); }
.no-margin { margin: 0; }
.item-snippet { display: block; font-size: 25rpx; color: var(--text-2); line-height: 1.6; }
.clamp-3 { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.card-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 16rpx; padding-top: 14rpx; border-top: 1rpx solid var(--line); }
.mem-actions { display: flex; justify-content: space-between; align-items: center; margin-top: 14rpx; }
.foot-right { display: flex; align-items: center; gap: 22rpx; margin-left: auto; }
.text-link { color: var(--accent); font-size: 24rpx; font-weight: 500; }
.danger-link { color: var(--danger); font-size: 24rpx; font-weight: 500; }
.mem-row { padding: 24rpx 0; }
.row-line { border-top: 1rpx solid var(--line); }
.empty { text-align: center; padding: 52rpx 28rpx; }
.empty-title { display: block; font-size: 30rpx; font-weight: 600; color: var(--text); margin-bottom: 10rpx; }
.empty-btn { margin-top: 24rpx; }
.empty-row { text-align: center; padding: 36rpx 0; }
.modal-btns { display: flex; gap: 16rpx; margin-top: 28rpx; }
.flex1 { flex: 1; margin: 0; }
</style>
