<template>
  <view :class="['shell page', themeCls]">
    <!-- 顶部渐变资料头卡 -->
    <view class="kb-hero" :style="{ paddingTop: topPadPx + 'px' }">
      <text class="kb-hero-title">资料中心</text>
      <text class="kb-hero-sub">知识库文档 · 长期记忆 · 场景指令模板</text>
      <view class="segment">
        <view :class="['seg-btn', activeTab === 'kb' ? 'seg-on' : '']" @click="switchTab('kb')">知识库</view>
        <view :class="['seg-btn', activeTab === 'memory' ? 'seg-on' : '']" @click="switchTab('memory')">长期记忆</view>
        <view :class="['seg-btn', activeTab === 'templates' ? 'seg-on' : '']" @click="switchTab('templates')">模板库</view>
      </view>
    </view>

    <view class="kb-body">
      <view class="search-bar">
        <input
          v-model="query"
          class="search-input"
          :placeholder="activeTab === 'kb' ? '检索电脑端知识库…' : (activeTab === 'memory' ? '搜索记忆标题或内容…' : '搜索模板关键词…')"
          confirm-type="search"
          @confirm="search"
        />
        <text v-if="query" class="clear-x" @click="query = ''">×</text>
        <button v-if="activeTab === 'kb'" class="search-btn" hover-class="tap-fade" :disabled="searching" @click="search">
          {{ searching ? '检索中' : '搜索' }}
        </button>
        <button v-else-if="activeTab === 'memory'" class="search-btn" hover-class="tap-fade" @click="openMemoryEditor()">新增</button>
        <button v-else class="search-btn" hover-class="tap-fade" @click="goTemplates">管理</button>
      </view>

    <!-- 知识库 -->
    <template v-if="activeTab === 'kb'">
      <!-- 微信选文件上传入库卡片 -->
      <view class="upload-banner" hover-class="tap-fade" @click="uploadDocToKb">
        <view class="upload-icon">＋</view>
        <view class="upload-info">
          <text class="upload-title">上传微信文件到知识库</text>
          <text class="upload-desc">PDF / MD / TXT / DOCX / CSV · ≤10MB</text>
        </view>
        <text class="upload-arrow">›</text>
      </view>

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
        <text class="muted">记录（{{ kbResults.length }}）</text>
        <text class="text-link" @click="load(true)">刷新</text>
      </view>

      <view v-if="kbResults.length === 0" class="paper-card empty">
        <text class="empty-title">{{ deviceBound ? '还没有相关检索或入库记录' : '尚未连接工作区' }}</text>
        <text class="muted block">
          {{ deviceBound ? '输入关键词检索，或点击上方上传微信文件入库' : '登录同一账号后自动连通电脑端知识库' }}
        </text>
        <button v-if="!deviceBound" class="btn-accent empty-btn" @click="goBind">前往「我的」</button>
      </view>

      <view v-for="item in kbResults" :key="item.taskId" class="paper-card" @click="openTask(item.taskId)">
        <view class="row-between mb10">
          <view class="badge-row">
            <text class="kind-pill">{{ item.kind === 'kb_upload' ? '入库' : '检索' }}</text>
            <text :class="['state-pill', statusTone(item.status)]">{{ statusLabel(item.status) }}</text>
          </view>
          <text class="muted">{{ formatRelativeTime(item.updatedAt || item.createdAt) }}</text>
        </view>
        <text class="item-title">{{ item.prompt }}</text>
        <view v-if="item.resultText" class="snippet-wrap">
          <MdView v-if="isExpanded(item.taskId)" :content="item.resultText" />
          <text v-else class="item-snippet clamp-3">{{ stripMarkdown(item.resultText) }}</text>
        </view>
        <text v-else class="item-snippet">等待电脑端返回结果…</text>

        <view class="card-foot" @click.stop>
          <text
            v-if="item.resultText && item.resultText.length > 90"
            class="text-link"
            @click="toggleExpand(item.taskId)"
          >
            {{ isExpanded(item.taskId) ? '收起' : '展开' }}
          </text>
          <view class="foot-right">
            <text v-if="item.resultText" class="text-link" @click="copyTextWithToast(stripMarkdown(item.resultText), '已复制片段')">复制</text>
            <text class="text-link" @click="quoteToChat(item.prompt, item.resultText)">带到对话</text>
          </view>
        </view>
      </view>
    </template>

    <!-- 长期记忆 -->
    <template v-else-if="activeTab === 'memory'">
      <scroll-view scroll-x class="cat-scroll" :show-scrollbar="false">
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
        <text class="muted">共 {{ filteredMemories.length }} 条 · {{ syncingMem ? '正在双向同步…' : (deviceBound ? '已自动同步云端' : '本地保存') }}</text>
        <view class="foot-right">
          <text v-if="memories.length > 0" class="text-link" @click="exportMemories">导出</text>
          <text v-if="deviceBound" class="text-link" @click="syncMemoriesBothWays(true)">同步</text>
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
            <text class="text-link" @click="quoteMemory(mem)">带到对话</text>
            <view class="foot-right">
              <text class="text-link" @click="openMemoryEditor(mem)">编辑</text>
              <text class="danger-link" @click="removeMemory(mem.id)">删除</text>
            </view>
          </view>
        </view>
      </view>
    </template>

    <!-- 模板库（3 合 1 直达） -->
    <template v-else>
      <view class="row-between section-bar">
        <text class="muted">共 {{ filteredTemplates.length }} 个即用模板</text>
        <text class="text-link" @click="goTemplates">新建与管理 ›</text>
      </view>
      <view v-for="tpl in filteredTemplates" :key="tpl.id" class="paper-card" hover-class="tap-fade" @click="useKbTemplate(tpl)">
        <view class="row-between mb8">
          <view class="badge-row">
            <text class="kind-pill">{{ templateCategoryLabel(tpl.category) }}</text>
            <text class="cat-badge">{{ kindLabel(tpl.kind) }}</text>
            <text v-if="getTplVars(tpl.prompt).length > 0" class="var-pill">填空</text>
          </view>
          <text class="text-link">{{ getTplVars(tpl.prompt).length > 0 ? '填空使用 ›' : '使用 ›' }}</text>
        </view>
        <text class="item-title">{{ tpl.title }}</text>
        <text class="item-snippet">{{ tpl.desc }}</text>
      </view>
    </template>
    </view>

    <!-- 模板 {变量} 填空底部弹层（资料中心直填，不用跳转） -->
    <view v-if="showVarSheet && varTarget" class="modal-mask" @click="showVarSheet = false">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
        <view class="row-between mb10">
          <text class="modal-title">{{ varTarget.title }}</text>
          <text class="muted" @click="showVarSheet = false">关闭</text>
        </view>
        <text class="muted block">填写后自动组装提示词并进入对话页。</text>
        <view v-for="name in varNames" :key="name">
          <text class="form-label">{{ name }}</text>
          <input v-model="varValues[name]" class="form-input" :placeholder="`请输入${name}`" />
        </view>
        <view class="modal-btns">
          <button class="btn-soft flex1" @click="useRawTemplate">直接带原模板</button>
          <button class="btn-accent flex1" @click="confirmTemplateVars">填入并使用</button>
        </view>
      </view>
    </view>

    <!-- 记忆新增/编辑底部弹层 -->
    <view v-if="showEditor" class="modal-mask" @click="showEditor = false">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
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
import { computed, reactive, ref } from 'vue'
import {
  createTask,
  deleteRemoteMemory,
  fetchTasks,
  getBoundDevice,
  isWorkspaceConnected,
  listRemoteMemories,
  uploadFileBase64,
  upsertRemoteMemory,
  type MobileTask,
} from '../../api/relay'
import MdView from '../../components/MdView.vue'
import { ensureLoggedIn } from '../../utils/auth-guard'
import { exportMemoriesToMarkdown } from '../../utils/chat'
import { extractTemplateVars, fillTemplateVars } from '../../utils/diff'
import {
  copyTextWithToast,
  formatRelativeTime,
  kindLabel,
  statusLabel,
  statusTone,
} from '../../utils/format'
import { stripMarkdown } from '../../utils/markdown'
import { getHeaderTopPaddingPx } from '../../utils/safe-area'
import {
  deleteMemory,
  getAllTemplates,
  getMemories,
  getSearchHistory,
  MEMORY_CATEGORIES,
  memoryCategoryLabel,
  pushSearchHistory,
  removeSearchHistory,
  saveMemory,
  templateCategoryLabel,
  type MemoryCategory,
  type MemoryItem,
  type PromptTemplate,
} from '../../utils/storage'
import { getTheme, themeClass, type MobileTheme } from '../../utils/theme'

