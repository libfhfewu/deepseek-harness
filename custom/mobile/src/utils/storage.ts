/**
 * 面向普通用户的本地持久化数据层。
 * 统一管理：场景模板库、自定义指令、长期记忆、检索历史、任务收藏、草稿与偏好设置。
 */

import type { RelayTaskKind } from '../api/relay'

export type TemplateCategory =
  | 'office'
  | 'research'
  | 'writing'
  | 'coding'
  | 'media'
  | 'life'

export interface PromptTemplate {
  id: string
  title: string
  category: TemplateCategory
  kind: RelayTaskKind
  desc: string
  prompt: string
  isCustom?: boolean
  createdAt?: number
}

export type MemoryCategory = 'style' | 'office' | 'project' | 'rule'

export interface MemoryItem {
  id: string
  title: string
  category: MemoryCategory
  text: string
  updatedAt: number
}

export interface MobilePrefs {
  defaultKind: RelayTaskKind
  autoPoll: boolean
}

const KEY_CUSTOM_TEMPLATES = 'wuli_custom_templates'
const KEY_FAV_TEMPLATES = 'wuli_fav_templates'
const KEY_MEMORIES = 'wuli_user_memories'
const KEY_SEARCH_HISTORY = 'wuli_kb_search_history'
const KEY_BOOKMARKS = 'wuli_task_bookmarks'
const KEY_PREFS = 'wuli_user_prefs'
const KEY_DRAFT = 'wuli_chat_draft'

/** 场景分类字典。 */
export const TEMPLATE_CATEGORIES: Array<{ value: TemplateCategory | 'all' | 'fav' | 'custom'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'fav', label: '已收藏' },
  { value: 'custom', label: '我创建的' },
  { value: 'office', label: '办公效率' },
  { value: 'research', label: '学习研究' },
  { value: 'writing', label: '写作润色' },
  { value: 'coding', label: '技术开发' },
  { value: 'media', label: '创意媒体' },
  { value: 'life', label: '生活规划' },
]

/** 记忆分类字典。 */
export const MEMORY_CATEGORIES: Array<{ value: MemoryCategory | 'all'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'style', label: '表达习惯' },
  { value: 'office', label: '办公偏好' },
  { value: 'project', label: '项目背景' },
  { value: 'rule', label: '规则约束' },
]

/** 面向大众用户的内置精选模板。 */
export const BUILTIN_TEMPLATES: PromptTemplate[] = [
  {
    id: 'tpl-daily-report',
    title: '日报与明日计划',
    category: 'office',
    kind: 'agent',
    desc: '梳理今日进度、风险与明日优先级待办',
    prompt: '请帮我整理一份结构清晰的工作日报：包括今日完成事项、关键进展、遇到的问题与风险，以及明日优先级待办（Top 3）。',
  },
  {
    id: 'tpl-meeting-notes',
    title: '会议纪要提炼',
    category: 'office',
    kind: 'agent',
    desc: '从凌乱记录中抽取结论、责任人与截止日期',
    prompt: '请把下面的会议讨论整理成规范的会议纪要，包含：核心结论、待办事项清单（含责任人与时间节点）、待跟进问题。',
  },
  {
    id: 'tpl-weekly-ppt',
    title: '周报与汇报提纲',
    category: 'office',
    kind: 'agent',
    desc: '按数据亮点、业务推进、下周规划生成提纲',
    prompt: '请帮我生成一份适合向上汇报的周报提纲，采用“结论先行”的方式，突出成果量化、风险应对与下周关键目标。',
  },
  {
    id: 'tpl-kb-summary',
    title: '资料库主题梳理',
    category: 'research',
    kind: 'kb_search',
    desc: '从已绑定电脑的知识库中检索核心结论',
    prompt: '请在知识库中检索与当前主题相关的所有核心笔记，并按要点汇总出关键结论与引用出处。',
  },
  {
    id: 'tpl-paper-digest',
    title: '长文 / 论文速读',
    category: 'research',
    kind: 'agent',
    desc: '3 分钟读懂核心观点、方法与局限性',
    prompt: '请帮我用通俗易懂的语言拆解这篇资料：1) 一句话总结；2) 3~5 个核心观点；3) 关键数据或方法；4) 可直接借鉴的行动建议。',
  },
  {
    id: 'tpl-email-polish',
    title: '职场邮件润色',
    category: 'writing',
    kind: 'agent',
    desc: '将口语化内容改写为得体、简洁的商务邮件',
    prompt: '请将以下内容润色为一封礼貌、专业且直奔主题的商务邮件，同时提供“正式版”和“简洁版”两个版本供我选择。',
  },
  {
    id: 'tpl-social-copy',
    title: '自媒体文案创作',
    category: 'writing',
    kind: 'agent',
    desc: '生成有吸引力的标题与分段清晰的分享正文',
    prompt: '请围绕这个主题写一篇适合社交平台发布的图文文案：提供 3 个吸睛标题、一段黄金开头、分点正文和自然的结尾互动引导。',
  },
  {
    id: 'tpl-code-review',
    title: '本地测试与检查',
    category: 'coding',
    kind: 'agent',
    desc: '让电脑端执行项目检查并汇总异常项',
    prompt: '请帮我检查当前项目的测试或构建状态，汇总失败项、可能原因以及优先修复建议。',
  },
  {
    id: 'tpl-bug-analyze',
    title: '报错定位与排查',
    category: 'coding',
    kind: 'agent',
    desc: '结合日志分析根因并给出最小修复方案',
    prompt: '请根据以下报错信息分析最可能的根因，按可能性从高到低给出排查步骤和最小改动修复方案。',
  },
  {
    id: 'tpl-storyboard',
    title: '4 镜头短视频分镜',
    category: 'media',
    kind: 'canvas_create',
    desc: '快速搭建包含画面、景别与旁白的分镜草稿',
    prompt: '请帮我生成一个 4 镜头的短视频产品介绍分镜脚本，包含每个镜头的画面描述、时长建议、镜头运动和口播文案。',
  },
  {
    id: 'tpl-voice-over',
    title: '旁白与配音合成',
    category: 'media',
    kind: 'speech',
    desc: '将准备好的脚本合成为清晰自然的语音',
    prompt: '大家好，欢迎来到今天的分享。接下来我们将用一分钟带你快速了解核心亮点。',
  },
  {
    id: 'tpl-travel-plan',
    title: '周末出行规划',
    category: 'life',
    kind: 'agent',
    desc: '按节奏轻松、交通顺路安排两天一夜行程',
    prompt: '请帮我规划一份轻松不赶路的周末两天一夜行程，包含每日上午/下午/晚上的路线安排、餐饮建议与打包清单。',
  },
]

