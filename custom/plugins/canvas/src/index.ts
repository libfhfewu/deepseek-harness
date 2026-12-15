import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { AssetsService } from '../../assets/src/index.ts'
import type { StudioService } from '../../studio/src/index.ts'
import { StoryboardStore } from './store.ts'
import { isShotType, type CanvasConfig, type Project, type Shot, type ShotInput, type ShotPatch, type ShotType } from './types.ts'
import { handleCanvasApiRequest, handleCanvasPageRequest, CanvasRequestError } from './web-api.ts'

/** 本地上传单个文件的体积上限。 */
const MAX_UPLOAD_BYTES = 24 * 1024 * 1024

/** 一套可用的图片模型配置，来自创作中心。 */
export interface CanvasProfileCapability {
  id: string
  model: string
  presetLabel: string
  sizes: Array<{ id: string; label: string; ratio: string; size: string }>
  maxCount: number
  supportsReference: boolean
}

/** 画布镜头依赖的图片能力，来自创作中心的模型配置。 */
export interface CanvasCapability extends CanvasProfileCapability {
  configured: boolean
  /** 当前默认模型的标识，等价于第一个可用模型的 `id`。 */
  profileId: string
  /** 参考镜头可用时才展示相关提示。 */
  supportsReferenceLines: boolean
  /** 全部可用图片模型，供节点上逐个选择。 */
  profiles: CanvasProfileCapability[]
  /** 视频生成能力，来自系统设置里的「视频生成」模型配置。 */
  video: CanvasVideoCapability
}

/** 一套可用的视频模型配置，来自创作中心。 */
export interface CanvasVideoProfileCapability {
  id: string
  model: string
  providerLabel: string
  /** 服务商支持的时长档位，例如 6 秒与 10 秒。 */
  durations: number[]
  /** 服务商支持的清晰度档位，例如 768P 与 1080P。 */
  resolutions: string[]
  /** 是否支持以一张图片作为首帧。 */
  supportsFirstFrame: boolean
}

/** 画布镜头依赖的视频能力；没有配置视频模型时 `configured` 为 false。 */
export interface CanvasVideoCapability {
  configured: boolean
  profileId: string
  model: string
  providerLabel: string
  durations: number[]
  resolutions: string[]
  supportsFirstFrame: boolean
  profiles: CanvasVideoProfileCapability[]
}

/**
 * 视频创作画布服务：托管项目/分镜数据、无限画布布局与逐镜生成。
 *
 * 生成能力不在此重复实现：图片镜头排队到创作中心的图片任务队列，视频镜头排队到
 * 视频任务队列，任务结束后由本服务把结果素材回填到镜头。配音与合成留给后续阶段
 * 复用同一份分镜数据。
 */
export class StoryboardService extends Service<CanvasConfig> {
  static readonly inject = ['assets', 'studio']

  private readonly assets: AssetsService
  private readonly studio: StudioService
  readonly store: StoryboardStore

  constructor(ctx: Context, config: CanvasConfig) {
    super(ctx, 'storyboard')
    if (!config?.dbPath?.trim()) throw new Error('[canvas] 配置缺少必填项 dbPath')
    this.assets = ctx.assets as AssetsService
    this.studio = ctx.studio as StudioService
    this.store = new StoryboardStore(config.dbPath)

    ctx.effect(() => {
      console.log(`[canvas] 视频创作画布已就绪 | ${config.dbPath}`)
      return () => {
        this.store.close()
        console.log('[canvas] 视频创作画布已关闭')
      }
    })
    ctx.inject(['webServer'], (host) => this.registerWeb(host))
  }

  /** 挂载 `/canvas` 页面与 `/canvas-api` 接口。 */
  private registerWeb(host: Context): void {
    host.effect(() =>
      host.webServer.register({
        kind: 'exact',
        path: '/canvas',
        auth: 'required',
        handler: (req, res) => handleCanvasPageRequest(req, res),
      }),
    )
    host.effect(() =>
      host.webServer.register({
        kind: 'prefix',
        path: '/canvas-api',
        auth: 'required',
        handler: async (req, res) => {
          await handleCanvasApiRequest(this.api(), req, res)
        },
      }),
    )
  }

