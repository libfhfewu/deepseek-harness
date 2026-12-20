<template>
  <view :class="['shell page', theme === 'dark' ? 'theme-dark' : '']">
    <!-- 搜索与新建 -->
    <view class="top-search">
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜索场景、任务或提示词…"
        confirm-type="search"
      />
      <text v-if="keyword" class="clear-x" @click="keyword = ''">×</text>
      <button class="create-btn" @click="openEditor()">+ 新建</button>
    </view>

    <!-- 分类筛选条 -->
    <scroll-view scroll-x class="cat-scroll">
      <view class="cat-inner">
        <text
          v-for="cat in categories"
          :key="cat.value"
          :class="['cat-pill', activeCat === cat.value ? 'cat-on' : '']"
          @click="activeCat = cat.value"
        >
          {{ cat.label }}
        </text>
      </view>
    </scroll-view>

    <view class="row-between section-bar">
      <text class="muted">共 {{ filtered.length }} 个场景模板</text>
      <text class="muted">收藏后将优先显示在对话页</text>
    </view>

    <view v-if="filtered.length === 0" class="paper-card empty-box">
      <text class="empty-title">没有找到匹配的模板</text>
      <text class="muted block">可以换个关键词，或者点右上角「+ 新建」创建你的专属指令</text>
      <button class="btn-accent empty-btn" @click="openEditor()">创建自定义指令</button>
    </view>

    <view v-for="tpl in filtered" :key="tpl.id" class="paper-card tpl-card">
      <view class="row-between mb8">
        <view class="badges">
          <text class="cat-badge">{{ templateCategoryLabel(tpl.category) }}</text>
          <text class="mode-badge">{{ kindLabel(tpl.kind) }}</text>
          <text v-if="tpl.isCustom" class="custom-badge">自定义</text>
        </view>
        <text
          :class="['fav-btn', isFav(tpl.id) ? 'fav-on' : '']"
          @click="onToggleFav(tpl.id)"
        >
          {{ isFav(tpl.id) ? '已收藏' : '收藏' }}
        </text>
      </view>

      <text class="tpl-title">{{ tpl.title }}</text>
      <text class="tpl-desc">{{ tpl.desc }}</text>
      <text class="tpl-prompt">{{ tpl.prompt }}</text>

      <view class="card-foot">
        <view class="foot-left">
          <template v-if="tpl.isCustom">
            <text class="text-link" @click="openEditor(tpl)">编辑</text>
            <text class="danger-link" @click="removeTemplate(tpl.id)">删除</text>
          </template>
          <text v-else class="text-link" @click="copyTextWithToast(tpl.prompt, '已复制提示词')">复制提示词</text>
        </view>
        <button class="use-btn" @click="useTemplate(tpl)">立即使用</button>
      </view>
    </view>

    <!-- 新建/编辑自定义指令弹层 -->
    <view v-if="showEditor" class="modal-mask" @click="showEditor = false">
      <view class="modal-sheet" @click.stop>
        <view class="row-between mb8">
          <text class="modal-title">{{ editingId ? '编辑自定义指令' : '新建自定义指令' }}</text>
          <text class="muted" @click="showEditor = false">关闭</text>
        </view>

        <text class="form-label">场景分类</text>
        <view class="tag-wrap">
          <text
            v-for="cat in editableCategories"
            :key="cat.value"
            :class="['opt-tag', formCategory === cat.value ? 'opt-on' : '']"
            @click="formCategory = cat.value"
          >
            {{ cat.label }}
          </text>
        </view>

        <text class="form-label">默认任务模式</text>
        <view class="tag-wrap">
          <text
            v-for="mode in modeOptions"
            :key="mode.value"
            :class="['opt-tag', formKind === mode.value ? 'opt-on' : '']"
            @click="formKind = mode.value"
          >
            {{ mode.label }}
          </text>
        </view>

        <text class="form-label">指令名称</text>
        <input v-model="formTitle" class="form-input" maxlength="24" placeholder="例如：小红书选题助手" />

        <text class="form-label">简短说明</text>
        <input v-model="formDesc" class="form-input" maxlength="40" placeholder="一句话描述这个指令适合做什么" />

        <text class="form-label">提示词内容</text>
        <textarea
          v-model="formPrompt"
          class="form-textarea"
          maxlength="1000"
          placeholder="填写发给助手的完整要求或框架…"
        />

        <view class="modal-btns">
          <button class="btn-soft flex1" @click="showEditor = false">取消</button>
          <button class="btn-accent flex1" @click="submitTemplate">保存</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import type { RelayTaskKind } from '../../api/relay'