const hotKeywords = ['会议纪要', '项目架构', '周报模板', '部署文档']

const theme = ref<MobileTheme>('light')
const themeCls = computed(() => themeClass(theme.value))
const topPadPx = ref(18)

function measureSafeTop() {
  topPadPx.value = getHeaderTopPaddingPx(18)
}

const showVarSheet = ref(false)
const varTarget = ref<PromptTemplate | null>(null)
const varNames = ref<string[]>([])
const varValues = reactive<Record<string, string>>({})

function getTplVars(text: string): string[] {
  return extractTemplateVars(text)
}
const activeTab = ref<'kb' | 'memory' | 'templates'>('kb')
const query = ref('')
const tasks = ref<MobileTask[]>([])
const allTemplates = ref<PromptTemplate[]>([])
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
      (item.kind === 'kb_search' || item.kind === 'kb_upload') &&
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

const filteredTemplates = computed(() => {
  const kw = query.value.trim().toLowerCase()
  if (!kw) return allTemplates.value
  return allTemplates.value.filter((t) => (t.title + t.desc + t.prompt).toLowerCase().includes(kw))
})

function switchTab(tab: 'kb' | 'memory' | 'templates') {
  activeTab.value = tab
  if (tab === 'memory') void syncMemoriesBothWays(false)
  if (tab === 'templates') allTemplates.value = getAllTemplates()
}