  /** 收敛为 HTTP 层可见的操作集合。 */
  private api() {
    return {
      listProjects: () => this.listProjects(),
      createProject: (title: string) => this.store.createProject(title),
      renameProject: (id: string, title: string) => this.store.renameProject(id, title),
      deleteProject: (id: string) => this.store.deleteProject(id),
      projectBundle: (id: string) => this.projectBundle(id),
      createShot: (input: ShotInput) => this.createShot(input),
      updateShot: (id: string, patch: ShotPatch) => this.store.updateShot(id, patch),
      deleteShot: (id: string) => this.store.deleteShot(id),
      generateShot: (id: string, count?: number) => this.generateShot(id, count),
      generateProject: (id: string) => this.generateProject(id),
      duplicateShot: (id: string, x?: number, y?: number) => this.duplicateShot(id, x, y),
      cancelShot: (id: string) => this.cancelShot(id),
      shotFromAsset: (projectId: string, assetId: string, x: number, y: number) =>
        this.shotFromAsset(projectId, assetId, x, y),
      uploadShot: (projectId: string, filename: string, contentBase64: string, x: number, y: number) =>
        this.uploadShot(projectId, filename, contentBase64, x, y),
      updatePositions: (items: Array<{ id: string; x: number; y: number }>) => this.updatePositions(items),
      capability: () => this.capability(),
    }
  }

  /** 列出项目并附带镜头统计。 */
  listProjects(): Array<Project & { stats: ReturnType<StoryboardStore['stats']> }> {
    return this.store.listProjects().map((project) => ({ ...project, stats: this.store.stats(project.id) }))
  }

  /**
   * 读取一张画布：项目、镜头（含任务回流后的最新状态）与当前图片能力。
   * @param id - 项目标识。
   * @returns 画布数据；项目不存在时为 undefined。
   */
  async projectBundle(id: string): Promise<
    | {
        project: Project
        shots: Shot[]
        stats: ReturnType<StoryboardStore['stats']>
        capability: CanvasCapability
      }
    | undefined
  > {
    const project = this.store.getProject(id)
    if (!project) return undefined
    const shots = this.reconcile(this.store.listShots(id))
    return {
      project,
      shots,
      stats: this.store.stats(id),
      capability: await this.capability(),
    }
  }

  /** 当前可用的图片与视频生成能力，来自创作中心的模型配置。 */
  async capability(): Promise<CanvasCapability> {
    const overview = await this.studio.overview()
    const rows = (overview.profiles ?? []) as Array<Record<string, unknown>>
    const profiles: CanvasProfileCapability[] = rows.map((row) => ({
      id: String(row.id),
      model: String(row.model ?? ''),
      presetLabel: String(row.presetLabel ?? ''),
      sizes: (row.sizes as CanvasProfileCapability['sizes']) ?? [],
      maxCount: Number(row.maxCount ?? 1),
      supportsReference: row.supportsReference === true,
    }))
    const video = videoCapabilityOf(overview.videoProfiles)
    const active = profiles[0]
    if (!active) {
      return {
        configured: false,
        id: '',
        profileId: '',
        model: '',
        presetLabel: '',
        sizes: [],
        maxCount: 1,
        supportsReference: false,
        supportsReferenceLines: false,
        profiles: [],
        video,
      }
    }
    return {
      ...active,
      configured: true,
      profileId: active.id,
      supportsReferenceLines: active.supportsReference,
      profiles,
      video,
    }
  }

