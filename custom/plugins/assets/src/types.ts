/** 素材种类。图片、视频、音频与文档共用一张表，靠 kind 区分。 */
export type AssetKind = 'image' | 'video' | 'audio' | 'document'

/** 素材来源：模型生成、用户上传或从既有素材派生。 */
export type AssetSource = 'image-gen' | 'video-gen' | 'audio-gen' | 'upload' | 'derived'

/** 单条素材的完整元数据（不含文件内容）。 */
export interface AssetMeta {
  id: string
  kind: AssetKind
  /** 文件内容的 SHA-256，同时是内容寻址的存储键。 */
  sha256: string
  ext: string
  mime: string
  bytes: number
  title: string
  /** 生成该素材时使用的正向提示词；上传素材为空。 */
  prompt: string
  negativePrompt: string
  /** 生成的提供方标识，例如 openai-images。 */
  provider: string
  model: string
  /** 生成参数快照，供「重新生成」复现同一请求。 */
  params: Record<string, unknown>
  source: AssetSource
  createdAt: number
}

/** 写入一条素材所需的输入；mime/ext/kind 缺省时按文件头推断。 */
export interface AssetInput {
  bytes: Uint8Array
  kind?: AssetKind
  mime?: string
  ext?: string
  title?: string
  prompt?: string
  negativePrompt?: string
  provider?: string
  model?: string
  params?: Record<string, unknown>
  source?: AssetSource
}

/** 素材列表查询条件。 */
export interface AssetQuery {
  kind?: AssetKind
  /** 在标题与提示词中做包含匹配。 */
  query?: string
  limit?: number
  offset?: number
}

/** 素材列表分页结果。 */
export interface AssetPage {
  items: AssetMeta[]
  total: number
}

/** 素材定位信息，供 HTTP 层按 id 输出文件内容。 */
export interface AssetLocation {
  path: string
  mime: string
  filename: string
  meta: AssetMeta
}

/** 素材库插件配置。 */
export interface AssetsConfig {
  /** SQLite 元数据库路径。 */
  dbPath: string
  /** 素材文件根目录，文件按 sha256 前两位分桶存放。 */
  rootDir: string
}