function goTemplates() {
  uni.navigateTo({ url: '/pages/templates/templates' })
}

function useKbTemplate(tpl: PromptTemplate) {
  const vars = extractTemplateVars(tpl.prompt)
  if (vars.length > 0) {
    varTarget.value = tpl
    varNames.value = vars
    for (const k of Object.keys(varValues)) delete varValues[k]
    for (const v of vars) varValues[v] = ''
    showVarSheet.value = true
    return
  }
  uni.setStorageSync('wuli_chat_preset', { kind: tpl.kind, prompt: tpl.prompt })
  uni.switchTab({ url: '/pages/index/index' })
}

function useRawTemplate() {
  if (!varTarget.value) return
  const tpl = varTarget.value
  showVarSheet.value = false
  uni.setStorageSync('wuli_chat_preset', { kind: tpl.kind, prompt: tpl.prompt })
  uni.switchTab({ url: '/pages/index/index' })
}

function confirmTemplateVars() {
  if (!varTarget.value) return
  const tpl = varTarget.value
  const filled = fillTemplateVars(tpl.prompt, varValues)
  showVarSheet.value = false
  uni.setStorageSync('wuli_chat_preset', { kind: tpl.kind, prompt: filled })
  uni.switchTab({ url: '/pages/index/index' })
}

function exportMemories() {
  const md = exportMemoriesToMarkdown(memories.value)
  copyTextWithToast(md, '已复制记忆备份')
}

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

function readLocalFileAsBase64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // #ifdef MP-WEIXIN
    const fs = uni.getFileSystemManager()
    fs.readFile({
      filePath,
      encoding: 'base64',
      success: (res) => resolve(String(res.data || '')),
      fail: (err) => reject(new Error(err.errMsg || '读取文件失败')),
    })
    // #endif
    // #ifndef MP-WEIXIN
    reject(new Error('请在微信小程序内上传聊天文件'))
    // #endif
  })
}

