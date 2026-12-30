<template>
  <view :class="['shell page', themeCls]">
    <!-- 搜索与新建 -->
    <view class="top-search">
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜索场景、任务或提示词…"
        confirm-type="search"
      />
      <text v-if="keyword" class="clear-x" @click="keyword = ''">×</text>
      <button class="create-btn" hover-class="tap-fade" @click="openEditor()">+ 新建</button>
    </view>

    <!-- 分类筛选条 -->
    <scroll-view scroll-x class="cat-scroll" :show-scrollbar="false">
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
      <text class="muted">共 {{ filtered.length }} 个模板</text>
      <text class="muted">支持 {变量} 填空</text>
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
          <text v-if="getVars(tpl.prompt).length > 0" class="var-badge">含填空</text>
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
        <button class="use-btn" hover-class="tap-fade" @click="useTemplate(tpl)">
          {{ getVars(tpl.prompt).length > 0 ? '填空使用' : '立即使用' }}
        </button>
      </view>
    </view>

    <!-- {变量} 填空弹层 -->
    <view v-if="showVarSheet && varTarget" class="modal-mask" @click="showVarSheet = false">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
        <view class="row-between mb8">
          <text class="modal-title">{{ varTarget.title }}</text>
          <text class="muted" @click="showVarSheet = false">关闭</text>
        </view>
        <text class="muted block">填写以下信息后将自动填入提示词并跳转到对话页。</text>

        <view v-for="name in varNames" :key="name">
          <text class="form-label">{{ name }}</text>
          <input
            v-model="varValues[name]"
            class="form-input"
            :placeholder="`请输入${name}`"
          />
        </view>

        <view class="modal-btns">
          <button class="btn-soft flex1" @click="skipVarsAndUse">直接带原模板</button>
          <button class="btn-accent flex1" @click="confirmVarsAndUse">填入并使用</button>
        </view>
      </view>
    </view>

    <!-- 新建/编辑自定义指令弹层 -->
    <view v-if="showEditor" class="modal-mask" @click="showEditor = false">
      <view class="modal-sheet" @click.stop>
        <view class="sheet-handle" />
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

        <text class="form-label">提示词内容（支持 {主题} 等变量占位符）</text>
        <textarea
          v-model="formPrompt"
          class="form-textarea"
          maxlength="1000"
          placeholder="例如：请围绕 {主题} 写 3 个吸引人的标题…"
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
import { computed, reactive, ref } from 'vue'
import type { RelayTaskKind } from '../../api/relay'
import { extractTemplateVars, fillTemplateVars } from '../../utils/diff'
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
import { getTheme, themeClass, type MobileTheme } from '../../utils/theme'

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
const themeCls = computed(() => themeClass(theme.value))
const keyword = ref('')
const activeCat = ref<TemplateCategory | 'all' | 'fav' | 'custom'>('all')
const templates = ref<PromptTemplate[]>([])
const favIds = ref<string[]>([])

const showVarSheet = ref(false)
const varTarget = ref<PromptTemplate | null>(null)
const varNames = ref<string[]>([])
const varValues = reactive<Record<string, string>>({})

const showEditor = ref(false)
const editingId = ref('')
const formTitle = ref('')
const formDesc = ref('')
const formPrompt = ref('')
const formCategory = ref<TemplateCategory>('office')
const formKind = ref<RelayTaskKind>('agent')

function getVars(promptText: string): string[] {
  return extractTemplateVars(promptText)
}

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

function sendPresetAndJump(kind: RelayTaskKind, promptText: string) {
  uni.setStorageSync('wuli_chat_preset', { kind, prompt: promptText })
  uni.switchTab({ url: '/pages/index/index' })
}

function useTemplate(tpl: PromptTemplate) {
  const vars = extractTemplateVars(tpl.prompt)
  if (vars.length === 0) {
    sendPresetAndJump(tpl.kind, tpl.prompt)
    return
  }
  varTarget.value = tpl
  varNames.value = vars
  for (const key of Object.keys(varValues)) delete varValues[key]
  for (const v of vars) varValues[v] = ''
  showVarSheet.value = true
}

function skipVarsAndUse() {
  if (!varTarget.value) return
  const tpl = varTarget.value
  showVarSheet.value = false
  sendPresetAndJump(tpl.kind, tpl.prompt)
}