/** 面向大众用户的通用示例记忆（首次打开时提供参考，用户可自由增删改）。 */
const DEFAULT_MEMORIES: MemoryItem[] = [
  {
    id: 'mem-style-default',
    title: '回复风格偏好',
    category: 'style',
    text: '偏好条理清晰、先给结论再展开细节的简体中文回复，避免冗长客套。',
    updatedAt: Date.now(),
  },
  {
    id: 'mem-office-default',
    title: '文档输出习惯',
    category: 'office',
    text: '汇总纪要与计划时，优先使用清单列出责任人、时间节点与下一步行动。',
    updatedAt: Date.now(),
  },
]

function readArray<T>(key: string): T[] {
  const raw = uni.getStorageSync(key)
  return Array.isArray(raw) ? (raw as T[]) : []
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`
}

/** 读取自定义模板列表。 */
export function getCustomTemplates(): PromptTemplate[] {
  return readArray<PromptTemplate>(KEY_CUSTOM_TEMPLATES)
}

/** 读取全部模板（用户自定义置前 + 内置模板）。 */
export function getAllTemplates(): PromptTemplate[] {
  return [...getCustomTemplates(), ...BUILTIN_TEMPLATES]
}

/** 新增或更新一条自定义模板。 */
export function saveCustomTemplate(input: {
  id?: string
  title: string
  category: TemplateCategory
  kind: RelayTaskKind
  desc: string
  prompt: string
}): PromptTemplate[] {
  const list = getCustomTemplates()
  if (input.id) {
    const idx = list.findIndex((item) => item.id === input.id)
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...input, isCustom: true }
      uni.setStorageSync(KEY_CUSTOM_TEMPLATES, list)
      return list
    }
  }
  const next: PromptTemplate = {
    id: makeId('custom-tpl'),
    title: input.title,
    category: input.category,
    kind: input.kind,
    desc: input.desc,
    prompt: input.prompt,
    isCustom: true,
    createdAt: Date.now(),
  }
  const updated = [next, ...list]
  uni.setStorageSync(KEY_CUSTOM_TEMPLATES, updated)
  return updated
}

/** 删除一条自定义模板。 */
export function deleteCustomTemplate(id: string): PromptTemplate[] {
  const updated = getCustomTemplates().filter((item) => item.id !== id)
  uni.setStorageSync(KEY_CUSTOM_TEMPLATES, updated)
  return updated
}

/** 读取已收藏的模板 ID 列表。 */
export function getFavTemplateIds(): string[] {
  return readArray<string>(KEY_FAV_TEMPLATES)
}

/** 切换模板收藏状态并返回最新列表。 */
export function toggleFavTemplate(id: string): string[] {
  const list = getFavTemplateIds()
  const next = list.includes(id) ? list.filter((item) => item !== id) : [id, ...list]
  uni.setStorageSync(KEY_FAV_TEMPLATES, next)
  return next
}

/** 读取长期记忆列表（首次访问初始化通用默认项）。 */
export function getMemories(): MemoryItem[] {
  const raw = uni.getStorageSync(KEY_MEMORIES)
  if (Array.isArray(raw)) return raw as MemoryItem[]
  uni.setStorageSync(KEY_MEMORIES, DEFAULT_MEMORIES)
  return [...DEFAULT_MEMORIES]
}

/** 新增或更新一条记忆。 */
export function saveMemory(input: {
  id?: string
  title: string
  category: MemoryCategory
  text: string
}): MemoryItem[] {
  const list = getMemories()
  const now = Date.now()
  if (input.id) {
    const idx = list.findIndex((item) => item.id === input.id)
    if (idx >= 0) {
      list[idx] = { ...list[idx], title: input.title, category: input.category, text: input.text, updatedAt: now }
      uni.setStorageSync(KEY_MEMORIES, list)
      return list
    }
  }
  const updated: MemoryItem[] = [
    { id: makeId('mem'), title: input.title, category: input.category, text: input.text, updatedAt: now },
    ...list,
  ]
  uni.setStorageSync(KEY_MEMORIES, updated)
  return updated
}

/** 删除一条记忆。 */
export function deleteMemory(id: string): MemoryItem[] {
  const updated = getMemories().filter((item) => item.id !== id)
  uni.setStorageSync(KEY_MEMORIES, updated)
  return updated
}

/** 读取知识库检索历史。 */
export function getSearchHistory(): string[] {
  return readArray<string>(KEY_SEARCH_HISTORY)
}

/** 记录一条新的知识库检索词（去重且最多保留 12 条）。 */
export function pushSearchHistory(keyword: string): string[] {
  const clean = keyword.trim()
  if (!clean) return getSearchHistory()
  const next = [clean, ...getSearchHistory().filter((item) => item !== clean)].slice(0, 12)
  uni.setStorageSync(KEY_SEARCH_HISTORY, next)
  return next
}

/** 移除单条或清空全部检索历史。 */
export function removeSearchHistory(keyword?: string): string[] {
  const next = keyword ? getSearchHistory().filter((item) => item !== keyword) : []
  uni.setStorageSync(KEY_SEARCH_HISTORY, next)
  return next
}

/** 读取已收藏的任务 ID 列表。 */
export function getBookmarkedTaskIds(): string[] {
  return readArray<string>(KEY_BOOKMARKS)
}

/** 切换任务收藏状态并返回最新列表。 */
export function toggleBookmarkTask(taskId: string): string[] {
  const list = getBookmarkedTaskIds()
  const next = list.includes(taskId) ? list.filter((item) => item !== taskId) : [taskId, ...list]
  uni.setStorageSync(KEY_BOOKMARKS, next)
  return next
}

/** 读取用户偏好设置。 */
export function getPrefs(): MobilePrefs {
  const raw = uni.getStorageSync(KEY_PREFS) as Partial<MobilePrefs> | undefined
  return {
    defaultKind: raw?.defaultKind || 'agent',
    autoPoll: typeof raw?.autoPoll === 'boolean' ? raw.autoPoll : true,
  }
}

/** 更新用户偏好设置。 */
export function savePrefs(partial: Partial<MobilePrefs>): MobilePrefs {
  const next: MobilePrefs = { ...getPrefs(), ...partial }
  uni.setStorageSync(KEY_PREFS, next)
  return next
}

/** 读取对话页未发送草稿。 */
export function getChatDraft(): string {
  return String(uni.getStorageSync(KEY_DRAFT) || '')
}

/** 保存对话页草稿。 */
export function setChatDraft(text: string): void {
  if (!text) uni.removeStorageSync(KEY_DRAFT)
  else uni.setStorageSync(KEY_DRAFT, text)
}

/** 清理除绑定凭证与主题外的本地辅助缓存。 */
export function clearAuxCache(): void {
  uni.removeStorageSync(KEY_SEARCH_HISTORY)
  uni.removeStorageSync(KEY_DRAFT)
}

/** 获取模板分类中文名称。 */
export function templateCategoryLabel(category: TemplateCategory | string): string {
  const found = TEMPLATE_CATEGORIES.find((item) => item.value === category)
  return found ? found.label : '通用'
}

/** 获取记忆分类中文名称。 */
export function memoryCategoryLabel(category: MemoryCategory | string): string {
  const found = MEMORY_CATEGORIES.find((item) => item.value === category)
  return found ? found.label : '其他'
}
