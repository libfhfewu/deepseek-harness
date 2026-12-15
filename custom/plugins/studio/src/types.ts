/** 反向提示词的处理方式：模型原生支持，或拼接进正向提示词。 */
export type NegativePromptMode = 'none' | 'merged'

/** 一个可请求的图片尺寸。ratio 用于界面成组展示，size 是发给服务的实际值。 */
export interface ImageSize {
  id: string
  label: string
  ratio: string
  size: string
}

/**
 * 一类图片服务的能力描述。
 *
 * 界面只渲染 descriptor 声明的参数，不按模型名猜测能力；换服务时改配置即可，
 * 不需要改前端代码。
 */
export interface ImagePreset {
  id: string
  label: string
  /** 命中的 API 主机名后缀；空数组表示只能作为默认预设使用。 */
  matchHosts: string[]
  sizes: ImageSize[]
  /** 单次请求最多可生成张数。 */
  maxCount: number
  negativePrompt: NegativePromptMode
  /** 是否支持参考图（/images/edits）。 */
  supportsReference: boolean
  responseFormat: 'b64_json' | 'url'
}

/** 创作中心插件配置。 */
export interface StudioConfig {
  /** 任务队列的 SQLite 路径。 */
  dbPath: string
  /** 同时进行的生成任务数，默认 2。 */
  concurrency?: number
  /** 单次生成请求超时，默认 180 秒。视频类模型需要更长。 */
  requestTimeoutMs?: number
  /** 能力描述表；省略时使用内置表。 */
  presets?: ImagePreset[]
  /** 找不到匹配主机时使用的预设 id。 */
  defaultPreset?: string
  /** 提示词优化使用的系统提示词；省略时使用内置文案。 */
  optimizeSystemPrompt?: string
}