  /**
   * 解析节点该用哪套图片模型：节点上选过就用它，否则用第一套配置。
   * @param shot - 目标节点。
   * @param capability - 当前图片能力。
   * @returns 选中的模型能力；所选模型已被删除时报错，不静默改用别的模型。
   */
  private profileFor(shot: Shot, capability: CanvasCapability): CanvasProfileCapability {
    const fallback = capability.profiles[0]
    if (!fallback) throw new CanvasRequestError(409, '尚未配置图片生成模型，请先在「系统设置 → 模型」中添加')
    const wanted = shot.params.modelId
    if (!wanted) return fallback
    const matched = capability.profiles.find((profile) => profile.id === wanted)
    if (!matched) throw new CanvasRequestError(409, '节点上选的图片模型已被删除，请重新选择')
    return matched
  }

  /**
   * 把生成中的镜头与创作中心的任务结果对齐。
   * @param shots - 数据库中的镜头。
   * @returns 回填结果后的镜头列表。
   */
  private reconcile(shots: Shot[]): Shot[] {
    const pending = shots.filter((shot) => shot.status === 'generating' && shot.jobId)
    if (pending.length === 0) return shots
    const jobs = new Map(pending.map((shot) => [shot.jobId, this.studio.getJob(shot.jobId)]))
    return shots.map((shot) => {
      if (shot.status !== 'generating' || !shot.jobId) return shot
      const job = jobs.get(shot.jobId)
      // 任务记录已经不在了：继续挂着只会让节点永远停在「生成中」，明确失败更好排查。
      if (!job) {
        return this.store.updateShot(shot.id, {
          status: 'failed',
          jobId: '',
          error: '生成任务记录已不存在，请重新生成',
        }) ?? shot
      }
      if (job.status === 'succeeded') {
        const merged = [...shot.assetIds]
        for (const assetId of job.assetIds) {
          if (!merged.includes(assetId)) merged.push(assetId)
        }
        return this.store.updateShot(shot.id, { status: 'ready', assetIds: merged, error: '' }) ?? shot
      }
      if (job.status === 'canceled') {
        return this.store.updateShot(shot.id, { status: 'draft', jobId: '', error: '' }) ?? shot
      }
      if (job.status === 'failed') {
        const reason = job.error || '生成失败'
        return this.store.updateShot(shot.id, { status: 'failed', jobId: '', error: reason }) ?? shot
      }
      return shot
    })
  }

  /**
   * 新建画布节点。
   * @param input - 节点类型、坐标与初始字段。
   * @returns 新节点。
   */
  createShot(input: ShotInput): Shot {
    if (input.type !== undefined && !isShotType(input.type)) {
      throw new CanvasRequestError(400, `未知的节点类型：${String(input.type)}`)
    }
    return this.store.createShot(input)
  }

  /**
   * 为单个镜头排队一次生成：图片镜头生图，视频镜头生视频。
   * @param id - 镜头标识。
   * @param count - 生成张数，默认 1；视频节点每次固定 1 条。
   * @returns 更新后的镜头。
   */
  async generateShot(id: string, count?: number): Promise<Shot> {
    const shot = this.store.getShot(id)
    if (!shot) throw new CanvasRequestError(404, '镜头不存在，请刷新画布')
    if (shot.type === 'video') return this.generateVideoShot(shot)
    if (shot.type !== 'image') {
      throw new CanvasRequestError(
        409,
        '只有图片与视频节点会排队生成；文本、便签、表格与主体节点是编辑内容，整片合成时再使用',
      )
    }
    if (!shot.prompt.trim()) throw new CanvasRequestError(400, '该镜头还没有提示词')
    const capability = await this.capability()
    if (!capability.configured) {
      throw new CanvasRequestError(409, '尚未配置图片生成模型，请先在「系统设置 → 模型」中添加')
    }
    const profile = this.profileFor(shot, capability)
    const sizeId = this.resolveSize(shot, profile)
    const referenceId = this.referenceAsset(shot, profile.supportsReference, profile.presetLabel)
    const amount = count ?? shot.params.count
    const job = await this.studio.generate({
      prompt: shot.prompt,
      negativePrompt: shot.negativePrompt,
      sizeId,
      count: Math.min(Math.max(Math.trunc(amount), 1), Math.max(profile.maxCount, 1)),
      referenceId,
      profileId: profile.id,
    })
    return this.store.updateShot(id, { status: 'generating', jobId: job.id, size: sizeId, error: '' }) ?? shot
  }