function uploadDocToKb() {
  if (!isWorkspaceConnected()) {
    uni.showToast({ title: '请先登录统一账号', icon: 'none' })
    return
  }
  // #ifdef MP-WEIXIN
  const wxApi = (globalThis as { wx?: { chooseMessageFile?: Function } }).wx
  if (!wxApi?.chooseMessageFile) {
    uni.showToast({ title: '当前微信版本不支持选文件', icon: 'none' })
    return
  }
  wxApi.chooseMessageFile({
    count: 1,
    type: 'file',
    extension: ['pdf', 'txt', 'md', 'docx', 'csv', 'json'],
    success: async (res: { tempFiles?: Array<{ path: string; name: string; size: number }> }) => {
      const file = res.tempFiles?.[0]
      if (!file) return
      if (file.size > 10 * 1024 * 1024) {
        uni.showToast({ title: '文件不能超过 10MB', icon: 'none' })
        return
      }
      uni.showLoading({ title: '上传入库中…' })
      try {
        const base64 = await readLocalFileAsBase64(file.path)
        const uploaded = await uploadFileBase64({
          filename: file.name,
          mime: 'application/octet-stream',
          base64,
        })
        await createTask({
          deviceId: getBoundDevice()?.deviceId,
          kind: 'kb_upload',
          prompt: `将文件「${uploaded.filename}」同步入库到知识库`,
          payload: {
            fileId: uploaded.fileId,
            filename: uploaded.filename,
            signedPath: uploaded.signedPath,
          },
        })
        uni.showToast({ title: '已提交入库', icon: 'success' })
        await load(false)
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
  // #endif
  // #ifndef MP-WEIXIN
  uni.showToast({ title: '请在微信小程序内选择微信聊天文件上传', icon: 'none' })
  // #endif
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
    if (manual) uni.showToast({ title: (err as Error).message, icon: 'none' })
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

function quoteToChat(promptTitle: string, snippet?: string) {
  const excerpt = snippet ? stripMarkdown(snippet).slice(0, 220) : ''
  const nextPrompt = excerpt
    ? `参考资料「${promptTitle}」摘录：\n${excerpt}\n\n请基于以上内容帮我总结核心要点：`
    : `基于「${promptTitle}」继续总结重点`
  uni.setStorageSync('wuli_chat_preset', { kind: 'agent', prompt: nextPrompt })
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

/** 双向合并本地与云端记忆：按标题(topicKey)比对时间戳，较新的一侧胜出。 */
async function syncMemoriesBothWays(manual = false) {
  if (!isWorkspaceConnected() || syncingMem.value) return
  syncingMem.value = true
  try {
    const res = await listRemoteMemories()
    const remoteItems = (res.items || []).filter((r) => !r.deleted)
    const remoteMap = new Map(remoteItems.map((r) => [r.topicKey, r]))
    const localList = getMemories()
    const localMap = new Map(localList.map((m) => [m.title, m]))
    let pulled = 0
    let pushed = 0

    for (const remote of remoteItems) {
      const local = localMap.get(remote.topicKey)
      if (!local || remote.updatedAt > local.updatedAt) {
        saveMemory({
          id: local?.id,
          title: remote.topicKey,
          category: (['style', 'office', 'project', 'rule'].includes(remote.category) ? remote.category : 'project') as MemoryCategory,
          text: remote.content,
        })
        pulled += 1
      }
    }

    for (const local of localList) {
      const remote = remoteMap.get(local.title)
      if (!remote || local.updatedAt > remote.updatedAt) {
        await upsertRemoteMemory({
          topicKey: local.title,
          category: local.category,
          content: local.text,
        })
        pushed += 1
      }
    }

    memories.value = getMemories()
    if (manual) {
      const msg = pulled || pushed ? `已拉取 ${pulled} 条 · 推送 ${pushed} 条` : '已是最新'
      uni.showToast({ title: msg, icon: 'none' })
    }
  } catch (err) {
    if (manual) uni.showToast({ title: (err as Error).message, icon: 'none' })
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
      // 离线保留本地记录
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
            // 离线仅删除本地记录
          })
        }
        uni.showToast({ title: '已删除', icon: 'none' })
      }
    },
  })
}

onShow(() => {
  measureSafeTop()
  theme.value = getTheme()
  if (!ensureLoggedIn()) return
  const wanted = uni.getStorageSync('wuli_docs_tab')
  if (wanted === 'kb' || wanted === 'memory' || wanted === 'templates') {
    activeTab.value = wanted
    uni.removeStorageSync('wuli_docs_tab')
  }
  allTemplates.value = getAllTemplates()
  void load()
  if (activeTab.value === 'memory') void syncMemoriesBothWays(false)
})
</script>

