import type { ImagePreset, ImageSize } from './types.ts'

/** 通用 OpenAI 兼容尺寸表，覆盖常见方图、横图与竖图比例。 */
const commonSizes: ImageSize[] = [
  { id: '1024x1024', label: '1024 × 1024', ratio: '1:1', size: '1024x1024' },
  { id: '1536x1024', label: '1536 × 1024', ratio: '3:2', size: '1536x1024' },
  { id: '1024x1536', label: '1024 × 1536', ratio: '2:3', size: '1024x1536' },
  { id: '1792x1024', label: '1792 × 1024', ratio: '16:9', size: '1792x1024' },
  { id: '1024x1792', label: '1024 × 1792', ratio: '9:16', size: '1024x1792' },
]

/** MiniMax image-01 系列标准比例尺寸。 */
const minimaxSizes: ImageSize[] = [
  { id: '1024x1024', label: '1024 × 1024', ratio: '1:1', size: '1024x1024' },
  { id: '1280x720', label: '1280 × 720', ratio: '16:9', size: '1280x720' },
  { id: '1152x864', label: '1152 × 864', ratio: '4:3', size: '1152x864' },
  { id: '1248x832', label: '1248 × 832', ratio: '3:2', size: '1248x832' },
  { id: '832x1248', label: '832 × 1248', ratio: '2:3', size: '832x1248' },
  { id: '864x1152', label: '864 × 1152', ratio: '3:4', size: '864x1152' },
  { id: '720x1280', label: '720 × 1280', ratio: '9:16', size: '720x1280' },
  { id: '1344x576', label: '1344 × 576', ratio: '21:9', size: '1344x576' },
]

/** 内置能力表：官方 OpenAI、MiniMax 与通用中转各一份，字段差异即真实接口差异。 */
export const DEFAULT_PRESETS: readonly ImagePreset[] = [
  {
    id: 'openai-compatible',
    label: 'OpenAI 兼容服务',
    matchHosts: [],
    sizes: [{ id: '512x512', label: '512 × 512', ratio: '1:1', size: '512x512' }, ...commonSizes],
    maxCount: 4,
    negativePrompt: 'merged',
    supportsReference: true,
    responseFormat: 'b64_json',
  },
  {
    id: 'openai-images',
    label: 'OpenAI 图像',
    matchHosts: ['api.openai.com'],
    sizes: commonSizes,
    maxCount: 4,
    negativePrompt: 'none',
    supportsReference: true,
    responseFormat: 'b64_json',
  },
  {
    id: 'minimax-images',
    label: 'MiniMax 图像',
    matchHosts: ['api.minimaxi.com', 'api.minimax.cn', 'api.minimax.io', 'api.minimax.chat'],
    sizes: minimaxSizes,
    maxCount: 9,
    negativePrompt: 'merged',
    supportsReference: true,
    responseFormat: 'url',
  },
]

/** 配置校验失败；消息直接面向改配置的人。 */
export class PresetError extends Error {}

/** 校验一处尺寸描述。 */
function normalizeSize(input: unknown, presetId: string): ImageSize {
  if (!input || typeof input !== 'object') throw new PresetError(`预设 ${presetId} 的 sizes 存在非对象条目`)
  const row = input as Record<string, unknown>
  const size = typeof row.size === 'string' ? row.size.trim() : ''
  if (!/^\d{2,5}x\d{2,5}$/.test(size)) throw new PresetError(`预设 ${presetId} 的尺寸 ${String(row.size)} 不符合 宽x高 格式`)
  const ratio = typeof row.ratio === 'string' && row.ratio.trim() ? row.ratio.trim() : size.replace('x', ':')
  return {
    id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : size,
    label: typeof row.label === 'string' && row.label.trim() ? row.label.trim() : size,
    ratio,
    size,
  }
}

/**
 * 校验并补全能力描述表。
 * @param input - cordis.yml 中的 `presets` 值。
 * @returns 可直接使用的预设列表。
 */
export function normalizePresets(input: unknown): ImagePreset[] {
  const rows = input === undefined || input === null ? DEFAULT_PRESETS : input
  if (!Array.isArray(rows) || rows.length === 0) throw new PresetError('presets 必须是非空数组')
  const seen = new Set<string>()
  return rows.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new PresetError('presets 存在非对象条目')
    const row = entry as Record<string, unknown>
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    if (!id) throw new PresetError('预设缺少 id')
    if (seen.has(id)) throw new PresetError(`预设 id 重复：${id}`)
    seen.add(id)
    if (!Array.isArray(row.sizes) || row.sizes.length === 0) throw new PresetError(`预设 ${id} 缺少 sizes`)
    const maxCount = Number(row.maxCount ?? 4)
    if (!Number.isInteger(maxCount) || maxCount < 1 || maxCount > 10) throw new PresetError(`预设 ${id} 的 maxCount 需为 1–10 的整数`)
    const negativePrompt = row.negativePrompt ?? 'none'
    if (negativePrompt !== 'none' && negativePrompt !== 'merged') throw new PresetError(`预设 ${id} 的 negativePrompt 只能是 none 或 merged`)
    const responseFormat = row.responseFormat ?? 'b64_json'
    if (responseFormat !== 'b64_json' && responseFormat !== 'url') throw new PresetError(`预设 ${id} 的 responseFormat 只能是 b64_json 或 url`)
    const matchHosts = row.matchHosts === undefined ? [] : row.matchHosts
    if (!Array.isArray(matchHosts) || matchHosts.some((host) => typeof host !== 'string' || !host.trim())) {
      throw new PresetError(`预设 ${id} 的 matchHosts 必须是主机名数组`)
    }
    return {
      id,
      label: typeof row.label === 'string' && row.label.trim() ? row.label.trim() : id,
      matchHosts: matchHosts.map((host: string) => host.trim().toLowerCase()),
      sizes: row.sizes.map((size) => normalizeSize(size, id)),
      maxCount,
      negativePrompt,
      supportsReference: row.supportsReference === true,
      responseFormat,
    }
  })
}

/**
 * 按 API 主机名挑选能力描述。
 * @param presets - 已校验的预设列表。
 * @param defaultPresetId - 无主机命中时的回退预设 id。
 * @param baseUrl - 图片服务的 API 地址。
 * @returns 命中的预设；没有任何命中时退回默认预设，再退回表首条。
 */
export function resolvePreset(presets: ImagePreset[], defaultPresetId: string, baseUrl: string): ImagePreset {
  let host = ''
  try {
    host = new URL(baseUrl).hostname.toLowerCase()
  } catch {
    // 地址不可解析时按无命中处理，交给默认预设
  }
  const matched = host
    ? presets.find((preset) => preset.matchHosts.some((suffix) => host === suffix || host.endsWith(`.${suffix}`)))
    : undefined
  return matched ?? presets.find((preset) => preset.id === defaultPresetId) ?? presets[0]
}