  /**
   * 为一个视频镜头排队生成：时长与清晰度收敛到所选模型支持的档位，
   * 参考镜头或 @ 引用的图片作为首帧。
   * @param shot - 目标视频节点。
   * @returns 更新后的镜头。
   */
  private async generateVideoShot(shot: Shot): Promise<Shot> {
    if (!shot.prompt.trim()) throw new CanvasRequestError(400, '该镜头还没有提示词')
    const video = (await this.capability()).video
    if (!video.configured) {
      throw new CanvasRequestError(409, '尚未配置视频生成模型，请先在「系统设置 → 模型 → 视频生成」中添加')
    }
    const wanted = shot.params.videoModelId
    const profile = wanted
      ? video.profiles.find((row) => row.id === wanted)
      : video.profiles[0]
    if (!profile) throw new CanvasRequestError(409, '节点上选的视频模型已被删除，请重新选择')
    const duration = closestDuration(profile.durations, shot.duration)
    const resolution = closestResolution(profile.resolutions, shot.params.resolution)
    const referenceId = this.referenceAsset(shot, profile.supportsFirstFrame, profile.providerLabel)
    const job = await this.studio.generate({
      kind: 'video',
      prompt: shot.prompt,
      duration,
      resolution,
      referenceId,
      profileId: profile.id,
    })
    return (
      this.store.updateShot(shot.id, {
        status: 'generating',
        jobId: job.id,
        duration,
        size: resolution,
        error: '',
      }) ?? shot
    )
  }

  /**
   * 按节点参数解析本次生图使用的尺寸标识：比例命中模型尺寸表时优先使用该比例，
   * 否则沿用节点尺寸，再退回模型的第一档。
   * @param shot - 目标节点。
   * @param profile - 节点选用的图片模型。
   * @returns 尺寸标识。
   */
  private resolveSize(shot: Shot, profile: CanvasProfileCapability): string {
    const ratio = shot.params.ratio
    if (ratio && ratio !== 'auto') {
      const matched = profile.sizes.find((size) => size.ratio === ratio)
      if (matched) return matched.id
    }
    const known = profile.sizes.find((size) => size.id === shot.size)
    return known ? known.id : profile.sizes[0]?.id ?? ''
  }

  /**
   * 解析本镜头的参考图：优先参考镜头的最新一图，其次是指定素材，最后是 @ 引用的素材。
   * @param shot - 目标节点。
   * @param supportsReference - 所选模型是否支持参考图或首帧。
   * @param modelLabel - 所选模型的展示名，用于说明为什么不支持。
   * @returns 可用的参考素材 id；不需要参考图时为空字符串。
   */
  private referenceAsset(shot: Shot, supportsReference: boolean, modelLabel: string): string {
    if (shot.refShotId) {
      if (!supportsReference) return ''
      const source = this.store.getShot(shot.refShotId)
      if (!source) return ''
      const assetId = source.assetIds[source.assetIds.length - 1]
      if (!assetId) throw new CanvasRequestError(409, `参考镜头 #${source.seq} 还没有图片，请先生成它`)
      if (!this.assets.get(assetId)) throw new CanvasRequestError(409, `参考镜头 #${source.seq} 的图片已被删除，请重新生成`)
      return assetId
    }
    if (shot.refAssetId) {
      if (!supportsReference) {
        throw new CanvasRequestError(400, `当前模型（${modelLabel}）不支持参考图，无法以图生图`)
      }
      if (!this.assets.get(shot.refAssetId)) {
        throw new CanvasRequestError(409, '参考图已被删除，请重新选择一张')
      }
      return shot.refAssetId
    }
    const mentioned = shot.refAssetIds.find((assetId) => this.assets.get(assetId)?.kind === 'image')
    if (!mentioned) return ''
    if (!supportsReference) {
      throw new CanvasRequestError(400, `当前模型（${modelLabel}）不支持参考图，无法使用 @ 引用的图片`)
    }
    return mentioned
  }