function confirmVarsAndUse() {
  if (!varTarget.value) return
  const tpl = varTarget.value
  const filled = fillTemplateVars(tpl.prompt, varValues)
  showVarSheet.value = false
  sendPresetAndJump(tpl.kind, filled)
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
  const promptText = formPrompt.value.trim()
  if (!title || !promptText) {
    uni.showToast({ title: '请填写名称与提示词内容', icon: 'none' })
    return
  }
  saveCustomTemplate({
    id: editingId.value || undefined,
    title,
    desc: formDesc.value.trim() || '个人自定义指令',
    prompt: promptText,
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
.page { padding: 24rpx 30rpx 52rpx; }
.top-search { display: flex; align-items: center; gap: 12rpx; margin-bottom: 18rpx; }
.search-input { flex: 1; height: 78rpx; line-height: 78rpx; background: var(--surface); border-radius: 22rpx; padding: 0 24rpx; font-size: 26rpx; color: var(--text); box-shadow: var(--shadow-xs); border: 1rpx solid var(--line); box-sizing: border-box; }
.clear-x { color: var(--muted); font-size: 36rpx; padding: 0 6rpx; line-height: 1; }
.create-btn { height: 78rpx; line-height: 78rpx; padding: 0 26rpx; border-radius: 22rpx; background: linear-gradient(135deg, var(--accent), var(--accent-2)); color: var(--accent-ink); font-size: 25rpx; font-weight: 600; border: none; margin: 0; flex-shrink: 0; }
.create-btn::after { border: none; }
.cat-scroll { white-space: nowrap; margin-bottom: 16rpx; }
.cat-inner { display: inline-flex; gap: 12rpx; }
.cat-pill { padding: 10rpx 22rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 23rpx; }
.cat-on { background: var(--accent); color: var(--accent-ink); font-weight: 600; }
.section-bar { margin: 0 6rpx 16rpx; }
.mb8 { margin-bottom: 10rpx; }
.block { display: block; margin-top: 8rpx; }
.badges { display: flex; align-items: center; gap: 10rpx; flex-wrap: wrap; }
.cat-badge { font-size: 20rpx; font-weight: 600; color: var(--accent); background: var(--accent-soft); padding: 4rpx 14rpx; border-radius: 999rpx; }
.mode-badge { font-size: 20rpx; color: var(--text-2); background: var(--surface-muted); padding: 4rpx 14rpx; border-radius: 999rpx; }
.custom-badge { font-size: 20rpx; color: var(--warn); background: var(--warn-soft); padding: 4rpx 14rpx; border-radius: 999rpx; }
.var-badge { font-size: 20rpx; color: var(--ok); background: var(--ok-soft); padding: 4rpx 14rpx; border-radius: 999rpx; }
.fav-btn { font-size: 22rpx; color: var(--muted); font-weight: 500; padding: 4rpx 10rpx; }
.fav-on { color: var(--warn); font-weight: 600; }
.tpl-title { display: block; font-size: 30rpx; font-weight: 600; color: var(--text); margin-bottom: 6rpx; }
.tpl-desc { display: block; font-size: 24rpx; color: var(--text-2); margin-bottom: 12rpx; }
.tpl-prompt { display: block; font-size: 23rpx; color: var(--muted); line-height: 1.5; background: var(--surface-muted); padding: 16rpx 18rpx; border-radius: 16rpx; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.card-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 18rpx; }
.foot-left { display: flex; align-items: center; gap: 22rpx; }
.text-link { font-size: 24rpx; color: var(--accent); font-weight: 500; }
.danger-link { font-size: 24rpx; color: var(--danger); font-weight: 500; }
.use-btn { margin: 0; padding: 0 28rpx; height: 64rpx; line-height: 64rpx; border-radius: 999rpx; background: linear-gradient(135deg, var(--accent), var(--accent-2)); color: var(--accent-ink); font-size: 24rpx; font-weight: 600; border: none; }
.use-btn::after { border: none; }
.empty-box { text-align: center; padding: 56rpx 28rpx; }
.empty-title { display: block; font-size: 30rpx; font-weight: 600; color: var(--text); }
.empty-btn { margin-top: 24rpx; }
.tag-wrap { display: flex; flex-wrap: wrap; gap: 12rpx; }
.opt-tag { padding: 8rpx 20rpx; border-radius: 999rpx; background: var(--surface-muted); color: var(--text-2); font-size: 22rpx; }
.opt-on { background: var(--accent); color: var(--accent-ink); font-weight: 500; }
.modal-btns { display: flex; gap: 16rpx; margin-top: 28rpx; }
.flex1 { flex: 1; margin: 0; }
</style>
