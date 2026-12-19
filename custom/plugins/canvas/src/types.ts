/** 一个镜头（画布上的节点）的生成状态。 */
export type ShotStatus = 'draft' | 'generating' | 'ready' | 'failed'

/**
 * 画布节点类型。
 *
 * `image` 与 `video` 已接通创作中心的生成能力；`audio` 只有参数与素材结构，配音服务待接入；
 * `text`、`note`、`table`、`subject` 是纯编辑节点，不参与生成。
 */
export type ShotType = 'image' | 'video' | 'audio' | 'text' | 'note' | 'table' | 'subject'

/** 判断外部输入是否为可用的节点类型。 */
export function isShotType(value: unknown): value is ShotType {
  return (
    value === 'image' ||
    value === 'video' ||
    value === 'audio' ||
    value === 'text' ||
    value === 'note' ||
    value === 'table' ||
    value === 'subject'
  )
}

/**
 * 节点内联生成参数。
 *
 * 只保存各类型真正用到的字段：图片用比例与数量，视频用清晰度、比例与时长档位，
 * 生成时长复用镜头自身的 `duration` 字段，避免同一数值存在两处。
 */
export interface ShotParams {
  /** 画面比例；空字符串表示自适应。 */
  ratio: string
  /** 清晰度档位；图片节点由模型尺寸表决定，留空；视频节点取视频模型提供的档位（如 1080P）。 */
  resolution: string
  /** 单次生成张数。 */
  count: number
  /** 指定的图片模型标识；空字符串表示跟随系统设置。 */
  modelId: string
  /** 指定的视频模型标识；空字符串表示跟随系统设置。 */
  videoModelId: string
  /** 指定的语音合成模型标识；空字符串表示跟随系统设置。 */
  speechModelId?: string
  /** 指定的配音音色；空字符串表示使用服务商默认音色。 */
  voice?: string
  /** 配音语速（0.5–2.0，默认 1）。 */
  speed?: number
  /** 提示词里 @ 引用的节点 id，按出现顺序去重。 */
  mentions: string[]
}

/** 各类型的默认参数。 */
export function defaultShotParams(type: ShotType): ShotParams {
  return {
    ratio: type === 'image' ? '' : '16:9',
    resolution: type === 'image' ? '' : '1080P',
    count: 1,
    modelId: '',
    videoModelId: '',
    speechModelId: '',
    voice: '',
    speed: 1,
    mentions: [],
  }
}

/** 视频创作项目：一个项目对应一张画布。 */
export interface Project {
  id: string
  title: string
  /** 成片画幅，后续合成按此比例渲染；当前只记录与展示。 */
  ratio: string
  createdAt: number
  updatedAt: number
}

/** 镜头：画布节点，携带生成参数、台词与已产出的素材。 */
export interface Shot {
  id: string
  projectId: string
  /** 镜头序号，从 1 开始，按创建顺序递增。 */
  seq: number
  /** 节点类型，决定卡片渲染方式与可用操作。 */
  type: ShotType
  /** 画布世界坐标，界面据此还原布局。 */
  x: number
  y: number
  prompt: string
  negativePrompt: string
  /** 台词、旁白或便签正文，按节点类型解释。 */
  text: string
  /** 生成时长（秒）：视频节点取视频模型提供的档位，其他类型沿用默认值。 */
  duration: number
  /** 生成该镜头图片的尺寸标识。 */
  size: string
  /** 内联生成参数。 */
  params: ShotParams
  status: ShotStatus
  /** 最近一次生成对应的创作中心任务 id。 */
  jobId: string
  /** 已生成的素材 id，按生成顺序排列。 */
  assetIds: string[]
  /** 参考镜头：生成本镜头时以其最近一张素材作为参考图。 */
  refShotId: string
  /** 参考素材：直接指定某张已生成素材作为参考图，用于「以本图再生一张」变体。 */
  refAssetId: string
  /** 通过 @ 引用或其他途径挂上的参考素材，按顺序排列。 */
  refAssetIds: string[]
  error: string
  createdAt: number
  updatedAt: number
}

/** 新建镜头的字段。 */
export interface ShotInput {
  projectId: string
  x: number
  y: number
  type?: ShotType
  prompt?: string
  text?: string
  size?: string
  duration?: number
  params?: Partial<ShotParams>
  refShotId?: string
  refAssetIds?: string[]
}

/** 镜头可更新字段。 */
export interface ShotPatch {
  /** 镜头序号，供分镜条调整镜头顺序。 */
  seq?: number
  type?: ShotType
  x?: number
  y?: number
  prompt?: string
  negativePrompt?: string
  text?: string
  duration?: number
  size?: string
  params?: Partial<ShotParams>
  status?: ShotStatus
  jobId?: string
  assetIds?: string[]
  refShotId?: string
  refAssetId?: string
  refAssetIds?: string[]
  error?: string
}

/** 画布插件配置。 */
export interface CanvasConfig {
  /** 项目与分镜的 SQLite 路径。 */
  dbPath: string
  /** ffmpeg 可执行文件路径；留空时从 PATH 与 winget 安装目录查找。 */
  ffmpegPath?: string
}