  /**
   * 复制镜头。
   * @param id - 源镜头标识。
   * @param x - 新节点横坐标；省略时放在源节点右侧。
   * @param y - 新节点纵坐标；省略时与源节点对齐。
   * @returns 新镜头；源镜头不存在时为 undefined。
   */
  duplicateShot(id: string, x?: number, y?: number): Shot | undefined {
    const source = this.store.getShot(id)
    if (!source) return undefined
    return this.store.duplicateShot(id, x ?? source.x + 300, y ?? source.y)
  }

  /** 取消镜头正在进行的生成任务；取消不是失败，不写错误文案。 */
  cancelShot(id: string): Shot | undefined {
    const shot = this.store.getShot(id)
    if (!shot) return undefined
    if (shot.jobId) this.studio.cancelJob(shot.jobId)
    return this.store.updateShot(id, { status: 'draft', jobId: '', error: '' })
  }

  /**
   * 把素材库里的图片、视频或音频放到画布上，作为已有内容的节点。
   * @param projectId - 项目标识。
   * @param assetId - 素材标识。
   * @param x - 节点横坐标。
   * @param y - 节点纵坐标。
   * @returns 新镜头。
   */
  shotFromAsset(projectId: string, assetId: string, x: number, y: number): Shot {
    const asset = this.assets.get(assetId)
    if (!asset) throw new CanvasRequestError(404, '素材不存在或已被删除')
    const nodeType = typeForAsset(asset.kind)
    if (!nodeType) throw new CanvasRequestError(400, '只能插入图片、视频或音频素材；文档请用文本或表格节点')
    const shot = this.store.createShot({
      projectId,
      x,
      y,
      type: nodeType,
      prompt: asset.prompt || asset.title,
      duration: typeof asset.params.duration === 'number' ? asset.params.duration : undefined,
    })
    return this.store.updateShot(shot.id, { status: 'ready', assetIds: [assetId], error: '' }) ?? shot
  }

  /**
   * 把本地上传的文件转成画布节点：图片、视频、音频都直接成为已就绪节点。
   * @param projectId - 项目标识。
   * @param filename - 原始文件名，用作节点标题。
   * @param contentBase64 - 文件内容的 base64 编码。
   * @param x - 节点横坐标。
   * @param y - 节点纵坐标。
   * @returns 新镜头。
   */
  uploadShot(projectId: string, filename: string, contentBase64: string, x: number, y: number): Shot {
    const bytes = Buffer.from(contentBase64, 'base64')
    if (bytes.length === 0) throw new CanvasRequestError(400, '上传内容为空')
    if (bytes.length > MAX_UPLOAD_BYTES) throw new CanvasRequestError(413, '单个文件不能超过 24MB')
    const asset = this.assets.put({
      bytes,
      title: filename.replace(/\.[^.]+$/, '').trim() || '本地素材',
      source: 'upload',
      params: { originalName: filename },
    })
    const nodeType = typeForAsset(asset.kind)
    if (!nodeType) throw new CanvasRequestError(400, '只支持上传图片（png/jpg/webp/gif）、视频（mp4）与音频（mp3/wav）')
    const shot = this.store.createShot({ projectId, x, y, type: nodeType, prompt: asset.title })
    return this.store.updateShot(shot.id, { status: 'ready', assetIds: [asset.id], error: '' }) ?? shot
  }

  /** 批量写入画布坐标，用于框选拖动与自动整理。 */
  updatePositions(items: Array<{ id: string; x: number; y: number }>): Shot[] {
    return this.store.updatePositions(items)
  }