import { copyTextWithToast, kindLabel } from '../../utils/format'
import {
  deleteCustomTemplate,
  getAllTemplates,
  getFavTemplateIds,
  saveCustomTemplate,
  TEMPLATE_CATEGORIES,
  templateCategoryLabel,
  toggleFavTemplate,
  type PromptTemplate,
  type TemplateCategory,
} from '../../utils/storage'
import { getTheme, type MobileTheme } from '../../utils/theme'

const categories = TEMPLATE_CATEGORIES
const editableCategories = TEMPLATE_CATEGORIES.filter(
  (c): c is { value: TemplateCategory; label: string } =>
    c.value !== 'all' && c.value !== 'fav' && c.value !== 'custom',
)
const modeOptions: Array<{ value: RelayTaskKind; label: string }> = [
  { value: 'agent', label: '智能助理' },
  { value: 'kb_search', label: '知识检索' },
  { value: 'canvas_create', label: '视频分镜' },
  { value: 'speech', label: '语音合成' },
]

const theme = ref<MobileTheme>('light')
const keyword = ref('')
const activeCat = ref<TemplateCategory | 'all' | 'fav' | 'custom'>('all')
const templates = ref<PromptTemplate[]>([])
const favIds = ref<string[]>([])

const showEditor = ref(false)
const editingId = ref('')
const formTitle = ref('')
const formDesc = ref('')
const formPrompt = ref('')
const formCategory = ref<TemplateCategory>('office')
const formKind = ref<RelayTaskKind>('agent')

function refresh() {
  templates.value = getAllTemplates()
  favIds.value = getFavTemplateIds()
}

function isFav(id: string): boolean {
  return favIds.value.includes(id)
}

function onToggleFav(id: string) {
  favIds.value = toggleFavTemplate(id)
  uni.showToast({ title: isFav(id) ? '已收藏' : '已取消收藏', icon: 'none' })
}

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return templates.value.filter((tpl) => {
    const matchCat =
      activeCat.value === 'all' ||
      (activeCat.value === 'fav' && favIds.value.includes(tpl.id)) ||
      (activeCat.value === 'custom' && Boolean(tpl.isCustom)) ||
      tpl.category === activeCat.value
    const matchKw = !kw || (tpl.title + tpl.desc + tpl.prompt).toLowerCase().includes(kw)
    return matchCat && matchKw
  })
})

function useTemplate(tpl: PromptTemplate) {
  uni.setStorageSync('wuli_chat_preset', { kind: tpl.kind, prompt: tpl.prompt })
  uni.switchTab({ url: '/pages/index/index' })
}

function openEditor(tpl?: PromptTemplate) {
  if (tpl) {
    editingId.value = tpl.id
    formTitle.value = tpl.title
    formDesc.value = tpl.desc
    formPrompt.value = tpl.prompt
    formCategory.value = tpl.category
    formKind.value = tpl.kind
  } else {
    editingId.value = ''
    formTitle.value = ''
    formDesc.value = ''
    formPrompt.value = ''
    formCategory.value =
      activeCat.value !== 'all' && activeCat.value !== 'fav' && activeCat.value !== 'custom'
        ? activeCat.value
        : 'office'
    formKind.value = 'agent'
  }
  showEditor.value = true
}

function submitTemplate() {
  const title = formTitle.value.trim()
  const prompt = formPrompt.value.trim()
  if (!title || !prompt) {
    uni.showToast({ title: '请填写名称与提示词内容', icon: 'none' })
    return
  }
  saveCustomTemplate({
    id: editingId.value || undefined,
    title,
    desc: formDesc.value.trim() || '个人自定义指令',
    prompt,
    category: formCategory.value,
    kind: formKind.value,
  })
  showEditor.value = false
  refresh()
  uni.showToast({ title: editingId.value ? '已更新模板' : '已创建模板', icon: 'success' })
}