<style scoped>
.page { padding: 0 0 calc(56rpx + var(--window-bottom, 0px)); }
.kb-hero { background: var(--hero-grad); padding: 26rpx 28rpx 22rpx; border-radius: 0 0 36rpx 36rpx; color: #FFFFFF; }
.kb-hero-title { display: block; font-size: 38rpx; font-weight: 800; }
.kb-hero-sub { display: block; font-size: 22rpx; opacity: 0.84; margin: 6rpx 0 20rpx; }
.segment { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6rpx; padding: 6rpx; border-radius: 22rpx; background: rgba(0, 0, 0, 0.18); }
.seg-btn { text-align: center; padding: 13rpx 0; border-radius: 17rpx; font-size: 25rpx; color: rgba(255, 255, 255, 0.88); font-weight: 500; }
.seg-on { background: #FFFFFF; color: var(--accent); font-weight: 700; box-shadow: 0 4rpx 14rpx rgba(0, 0, 0, 0.12); }
.kb-body { padding: 22rpx 28rpx 0; }
.search-bar { display: flex; align-items: center; gap: 12rpx; margin-bottom: 18rpx; }
.clear-x { color: var(--muted); font-size: 36rpx; padding: 0 6rpx; line-height: 1; }
.search-input { flex: 1; height: 80rpx; line-height: 80rpx; background: var(--surface); border-radius: 22rpx; padding: 0 26rpx; color: var(--text); font-size: 26rpx; box-shadow: var(--shadow-xs); border: 1rpx solid var(--line); box-sizing: border-box; }
.search-btn { background: linear-gradient(135deg, var(--accent), var(--accent-2)); color: var(--accent-ink); font-weight: 600; border-radius: 22rpx; padding: 0 30rpx; font-size: 26rpx; margin: 0; border: none; line-height: 80rpx; height: 80rpx; flex-shrink: 0; }
.search-btn::after { border: none; }

.upload-banner {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 22rpx 24rpx;
  border-radius: 26rpx;
  background: var(--accent-soft);
  border: 1rpx solid rgba(27, 77, 67, 0.14);
  margin-bottom: 20rpx;
}
.upload-icon {
  width: 60rpx; height: 60rpx;
  border-radius: 18rpx;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 34rpx;
  font-weight: 600;
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
}
.upload-info { flex: 1; min-width: 0; }
.upload-title { display: block; font-size: 27rpx; font-weight: 600; color: var(--accent); }
.upload-desc { display: block; font-size: 21rpx; color: var(--text-2); margin-top: 4rpx; }
.upload-arrow { font-size: 34rpx; color: var(--accent); }

.history-box { margin: 4rpx 4rpx 22rpx; }
.tag-wrap { display: flex; flex-wrap: wrap; gap: 12rpx; }
.hist-tag { padding: 8rpx 20rpx; border-radius: 999rpx; background: var(--surface); color: var(--text-2); font-size: 22rpx; border: 1rpx solid var(--line); }
.tag-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; border-color: transparent; }
.cat-scroll { white-space: nowrap; margin-bottom: 16rpx; }
.cat-inner { display: inline-flex; gap: 12rpx; }
.cat-pill { padding: 8rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 23rpx; }
.cat-on { background: var(--accent); color: var(--accent-ink); font-weight: 600; }
.section-bar { margin: 0 6rpx 16rpx; }
.mb8 { margin-bottom: 8rpx; }
.mb10 { margin-bottom: 10rpx; }
.block { display: block; }
.badge-row { display: flex; align-items: center; gap: 10rpx; }
.kind-pill { font-size: 20rpx; padding: 4rpx 14rpx; border-radius: 999rpx; background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.state-pill { font-size: 20rpx; padding: 4rpx 14rpx; border-radius: 999rpx; font-weight: 500; }
.state-pill.ok { background: var(--ok-soft); color: var(--ok); }
.state-pill.bad { background: var(--danger-soft); color: var(--danger); }
.state-pill.warn { background: var(--warn-soft); color: var(--warn); }
.state-pill.neutral { background: var(--surface-muted); color: var(--text-2); }
.cat-badge { font-size: 20rpx; color: var(--accent); background: var(--accent-soft); padding: 4rpx 14rpx; border-radius: 999rpx; }
.var-pill { font-size: 20rpx; color: var(--ok); background: var(--ok-soft); padding: 4rpx 12rpx; border-radius: 999rpx; font-weight: 600; }
.item-title { display: block; font-size: 29rpx; font-weight: 600; margin-bottom: 8rpx; color: var(--text); }
.no-margin { margin: 0; }
.snippet-wrap { margin-top: 6rpx; }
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