  /**
   * 为整张画布中还没有画面或生成失败的图片、视频节点排队。
   * @param projectId - 项目标识。
   * @returns 已排队与跳过的镜头数。
   */
  async generateProject(projectId: string): Promise<{ queued: number; skipped: number }> {
    const shots = this.store.listShots(projectId)
    let queued = 0
    let skipped = 0
    for (const shot of shots) {
      if (
        (shot.type !== 'image' && shot.type !== 'video') ||
        !shot.prompt.trim() ||
        shot.status === 'generating' ||
        (shot.status === 'ready' && shot.assetIds.length > 0)
      ) {
        skipped += 1
        continue
      }
      await this.generateShot(shot.id, 1)
      queued += 1
    }
    return { queued, skipped }
  }
}

/** 视频模型没有声明档位时的兜底时长。 */
const DEFAULT_VIDEO_DURATIONS = [6, 10]

/** 视频模型没有声明档位时的兜底清晰度。 */
const DEFAULT_VIDEO_RESOLUTIONS = ['768P', '1080P']

/**
 * 把创作中心返回的视频模型配置收敛为画布能力。
 * @param value - `studio.overview().videoProfiles`。
 * @returns 视频能力；没有配置视频模型时 `configured` 为 false。
 */
export function videoCapabilityOf(value: unknown): CanvasVideoCapability {
  const rows = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []
  const profiles: CanvasVideoProfileCapability[] = rows.map((row) => ({
    id: String(row.id),
    model: String(row.model ?? ''),
    providerLabel: String(row.providerLabel ?? '视频模型服务'),
    durations: numbersOf(row.durations, DEFAULT_VIDEO_DURATIONS),
    resolutions: stringsOf(row.resolutions, DEFAULT_VIDEO_RESOLUTIONS),
    supportsFirstFrame: row.supportsFirstFrame !== false,
  }))
  const active = profiles[0]
  return {
    configured: profiles.length > 0,
    profileId: active?.id ?? '',
    model: active?.model ?? '',
    providerLabel: active?.providerLabel ?? '',
    durations: active?.durations ?? DEFAULT_VIDEO_DURATIONS,
    resolutions: active?.resolutions ?? DEFAULT_VIDEO_RESOLUTIONS,
    supportsFirstFrame: active?.supportsFirstFrame ?? false,
    profiles,
  }
}

/** 读取数值档位；缺项或全非法时用兜底值。 */
function numbersOf(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) return fallback
  const list = value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item))
  return list.length ? list : fallback
}

/** 读取文本档位；缺项或全空时用兜底值。 */
function stringsOf(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback
  const list = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  return list.length ? list : fallback
}

/**
 * 把节点上选的时长收敛到模型支持的档位：优先取相同值，否则取最接近的一档。
 * @param supported - 模型支持的时长档位。
 * @param wanted - 节点上保存的时长。
 * @returns 实际提交给模型的时长。
 */
export function closestDuration(supported: number[], wanted: number): number {
  const options = supported.length ? supported : DEFAULT_VIDEO_DURATIONS
  let best = options[0] ?? 6
  if (!Number.isFinite(wanted)) return best
  for (const value of options) {
    if (Math.abs(value - wanted) < Math.abs(best - wanted)) best = value
  }
  return best
}

/**
 * 把节点上选的清晰度收敛到模型支持的档位。
 * @param supported - 模型支持的清晰度档位。
 * @param wanted - 节点上保存的清晰度。
 * @returns 实际提交给模型的清晰度。
 */
export function closestResolution(supported: string[], wanted: string): string {
  const options = supported.length ? supported : DEFAULT_VIDEO_RESOLUTIONS
  if (options.includes(wanted)) return wanted
  return options[options.length - 1] ?? '768P'
}

/**
 * 把素材种类映射为节点类型。
 * @param kind - 素材种类。
 * @returns 节点类型；文档素材没有对应节点时为 undefined。
 */
function typeForAsset(kind: string): ShotType | undefined {
  if (kind === 'image') return 'image'
  if (kind === 'video') return 'video'
  if (kind === 'audio') return 'audio'
  return undefined
}

export const name = 'custom-canvas'

export default StoryboardService