function removeTemplate(id: string) {
  uni.showModal({
    title: '删除自定义模板',
    content: '确认删除该自定义指令吗？',
    success: (res) => {
      if (res.confirm) {
        deleteCustomTemplate(id)
        refresh()
        uni.showToast({ title: '已删除', icon: 'none' })
      }
    },
  })
}

onShow(() => {
  theme.value = getTheme()
  refresh()
})
</script>

<style scoped>
.page { padding: 24rpx 32rpx 48rpx; }
.top-search { display: flex; align-items: center; gap: 12rpx; margin-bottom: 18rpx; }
.search-input { flex: 1; height: 76rpx; line-height: 76rpx; background: var(--surface); border-radius: 22rpx; padding: 0 24rpx; font-size: 26rpx; color: var(--text); box-shadow: var(--shadow); box-sizing: border-box; }
.clear-x { color: var(--muted); font-size: 36rpx; padding: 0 6rpx; line-height: 1; }
.create-btn { height: 76rpx; line-height: 76rpx; padding: 0 26rpx; border-radius: 22rpx; background: var(--accent); color: var(--accent-ink); font-size: 25rpx; font-weight: 500; border: none; margin: 0; flex-shrink: 0; }
.cat-scroll { white-space: nowrap; margin-bottom: 16rpx; }
.cat-inner { display: inline-flex; gap: 12rpx; }
.cat-pill { padding: 10rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 23rpx; }
.cat-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; }
.section-bar { margin: 0 6rpx 16rpx; }
.mb8 { margin-bottom: 10rpx; }
.block { display: block; margin-top: 8rpx; }
.badges { display: flex; align-items: center; gap: 10rpx; flex-wrap: wrap; }
.cat-badge { font-size: 20rpx; font-weight: 600; color: var(--accent); background: var(--accent-soft); padding: 4rpx 14rpx; border-radius: 999rpx; }
.mode-badge { font-size: 20rpx; color: var(--text-2); background: var(--surface-muted); padding: 4rpx 14rpx; border-radius: 999rpx; }
.custom-badge { font-size: 20rpx; color: var(--warn); background: var(--warn-soft); padding: 4rpx 14rpx; border-radius: 999rpx; }
.fav-btn { font-size: 22rpx; color: var(--muted); font-weight: 500; padding: 4rpx 10rpx; }
.fav-on { color: var(--warn); font-weight: 600; }
.tpl-title { display: block; font-size: 30rpx; font-weight: 600; color: var(--text); margin-bottom: 6rpx; }
.tpl-desc { display: block; font-size: 24rpx; color: var(--text-2); margin-bottom: 12rpx; }
.tpl-prompt { display: block; font-size: 23rpx; color: var(--muted); line-height: 1.5; background: var(--surface-muted); padding: 16rpx 18rpx; border-radius: 16rpx; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.card-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 18rpx; }
.foot-left { display: flex; align-items: center; gap: 22rpx; }
.text-link { font-size: 24rpx; color: var(--accent); font-weight: 500; }
.danger-link { font-size: 24rpx; color: var(--danger); font-weight: 500; }
.use-btn { margin: 0; padding: 0 28rpx; height: 64rpx; line-height: 64rpx; border-radius: 999rpx; background: var(--accent); color: var(--accent-ink); font-size: 24rpx; font-weight: 500; border: none; }
.empty-box { text-align: center; padding: 56rpx 28rpx; }
.empty-title { display: block; font-size: 30rpx; font-weight: 600; color: var(--text); }
.empty-btn { margin-top: 24rpx; }
.tag-wrap { display: flex; flex-wrap: wrap; gap: 12rpx; }
.opt-tag { padding: 8rpx 20rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 22rpx; }
.opt-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; }
.modal-btns { display: flex; gap: 16rpx; margin-top: 28rpx; }
.flex1 { flex: 1; margin: 0; }
</style>
