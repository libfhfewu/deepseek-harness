import { Service, type Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CallLedger } from '../../wuli/call-ledger.ts'
import { saveMarkdownToKb } from '../../wuli/kb-writer.ts'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type AttachmentStore from '../../../../packages/attachment/attachment/src/index.ts'
import type { ImageAttachmentRef, ImageMediaType } from '../../../../packages/attachment/attachment/src/index.ts'
import type { AssetsService } from '../../assets/src/index.ts'
import { sniffFile } from '../../assets/src/store.ts'
import type { AssetMeta } from '../../assets/src/types.ts'
import type { StudioService } from '../../studio/src/index.ts'
import { findReusableAsset } from './cache.ts'
import { mergeSubjectContext, normalizeSemanticKey, SemanticTtlCache } from './prompt-opt.ts'
import { collectRenderShots, extractVideoKeyframesGrid, extractVideoLastFrame, locateFfmpeg, renderSegments, type RenderSegment, type SubtitleStylePreset } from './render.ts'
import { parsePlan, PLAN_SYSTEM_PROMPT, type PlanResult } from './plan.ts'
import { CRITIQUE_SYSTEM_PROMPT, parseCritique, type CritiqueResult } from './critique.ts'
import { StoryboardStore } from './store.ts'
import { isShotType, type CanvasConfig, type Project, type Shot, type ShotInput, type ShotPatch, type ShotType } from './types.ts'
import {
  handleCanvasApiRequest,
  handleCanvasPageRequest,
  CanvasRequestError,
  type RenderApiOptions,
} from './web-api.ts'

/** 本地上传单个文件的体积上限。 */
const MAX_UPLOAD_BYTES = 24 * 1024 * 1024

/** 对话模型的最小接口：只用到默认路由、调用配置与流式补全。 */
interface ChatRuntime {
  controller: { catalog(): Promise<{ default?: { provider?: string; model?: string } }> }
  llm: {
    resolveCallConfig(input: { provider: string; model: string }): Promise<{ provider: string; model: string }>
    stream(input: {
      provider: string
      model: string
      system: string
      messages: Array<{
        role: 'user'
        content: Array<{ type: 'text'; text: string } | { type: 'image'; attachment: ImageAttachmentRef }>
      }>
      maxTokens: number
      signal: AbortSignal
    }): AsyncIterable<{ type: string; text?: string }>
  }
}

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
  /** 语音合成能力，来自系统设置里的「语音合成」模型配置。 */
  speech: CanvasSpeechCapability
}

/** 一套可用的语音合成模型配置，来自创造中心。 */
export interface CanvasSpeechProfileCapability {
  id: string
  model: string
  providerLabel: string
}

/** 画布音频节点依赖的语音合成能力；没有配置时为 `configured: false`。 */
export interface CanvasSpeechCapability {
  configured: boolean
  profiles: CanvasSpeechProfileCapability[]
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

/** 正在进行的异步成片导出任务。 */
export interface RenderTaskView {
  id: string
  projectId: string
  status: 'running' | 'succeeded' | 'failed' | 'canceled'
  done: number
  total: number
  cachedSegments?: number
  asset?: AssetMeta
  srtAssetId?: string
  segments?: number
  error?: string
  updatedAt: number
}

interface InternalRenderTask extends RenderTaskView {
  controller: AbortController
}

/**
 * 视频创作画布服务：托管项目/分镜数据、无限画布布局与逐镜生成。
 *
 * 生成能力不在此重复实现：图片镜头排队到创作中心的图片任务队列，视频镜头排队到
 * 视频任务队列，任务结束后由本服务把结果素材回填到镜头；配音与成片合成同样由本服务编排。
 * 复用同一份分镜数据。
 */
export class StoryboardService extends Service<CanvasConfig> {
  static readonly inject = ['assets', 'studio']

  private readonly assets: AssetsService
  private readonly studio: StudioService
  readonly store: StoryboardStore
  /** ffmpeg 路径；空字符串表示从 PATH 与常见安装目录查找。 */
  private readonly ffmpegPath: string
  /** 片段级渲染缓存目录，默认落在数据库同级 render-cache/ 下。 */
  private readonly renderCacheDir: string
  /** 相邻知识库 SQLite 路径，用于一键将分镜表与旁白沉淀进知识库。 */
  private readonly kbDbPath: string
  /** 跨插件共享的统一调用账本（workbench/ledger.sqlite）。 */
  private readonly ledger: CallLedger
  /** AI 分镜与镜头评审语义缓存（TTL 1 小时，零新依赖）。 */
  private readonly planCache = new SemanticTtlCache<PlanResult>(60 * 60 * 1000, 64)
  private readonly critiqueCache = new SemanticTtlCache<CritiqueResult>(60 * 60 * 1000, 64)
  /** 累计省 Token 与缓存复用统计（启动时从 SQLite 恢复）。 */
  private optStats = {
    compressedChars: 0,
    savedPromptTokens: 0,
    llmCacheHits: 0,
    genCacheHits: 0,
  }
  /** 启用了上游完成后自动推进下游接力的项目集合。 */
  private readonly autoChainProjects = new Set<string>()
  private readonly advancingProjects = new Set<string>()
  private chat?: ChatRuntime
  private attachments?: AttachmentStore
  /** 正在进行的同步配音请求，用于支持取消与卸载清理。 */
  private readonly activeAudio = new Map<string, AbortController>()
  /** 正在进行或最近完成的异步成片导出任务。 */
  private readonly renderTasks = new Map<string, InternalRenderTask>()

  constructor(ctx: Context, config: CanvasConfig) {
    super(ctx, 'storyboard')
    if (!config?.dbPath?.trim()) throw new Error('[canvas] 配置缺少必填项 dbPath')
    this.assets = ctx.assets as AssetsService
    this.studio = ctx.studio as StudioService
    this.store = new StoryboardStore(config.dbPath)
    this.optStats = this.store.getOptStats()
    const interrupted = this.store.markInterruptedSyncShots()
    this.ffmpegPath = config.ffmpegPath?.trim() ?? ''
    this.renderCacheDir = join(dirname(config.dbPath), 'render-cache')
    this.kbDbPath = join(dirname(dirname(config.dbPath)), 'kb', 'kb.sqlite')
    this.ledger = new CallLedger(join(dirname(dirname(config.dbPath)), 'workbench', 'ledger.sqlite'))

    ctx.effect(() => {
      console.log(`[canvas] 视频创作画布已就绪 | ${config.dbPath}${interrupted ? ` | 清理中断节点 ${interrupted} 个` : ''}`)
      return () => {
        for (const controller of this.activeAudio.values()) controller.abort()
        this.activeAudio.clear()
        for (const task of this.renderTasks.values()) task.controller.abort()
        this.renderTasks.clear()
        this.store.close()
        this.ledger.close()
        console.log('[canvas] 视频创作画布已关闭')
      }
    })
    ctx.inject(['webServer'], (host) => this.registerWeb(host))
    ctx.inject(['modelController', 'llm'], (host) => {
      this.chat = {
        controller: host.modelController as ChatRuntime['controller'],
        llm: host.llm as ChatRuntime['llm'],
      }
      host.effect(() => () => {
        this.chat = undefined
      })
    })
    ctx.inject(['attachments'], (host) => {
      this.attachments = host.attachments as AttachmentStore
      host.effect(() => () => {
        this.attachments = undefined
      })
    })
    ctx.inject(['tools'], (host) => this.registerTools(host))
  }

  /** 注册对话内视频创作工具，使 Agent 可直接编排分镜、批量生成并导出成片。 */
  private registerTools(host: Context): void {
    const tools = (host as Context & { tools: { register: (tool: unknown) => () => void } }).tools
    host.effect(() =>
      tools.register(
        defineTool({
          name: 'canvas_list_projects',
          description: '列出视频创作画布中的所有项目及镜头统计（总数、已就绪、生成中、失败）。',
          parameters: {},
          output: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                projects: {
                  type: 'array',
                  required: true,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      id: { type: 'string', required: true },
                      title: { type: 'string', required: true },
                      ratio: { type: 'string', required: true },
                      total: { type: 'number', required: true },
                      ready: { type: 'number', required: true },
                      generating: { type: 'number', required: true },
                      failed: { type: 'number', required: true },
                    },
                  },
                },
              },
            },
            render: (_args, value) => {
              if (value.projects.length === 0) return '当前还没有视频创作项目，可调用 canvas_create_storyboard 新建。'
              return value.projects
                .map((p) => `- ${p.title} (${p.id}) | ${p.ratio} | 镜头 ${p.total}（就绪 ${p.ready} / 生成中 ${p.generating} / 失败 ${p.failed}）`)
                .join('\n')
            },
          },
          execute: async () => ({
            projects: this.listProjects().map((p) => ({
              id: p.id,
              title: p.title,
              ratio: p.ratio,
              total: p.stats.total,
              ready: p.stats.ready,
              generating: p.stats.generating,
              failed: p.stats.failed,
            })),
          }),
        }),
      ),
    )

    host.effect(() =>
      tools.register(
        defineTool({
          name: 'canvas_create_storyboard',
          description: '在视频创作画布中新建项目并批量创建分镜节点（可选附带旁白音频节点并自动连线）。传入 shots 可直接创建自定义分镜；否则传 idea 自动调用对话模型拆分分镜。',
          parameters: {
            title: { type: 'string', description: '项目标题，可留空自动生成。' },
            ratio: { type: 'string', description: '成片画幅比例：16:9、9:16、1:1、4:3 或 3:4，默认 16:9。' },
            idea: { type: 'string', description: '一句话创意；当未传 shots 时据此自动拆解分镜。' },
            count: { type: 'number', description: '自动拆解时的镜头数量（1–10），默认 5。' },
            shots: {
              type: 'array',
              description: '可选自定义分镜列表，传入后跳过自动拆解。',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  type: { type: 'string', required: true, description: 'image 或 video' },
                  prompt: { type: 'string', required: true, description: '画面提示词' },
                  duration: { type: 'number', description: '镜头时长（秒）' },
                  ref: { type: 'number', description: '参考前面第几个镜头（从 1 开始），0 表示不参考' },
                  narration: { type: 'string', description: '可选旁白台词，自动创建连线的音频节点' },
                },
              },
            },
          },
          output: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                projectId: { type: 'string', required: true },
                title: { type: 'string', required: true },
                shotCount: { type: 'number', required: true },
                audioCount: { type: 'number', required: true },
                canvasUrl: { type: 'string', required: true },
              },
            },
            render: (_args, value) =>
              `已创建项目「${value.title}」(${value.projectId})：${value.shotCount} 个镜头、${value.audioCount} 条旁白节点。可在画布中查看：${value.canvasUrl}`,
          },
          execute: async (args) => {
            const rawShots = Array.isArray(args.shots) ? args.shots : undefined
            let planTitle = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : ''
            let shotsToCreate: Array<{ type: 'image' | 'video'; prompt: string; duration: number; ref: number; narration?: string }>
            if (rawShots && rawShots.length > 0) {
              shotsToCreate = rawShots.slice(0, 12).map((row) => ({
                type: row.type === 'video' ? 'video' : 'image',
                prompt: String(row.prompt ?? '').trim(),
                duration: typeof row.duration === 'number' && Number.isFinite(row.duration) ? row.duration : row.type === 'video' ? 6 : 3,
                ref: typeof row.ref === 'number' && Number.isInteger(row.ref) ? row.ref : 0,
                narration: typeof row.narration === 'string' && row.narration.trim() ? row.narration.trim() : undefined,
              })).filter((row) => row.prompt.length > 0)
            } else {
              const idea = typeof args.idea === 'string' ? args.idea.trim() : ''
              if (!idea) throw new Error('请至少提供 idea 或 shots 参数')
              const plan = await this.planStoryboard(idea, typeof args.count === 'number' ? args.count : 5)
              if (!planTitle) planTitle = plan.title
              shotsToCreate = plan.shots
            }
            const ratio = typeof args.ratio === 'string' && /^\d{1,2}:\d{1,2}$/.test(args.ratio.trim()) ? args.ratio.trim() : '16:9'
            const project = this.store.createProject(planTitle || '未命名分镜项目', ratio)
            const createdIds: string[] = []
            let audioCount = 0
            for (let index = 0; index < shotsToCreate.length; index += 1) {
              const item = shotsToCreate[index]
              if (!item) continue
              const x = 60 + index * 360
              const y = 80
              const refShotId = item.ref >= 1 && item.ref <= createdIds.length ? createdIds[item.ref - 1] ?? '' : ''
              const shot = this.store.createShot({
                projectId: project.id,
                x,
                y,
                type: item.type,
                prompt: item.prompt,
                duration: item.duration,
                refShotId,
              })
              createdIds.push(shot.id)
              if (item.narration) {
                this.store.createShot({
                  projectId: project.id,
                  x,
                  y: y + 340,
                  type: 'audio',
                  text: item.narration,
                  refShotId: shot.id,
                })
                audioCount += 1
              }
            }
            return {
              projectId: project.id,
              title: project.title,
              shotCount: createdIds.length,
              audioCount,
              canvasUrl: '/canvas',
            }
          },
        }),
      ),
    )

    host.effect(() =>
      tools.register(
        defineTool({
          name: 'canvas_generate_project',
          description: '为指定视频画布项目中尚未生成或失败的图片/视频镜头批量排队生成（依赖未就绪的参考镜头会自动顺延跳过）。',
          parameters: {
            projectId: { type: 'string', required: true, description: '目标项目 ID（可从 canvas_list_projects 获取）。' },
          },
          output: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                queued: { type: 'number', required: true },
                skipped: { type: 'number', required: true },
                deferred: { type: 'number', required: true },
              },
            },
            render: (_args, value) =>
              `已排队 ${value.queued} 个镜头，跳过 ${value.skipped} 个${value.deferred > 0 ? `（含 ${value.deferred} 个等待参考镜头完成）` : ''}。`,
          },
          execute: async (args) => this.generateProject(String(args.projectId)),
        }),
      ),
    )

    host.effect(() =>
      tools.register(
        defineTool({
          name: 'canvas_render_film',
          description: '将指定视频项目中有素材的镜头按序号拼接为 MP4 成片并存入素材库，同时自动归档 SRT 字幕文件。',
          parameters: {
            projectId: { type: 'string', required: true, description: '目标项目 ID。' },
            ratio: { type: 'string', description: '画幅比例：16:9 / 9:16 / 1:1 / 4:3 / 3:4。' },
            resolution: { type: 'string', description: '清晰度：720P 或 1080P。' },
            transition: { type: 'string', description: '转场效果：none、fade 或 xfade（推荐交叉叠化）。' },
            imageMotion: { type: 'string', description: '静态图片动态运镜：none 或 kenburns。' },
            normalizeAudio: { type: 'boolean', description: '是否启用 loudnorm 响度均衡（默认 true）。' },
            duckBgm: { type: 'boolean', description: '是否启用 BGM 人声闪避（默认 true）。' },
            burnSubtitles: { type: 'boolean', description: '是否将台词生成 ASS 动效字幕烧录进画面。' },
            subtitleStyle: { type: 'string', description: '字幕样式预设：clean / box / highlight / vertical。' },
            bgmAssetId: { type: 'string', description: '可选全局 BGM 音频素材 ID。' },
            bgmVolume: { type: 'number', description: '可选 BGM 音量（0.01–1.0）。' },
          },
          output: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                assetId: { type: 'string', required: true },
                previewUrl: { type: 'string', required: true },
                segments: { type: 'number', required: true },
                srtAssetId: { type: 'string' },
              },
            },
            render: (_args, value) =>
              `成片导出完成（${value.segments} 个镜头），素材 ID：${value.assetId}，预览地址：${value.previewUrl}${value.srtAssetId ? `，字幕素材 ID：${value.srtAssetId}` : ''}`,
          },
          execute: async (args) => {
            const transition = args.transition === 'xfade' ? 'xfade' : args.transition === 'fade' ? 'fade' : 'none'
            const subtitleStyle: SubtitleStylePreset =
              args.subtitleStyle === 'box' || args.subtitleStyle === 'highlight' || args.subtitleStyle === 'vertical'
                ? args.subtitleStyle
                : 'clean'
            const result = await this.renderFilm(String(args.projectId), {
              ratio: typeof args.ratio === 'string' ? args.ratio : undefined,
              resolution: typeof args.resolution === 'string' ? args.resolution : undefined,
              transition,
              imageMotion: args.imageMotion === 'kenburns' ? 'kenburns' : 'none',
              normalizeAudio: args.normalizeAudio !== false,
              duckBgm: args.duckBgm !== false,
              burnSubtitles: args.burnSubtitles === true,
              subtitleStyle,
              bgmAssetId: typeof args.bgmAssetId === 'string' ? args.bgmAssetId : undefined,
              bgmVolume: typeof args.bgmVolume === 'number' ? args.bgmVolume : undefined,
            })
            return {
              assetId: result.asset.id,
              previewUrl: `/studio-api/asset?id=${encodeURIComponent(result.asset.id)}`,
              segments: result.segments,
              srtAssetId: result.srtAssetId,
            }
          },
        }),
      ),
    )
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
      projectBundle: (id: string, lite?: boolean) => this.projectBundle(id, lite),
      createShot: (input: ShotInput) => this.createShot(input),
      updateShot: (id: string, patch: ShotPatch) => this.store.updateShot(id, patch),
      deleteShot: (id: string) => this.store.deleteShot(id),
      generateShot: (id: string, count?: number, options?: { force?: boolean }) => this.generateShot(id, count, options),
      generateProject: (id: string, options?: { autoChain?: boolean }) => this.generateProject(id, options),
      estimateProjectGeneration: (id: string) => this.estimateProjectGeneration(id),
      syncProjectToKb: (id: string) => this.syncProjectToKb(id),
      listGlobalSubjects: () => this.store.listGlobalSubjects(),
      saveGlobalSubject: (input: { id?: string; name: string; appearance?: string; refAssetIds?: string[] }) =>
        this.store.saveGlobalSubject(input),
      deleteGlobalSubject: (id: string) => this.store.deleteGlobalSubject(id),
      chainVideoLastFrame: (id: string) => this.chainVideoLastFrame(id),
      renderFilm: (id: string, opts?: string | RenderApiOptions) => this.renderFilm(id, opts),
      startRender: (id: string, opts?: string | RenderApiOptions) => this.startRender(id, opts),
      getRender: (taskId: string) => this.getRender(taskId),
      cancelRender: (taskId: string) => this.cancelRender(taskId),
      planStoryboard: (idea: string, count?: number) => this.planStoryboard(idea, count),
      critiqueShot: (id: string) => this.critiqueShot(id),
      duplicateShot: (id: string, x?: number, y?: number) => this.duplicateShot(id, x, y),
      cancelShot: (id: string) => this.cancelShot(id),
      shotFromAsset: (projectId: string, assetId: string, x: number, y: number) =>
        this.shotFromAsset(projectId, assetId, x, y),
      uploadShot: (projectId: string, filename: string, contentBase64: string, x: number, y: number) =>
        this.uploadShot(projectId, filename, contentBase64, x, y),
      updatePositions: (items: Array<{ id: string; x: number; y: number }>) => this.updatePositions(items),
      tokenStats: () => ({ ...this.optStats }),
      capability: () => this.capability(),
    }
  }

  /** 将指定画布项目的分镜、角色设定与旁白台词沉淀到个人知识库「视频分镜归档」。 */
  syncProjectToKb(projectId: string): { docId: string; collectionId: string; replaced: boolean; title: string } {
    const project = this.store.getProject(projectId)
    if (!project) throw new CanvasRequestError(404, '项目不存在')
    const shots = this.store.listShots(projectId)
    if (!shots.length) throw new CanvasRequestError(409, '该项目还没有可沉淀的镜头')
    const lines = [
      `# ${project.title}（画幅 ${project.ratio || '16:9'}）`,
      '',
      ...shots.map((s) => {
        const heading = `## #${s.seq} [${s.type}]`
        const body = [
          s.prompt ? `提示词：${s.prompt}` : '',
          s.text ? `台词/正文：${s.text}` : '',
          `时长：${s.duration}s · 状态：${s.status}`,
        ].filter(Boolean).join('\n')
        return `${heading}\n${body}`
      }),
    ]
    const saved = saveMarkdownToKb(this.kbDbPath, {
      collectionName: '视频分镜归档',
      sourcePath: `canvas://project/${project.id}`,
      title: `分镜归档 · ${project.title}`,
      markdown: lines.join('\n\n'),
    })
    return { ...saved, title: `分镜归档 · ${project.title}` }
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
  async projectBundle(id: string, lite = false): Promise<
    | {
        project: Project
        shots: Shot[]
        stats: ReturnType<StoryboardStore['stats']>
        pipelineActive?: boolean
        capability?: CanvasCapability
      }
    | undefined
  > {
    const project = this.store.getProject(id)
    if (!project) return undefined
    const shots = this.reconcile(this.store.listShots(id))
    const stats = this.store.stats(id)
    const pipelineActive = this.autoChainProjects.has(id)
    if (lite) return { project, shots, stats, pipelineActive }
    return {
      project,
      shots,
      stats,
      pipelineActive,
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
    const speech = speechCapabilityOf(overview.speechProfiles)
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
        speech,
      }
    }
    return {
      ...active,
      configured: true,
      profileId: active.id,
      supportsReferenceLines: active.supportsReference,
      profiles,
      video,
      speech,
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

  /** 同步累加省 Token 指标到内存与 SQLite。 */
  private addOptStat(key: 'compressedChars' | 'savedPromptTokens' | 'llmCacheHits' | 'genCacheHits', delta: number): void {
    const safe = Math.trunc(delta)
    if (safe <= 0) return
    this.optStats[key] += safe
    this.store.incrementOptStat(key, safe)
  }

  /** 判断某节点的参考上游是否已产出可用素材。 */
  private isRefReady(refShot: Shot | undefined): boolean {
    if (!refShot) return true
    return refShot.type === 'subject'
      ? refShot.refAssetIds.length > 0 || refShot.assetIds.length > 0
      : refShot.assetIds.length > 0
  }

  /** 当项目处于自动拓扑推进模式时，上游完成后自动排队已解锁的草稿下游节点。 */
  private async advancePipeline(projectId: string): Promise<void> {
    if (!this.autoChainProjects.has(projectId) || this.advancingProjects.has(projectId)) return
    this.advancingProjects.add(projectId)
    try {
      const shots = this.store.listShots(projectId)
      const byId = new Map(shots.map((row) => [row.id, row]))
      let launched = 0
      let remainingDeferred = 0
      let hasGenerating = shots.some((row) => row.status === 'generating')
      for (const shot of shots) {
        if (shot.status !== 'draft') continue
        const isVisual = (shot.type === 'image' || shot.type === 'video') && shot.prompt.trim().length > 0
        const isAudio = shot.type === 'audio' && (shot.text || shot.prompt).trim().length > 0
        if (!isVisual && !isAudio) continue
        if (!shot.refShotId) continue
        const refShot = byId.get(shot.refShotId)
        if (!this.isRefReady(refShot)) {
          remainingDeferred += 1
          continue
        }
        try {
          await this.generateShot(shot.id, 1)
          launched += 1
          hasGenerating = true
        } catch {
          // 下游单个节点配置缺失或报错时，不阻断其它已解锁节点。
        }
      }
      if (!hasGenerating && launched === 0 && remainingDeferred === 0) {
        this.autoChainProjects.delete(projectId)
      }
    } finally {
      this.advancingProjects.delete(projectId)
    }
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
    const unlockedProjects = new Set<string>()
    const nextShots = shots.map((shot) => {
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
        unlockedProjects.add(shot.projectId)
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
    for (const projectId of unlockedProjects) {
      if (this.autoChainProjects.has(projectId)) void this.advancePipeline(projectId)
    }
    for (const projectId of new Set(nextShots.map((s) => s.projectId))) {
      if (
        this.autoChainProjects.has(projectId) &&
        !nextShots.some((s) => s.projectId === projectId && s.status === 'generating') &&
        !unlockedProjects.has(projectId)
      ) {
        this.autoChainProjects.delete(projectId)
      }
    }
    return nextShots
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

  /** 尝试复用同项目内参数指纹完全一致且素材仍存在的就绪结果，避免重复烧钱调 API。 */
  private tryReuseCachedShot(shot: Shot, modelKey: string, force?: boolean): (Shot & { cacheHit?: boolean }) | undefined {
    if (force) return undefined
    const peers = this.store.listShots(shot.projectId)
    const hit = findReusableAsset(peers, shot, modelKey, (assetId) => Boolean(this.assets.locate(assetId)))
    if (!hit) return undefined
    const updated = this.store.updateShot(shot.id, {
      status: 'ready',
      assetIds: hit.assetIds,
      jobId: '',
      error: '',
    }) ?? shot
    this.addOptStat('genCacheHits', 1)
    return { ...updated, cacheHit: true }
  }

  /**
   * 为单个镜头排队一次生成：图片镜头生图，视频镜头生视频，音频镜头合成配音。
   * 未指定 `force: true` 且命中参数指纹缓存时直接复用已有素材，零额外额度消耗。
   * @param id - 镜头标识。
   * @param count - 生成张数，默认 1；视频节点每次固定 1 条。
   * @param options - 生成选项，`force: true` 跳过参数缓存强制重新抽卡。
   * @returns 更新后的镜头（命中缓存时附带 `cacheHit: true`）。
   */
  async generateShot(id: string, count?: number, options?: { force?: boolean }): Promise<Shot & { cacheHit?: boolean }> {
    const shot = this.store.getShot(id)
    if (!shot) throw new CanvasRequestError(404, '镜头不存在，请刷新画布')
    if (shot.type === 'video') return this.generateVideoShot(shot, options?.force)
    if (shot.type === 'audio') return this.generateAudioShot(shot, options?.force)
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
    const cached = this.tryReuseCachedShot(shot, `${profile.id}:${profile.model}`, options?.force)
    if (cached) return cached
    const refShot = shot.refShotId ? this.store.getShot(shot.refShotId) : undefined
    const mergedPrompt = mergeSubjectContext(shot, refShot)
    this.addOptStat('compressedChars', mergedPrompt.savedChars)
    this.addOptStat('savedPromptTokens', mergedPrompt.estimatedSavedTokens)
    const sizeId = this.resolveSize(shot, profile)
    const referenceId = this.referenceAsset(shot, profile.supportsReference, profile.presetLabel)
    const amount = count ?? shot.params.count
    const job = await this.studio.generate({
      prompt: mergedPrompt.prompt || shot.prompt,
      negativePrompt: shot.negativePrompt,
      sizeId,
      count: Math.min(Math.max(Math.trunc(amount), 1), Math.max(profile.maxCount, 1)),
      referenceId,
      profileId: profile.id,
    })
    return this.store.updateShot(id, { status: 'generating', jobId: job.id, size: sizeId, error: '' }) ?? shot
  }

  /**
   * 把音频节点的台词读成配音并写回素材库。
   * @param shot - 目标音频节点。
   * @param force - 是否跳过参数缓存强制重新合成。
   * @returns 更新后的镜头。
   */
  private async generateAudioShot(shot: Shot, force?: boolean): Promise<Shot & { cacheHit?: boolean }> {
    const text = (shot.text || shot.prompt).trim()
    if (!text) throw new CanvasRequestError(400, '音频节点需要先在正文写台词')
    const speech = (await this.capability()).speech
    if (!speech.configured) {
      throw new CanvasRequestError(409, '尚未配置语音合成模型，请先在「系统设置 → 模型 → 语音合成」中添加')
    }
    const cached = this.tryReuseCachedShot(shot, shot.params.speechModelId || speech.profiles[0]?.id || '', force)
    if (cached) return cached
    this.activeAudio.get(shot.id)?.abort()
    const controller = new AbortController()
    this.activeAudio.set(shot.id, controller)
    this.store.updateShot(shot.id, { status: 'generating', error: '' })
    try {
      const audio = await this.studio.synthesizeSpeech({
        text,
        profileId: shot.params.speechModelId,
        voice: shot.params.voice || undefined,
        speed: shot.params.speed,
        signal: controller.signal,
      })
      if (controller.signal.aborted) {
        return this.store.updateShot(shot.id, { status: 'draft', error: '' }) ?? shot
      }
      const asset = this.assets.put({
        bytes: audio.bytes,
        kind: 'audio',
        mime: audio.mediaType,
        ext: audio.ext,
        title: `${text.slice(0, 16)}${text.length > 16 ? '…' : ''}`,
        provider: 'canvas',
        model: audio.model,
        source: 'generated',
        params: { projectId: shot.projectId },
      })
      return (
        this.store.updateShot(shot.id, {
          status: 'ready',
          assetIds: [...shot.assetIds, asset.id],
          error: '',
        }) ?? shot
      )
    } catch (error) {
      if (controller.signal.aborted) {
        return this.store.updateShot(shot.id, { status: 'draft', error: '' }) ?? shot
      }
      const message = error instanceof Error ? error.message : String(error)
      this.store.updateShot(shot.id, { status: 'failed', error: message })
      throw error instanceof CanvasRequestError ? error : new CanvasRequestError(502, message)
    } finally {
      if (this.activeAudio.get(shot.id) === controller) this.activeAudio.delete(shot.id)
    }
  }

  /**
   * 为一个视频镜头排队生成：时长与清晰度收敛到所选模型支持的档位，
   * 参考镜头或 @ 引用的图片作为首帧。
   * @param shot - 目标视频节点。
   * @returns 更新后的镜头。
   */
  private async generateVideoShot(shot: Shot, force?: boolean): Promise<Shot & { cacheHit?: boolean }> {
    if (!shot.prompt.trim()) throw new CanvasRequestError(400, '该镜头还没有提示词')
    const video = (await this.capability()).video
    if (!video.configured) {
      throw new CanvasRequestError(409, '尚未配置视频生成模型，请先在「系统设置 → 模型 → 视频生成」中添加')
    }
    const cached = this.tryReuseCachedShot(shot, shot.params.videoModelId || video.profileId || '', force)
    if (cached) return cached
    const wanted = shot.params.videoModelId
    const profile = wanted
      ? video.profiles.find((row) => row.id === wanted)
      : video.profiles[0]
    if (!profile) throw new CanvasRequestError(409, '节点上选的视频模型已被删除，请重新选择')
    const refShot = shot.refShotId ? this.store.getShot(shot.refShotId) : undefined
    const mergedPrompt = mergeSubjectContext(shot, refShot)
    this.addOptStat('compressedChars', mergedPrompt.savedChars)
    this.addOptStat('savedPromptTokens', mergedPrompt.estimatedSavedTokens)
    const duration = closestDuration(profile.durations, shot.duration)
    const resolution = closestResolution(profile.resolutions, shot.params.resolution)
    const project = this.store.getProject(shot.projectId)
    const ratio = (shot.params.ratio && shot.params.ratio !== 'auto' ? shot.params.ratio : project?.ratio) || ''
    const referenceId = this.referenceAsset(shot, profile.supportsFirstFrame, profile.providerLabel)
    const job = await this.studio.generate({
      kind: 'video',
      prompt: mergedPrompt.prompt || shot.prompt,
      duration,
      resolution,
      ratio,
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
      // 引用 subject 角色资产包时，直接取其定妆参考图锁脸锁衣服。
      const assetId = source.type === 'subject'
        ? (source.refAssetIds.find((id) => this.assets.get(id)?.kind === 'image') ?? source.assetIds[source.assetIds.length - 1] ?? '')
        : (source.assetIds[source.assetIds.length - 1] ?? '')
      if (!assetId) {
        if (source.type === 'subject') {
          throw new CanvasRequestError(409, `主体「${source.text || '#' + source.seq}」还没有上传定妆参考图`)
        }
        throw new CanvasRequestError(409, `参考镜头 #${source.seq} 还没有图片，请先生成它`)
      }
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
    const audioController = this.activeAudio.get(id)
    if (audioController) {
      audioController.abort()
      this.activeAudio.delete(id)
    }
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
    const sniffed = sniffFile(bytes)
    const nodeType = typeForAsset(sniffed.kind)
    if (!nodeType) throw new CanvasRequestError(400, '只支持上传图片（png/jpg/webp/gif）、视频（mp4）与音频（mp3/wav）')
    const asset = this.assets.put({
      bytes,
      kind: sniffed.kind,
      mime: sniffed.mime,
      ext: sniffed.ext,
      title: filename.replace(/\.[^.]+$/, '').trim() || '本地素材',
      source: 'upload',
      params: { originalName: filename },
    })
    const shot = this.store.createShot({ projectId, x, y, type: nodeType, prompt: asset.title })
    return this.store.updateShot(shot.id, { status: 'ready', assetIds: [asset.id], error: '' }) ?? shot
  }

  /** 批量写入画布坐标，用于框选拖动与自动整理。 */
  updatePositions(items: Array<{ id: string; x: number; y: number }>): Shot[] {
    return this.store.updatePositions(items)
  }

  /**
   * 抽取视频节点最新视频的最后一帧入库，并在右侧创建接力视频节点（首帧自动引用该尾帧）。
   * @param shotId - 源视频节点标识。
   * @returns 新建的下游视频节点与抽取出的尾帧素材信息。
   */
  async chainVideoLastFrame(shotId: string): Promise<{ shot: Shot; frameAsset: AssetMeta }> {
    const source = this.store.getShot(shotId)
    if (!source) throw new CanvasRequestError(404, '镜头不存在')
    if (source.type !== 'video') throw new CanvasRequestError(400, '只有视频节点支持抽尾帧接力')
    const videoAssetId = source.assetIds[source.assetIds.length - 1]
    if (!videoAssetId) throw new CanvasRequestError(409, '该视频节点还没有生成的视频素材')
    const loc = this.assets.locate(videoAssetId)
    if (!loc) throw new CanvasRequestError(404, '视频文件已丢失')
    let bin: string
    try {
      bin = locateFfmpeg(this.ffmpegPath)
    } catch (error) {
      throw new CanvasRequestError(503, error instanceof Error ? error.message : String(error))
    }
    const png = await extractVideoLastFrame(bin, loc.path)
    if (!png || png.length === 0) throw new CanvasRequestError(500, '抽帧失败，请确认视频文件完整')
    const frameAsset = this.assets.put({
      bytes: png,
      kind: 'image',
      mime: 'image/png',
      ext: 'png',
      title: `镜头 #${source.seq} 尾帧`,
      source: 'frame-chain',
      params: { fromShotId: source.id, fromAssetId: videoAssetId },
    })
    const created = this.store.createShot({
      projectId: source.projectId,
      type: 'video',
      x: source.x + 360,
      y: source.y,
      prompt: source.prompt,
      text: source.text,
      duration: source.duration,
      params: { ...source.params },
      refShotId: source.id,
      refAssetId: frameAsset.id,
    })
    return { shot: created, frameAsset }
  }

  /**
   * 只读预估点击「生成全部」时的消耗与缓存命中数量，供前端确认闸门使用。
   * @param projectId - 项目标识。
   * @returns 图片张数、视频秒数、配音字数、缓存跳过数、跳过数与依赖顺延数。
   */
  async estimateProjectGeneration(projectId: string): Promise<{
    newImages: number
    newVideoSeconds: number
    newAudioChars: number
    cacheHits: number
    skipped: number
    deferred: number
  }> {
    const shots = this.store.listShots(projectId)
    const byId = new Map(shots.map((row) => [row.id, row]))
    const capability = await this.capability()
    let newImages = 0
    let newVideoSeconds = 0
    let newAudioChars = 0
    let cacheHits = 0
    let skipped = 0
    let deferred = 0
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
      if (shot.refShotId) {
        const refShot = byId.get(shot.refShotId)
        const refReady = refShot
          ? refShot.type === 'subject'
            ? refShot.refAssetIds.length > 0 || refShot.assetIds.length > 0
            : refShot.assetIds.length > 0
          : true
        if (refShot && !refReady) {
          skipped += 1
          deferred += 1
          continue
        }
      }
      const modelKey = shot.type === 'video'
        ? (shot.params.videoModelId || capability.video.profileId || '')
        : (() => {
            const p = capability.profiles.find((row) => row.id === shot.params.modelId) ?? capability.profiles[0]
            return p ? `${p.id}:${p.model}` : ''
          })()
      const hit = findReusableAsset(shots, shot, modelKey, (assetId) => Boolean(this.assets.locate(assetId)))
      if (hit) {
        cacheHits += 1
        continue
      }
      if (shot.type === 'image') newImages += Math.max(1, Math.min(4, Math.trunc(shot.params.count || 1)))
      if (shot.type === 'video') newVideoSeconds += Math.max(1, Number(shot.duration || 6))
    }
    return { newImages, newVideoSeconds, newAudioChars, cacheHits, skipped, deferred }
  }

  /**
   * 为整张画布中还没有画面或生成失败的图片、视频节点排队。
   * 依赖参考镜头尚未产出素材的节点会被顺延跳过，不中断其余独立镜头的排队。
   * @param projectId - 项目标识。
   * @returns 已排队、跳过、缓存复用与因依赖未就绪顺延的镜头数。
   */
  async generateProject(
    projectId: string,
    options?: { autoChain?: boolean },
  ): Promise<{ queued: number; skipped: number; deferred: number; cacheHits: number; pipelineActive?: boolean }> {
    const shots = this.store.listShots(projectId)
    const byId = new Map(shots.map((row) => [row.id, row]))
    let queued = 0
    let skipped = 0
    let deferred = 0
    let cacheHits = 0
    let firstError: unknown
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
      if (shot.refShotId) {
        const refShot = byId.get(shot.refShotId)
        if (refShot && !this.isRefReady(refShot)) {
          skipped += 1
          deferred += 1
          continue
        }
      }
      try {
        const res = await this.generateShot(shot.id, 1)
        if (res.cacheHit) cacheHits += 1
        else queued += 1
      } catch (error) {
        if (!firstError) firstError = error
        skipped += 1
      }
    }
    const autoChain = options?.autoChain !== false
    if (autoChain && deferred > 0 && (queued > 0 || shots.some((s) => s.status === 'generating'))) {
      this.autoChainProjects.add(projectId)
    } else if (!autoChain) {
      this.autoChainProjects.delete(projectId)
    }
    if (queued === 0 && cacheHits === 0 && deferred === 0 && firstError) throw firstError
    return { queued, skipped, deferred, cacheHits, pipelineActive: this.autoChainProjects.has(projectId) }
  }

  /** 校验并准备成片渲染所需的 ffmpeg 路径、片段列表与导出选项。 */
  private prepareRender(projectId: string, ratioOrOptions?: string | RenderApiOptions): {
    project: Project
    segments: RenderSegment[]
    bin: string
    ratio: string
    resolution: string
    transition: 'none' | 'fade' | 'xfade'
    imageMotion: 'none' | 'kenburns'
    normalizeAudio: boolean
    duckBgm: boolean
    burnSubtitles: boolean
    subtitleStyle: SubtitleStylePreset
    bgmPath?: string
    bgmVolume?: number
  } {
    const opts: RenderApiOptions = typeof ratioOrOptions === 'string'
      ? { ratio: ratioOrOptions }
      : (ratioOrOptions ?? {})
    const project = this.store.getProject(projectId)
    if (!project) throw new CanvasRequestError(404, '项目不存在')
    const picks = collectRenderShots(this.reconcile(this.store.listShots(projectId)))
    if (picks.length === 0) throw new CanvasRequestError(409, '还没有可用的镜头素材，先生成图片或视频')

    const segments: RenderSegment[] = []
    for (const pick of picks) {
      const location = this.assets.locate(pick.assetId)
      if (!location) continue
      const audio = pick.audioAssetId ? this.assets.locate(pick.audioAssetId) : undefined
      segments.push({
        shotId: pick.shot.id,
        kind: pick.shot.type === 'video' ? 'video' : 'image',
        path: location.path,
        duration: pick.shot.duration,
        audioPath: audio?.path,
        subtitleText: pick.subtitleText || undefined,
      })
    }
    if (segments.length === 0) throw new CanvasRequestError(409, '镜头引用的素材文件已丢失，请重新生成')

    let bgmPath: string | undefined
    if (opts.bgmAssetId && opts.bgmAssetId.trim()) {
      const bgm = this.assets.locate(opts.bgmAssetId.trim())
      if (!bgm) throw new CanvasRequestError(404, '所选背景音乐素材不存在或已被删除')
      bgmPath = bgm.path
    }

    let bin: string
    try {
      bin = locateFfmpeg(this.ffmpegPath)
    } catch (error) {
      throw new CanvasRequestError(503, error instanceof Error ? error.message : String(error))
    }
    return {
      project,
      segments,
      bin,
      ratio: opts.ratio?.trim() || project.ratio || '16:9',
      resolution: opts.resolution?.trim() || '720P',
      transition: opts.transition === 'xfade' ? 'xfade' : opts.transition === 'fade' ? 'fade' : 'none',
      imageMotion: opts.imageMotion === 'kenburns' ? 'kenburns' : 'none',
      normalizeAudio: opts.normalizeAudio !== false,
      duckBgm: opts.duckBgm !== false,
      burnSubtitles: opts.burnSubtitles === true,
      subtitleStyle: opts.subtitleStyle ?? 'clean',
      bgmPath,
      bgmVolume: opts.bgmVolume,
    }
  }

  /** 把画布上的图片与视频镜头按序号拼成一条成片，并写入素材库（含可选 SRT 归档）。 */
  async renderFilm(
    projectId: string,
    ratioOrOptions?: string | RenderApiOptions,
  ): Promise<{ asset: AssetMeta; segments: number; srt?: string; srtAssetId?: string }> {
    const prepared = this.prepareRender(projectId, ratioOrOptions)
    const result = await renderSegments(prepared.bin, prepared.segments, {
      ratio: prepared.ratio,
      resolution: prepared.resolution,
      transition: prepared.transition,
      imageMotion: prepared.imageMotion,
      normalizeAudio: prepared.normalizeAudio,
      duckBgm: prepared.duckBgm,
      cacheDir: this.renderCacheDir,
      burnSubtitles: prepared.burnSubtitles,
      subtitleStyle: prepared.subtitleStyle,
      bgmPath: prepared.bgmPath,
      bgmVolume: prepared.bgmVolume,
    })
    const asset = this.saveRenderedFilm(prepared.project, prepared.segments, result.bytes, prepared.ratio)
    const srtAssetId = result.srt ? this.saveSubtitleAsset(prepared.project, result.srt)?.id : undefined
    return { asset, segments: result.segments, srt: result.srt, srtAssetId }
  }

  /** 启动异步成片导出任务，立即返回任务视图供前端轮询进度，避免长耗时请求超时。 */
  startRender(projectId: string, ratioOrOptions?: string | RenderApiOptions): RenderTaskView {
    const prepared = this.prepareRender(projectId, ratioOrOptions)
    this.pruneRenderTasks()
    const controller = new AbortController()
    const task: InternalRenderTask = {
      id: randomUUID(),
      projectId,
      status: 'running',
      done: 0,
      total: prepared.segments.length,
      updatedAt: Date.now(),
      controller,
    }
    this.renderTasks.set(task.id, task)
    void (async () => {
      try {
        const result = await renderSegments(prepared.bin, prepared.segments, {
          ratio: prepared.ratio,
          resolution: prepared.resolution,
          transition: prepared.transition,
          imageMotion: prepared.imageMotion,
          normalizeAudio: prepared.normalizeAudio,
          duckBgm: prepared.duckBgm,
          cacheDir: this.renderCacheDir,
          burnSubtitles: prepared.burnSubtitles,
          subtitleStyle: prepared.subtitleStyle,
          bgmPath: prepared.bgmPath,
          bgmVolume: prepared.bgmVolume,
          signal: controller.signal,
          onProgress: (done, total) => {
            task.done = done
            task.total = total
            task.updatedAt = Date.now()
          },
        })
        if (controller.signal.aborted) {
          task.status = 'canceled'
          task.error = '已取消成片导出'
        } else {
          task.asset = this.saveRenderedFilm(prepared.project, prepared.segments, result.bytes, prepared.ratio)
          task.srtAssetId = result.srt ? this.saveSubtitleAsset(prepared.project, result.srt)?.id : undefined
          task.segments = result.segments
          task.cachedSegments = result.cachedSegments
          task.done = task.total
          task.status = 'succeeded'
        }
      } catch (error) {
        if (controller.signal.aborted) {
          task.status = 'canceled'
          task.error = '已取消成片导出'
        } else {
          task.status = 'failed'
          task.error = error instanceof Error ? error.message : String(error)
        }
      } finally {
        task.updatedAt = Date.now()
      }
    })()
    return this.toRenderView(task)
  }

  /** 查询异步导出任务进度。 */
  getRender(taskId: string): RenderTaskView | undefined {
    const task = this.renderTasks.get(taskId)
    return task ? this.toRenderView(task) : undefined
  }

  /** 取消正在进行的异步导出任务。 */
  cancelRender(taskId: string): RenderTaskView | undefined {
    const task = this.renderTasks.get(taskId)
    if (!task) return undefined
    if (task.status === 'running') {
      task.controller.abort()
      task.status = 'canceled'
      task.error = '已取消成片导出'
      task.updatedAt = Date.now()
    }
    return this.toRenderView(task)
  }

  private toRenderView(task: InternalRenderTask): RenderTaskView {
    const { controller: _controller, ...view } = task
    return { ...view }
  }

  private pruneRenderTasks(): void {
    const cutoff = Date.now() - 30 * 60_000
    for (const [id, task] of this.renderTasks) {
      if (task.status !== 'running' && task.updatedAt < cutoff) this.renderTasks.delete(id)
    }
  }

  private saveSubtitleAsset(project: Project, srt: string): AssetMeta | undefined {
    try {
      return this.assets.put({
        bytes: new Uint8Array(Buffer.from(srt, 'utf8')),
        kind: 'document',
        mime: 'application/x-subrip',
        ext: 'srt',
        title: `${project.title} · 字幕`,
        provider: 'canvas',
        model: 'srt',
        source: 'derived',
        params: { projectId: project.id },
      })
    } catch {
      // 字幕归档失败不阻断成片返回。
      return undefined
    }
  }

  private saveRenderedFilm(project: Project, segments: RenderSegment[], bytes: Uint8Array, ratio: string): AssetMeta {
    return this.assets.put({
      bytes,
      kind: 'video',
      mime: 'video/mp4',
      ext: 'mp4',
      title: `${project.title} · 成片`,
      provider: 'canvas',
      model: 'ffmpeg',
      source: 'derived',
      params: { projectId: project.id, ratio, shots: segments.map((segment) => segment.shotId) },
    })
  }

  /**
   * 用当前对话模型把一句话想法拆成镜头草稿，只返回草稿，不改动画布。
   *
   * 模型输出经 {@link parsePlan} 校验：提示词为空的镜头丢弃，引用越界清为 0，
   * 视频时长收敛到 6 或 10 秒。模型不可用或未选模型时给出可读错误。
   * @param idea - 一句话想法。
   * @param count - 期望的镜头数，按上限收敛。
   * @returns 可直接创建节点的分镜草稿。
   */
  async planStoryboard(idea: string, count?: number): Promise<PlanResult> {
    const text = idea.trim()
    if (!text) throw new CanvasRequestError(400, '先写一句想法再生成分镜')
    if (text.length > 600) throw new CanvasRequestError(400, '想法太长了，请控制在 600 字以内')
    if (!this.chat) throw new CanvasRequestError(503, '对话模型不可用，暂时无法生成分镜')
    const catalog = await this.chat.controller.catalog()
    const route = catalog.default
    if (!route?.provider || !route.model) {
      throw new CanvasRequestError(409, '尚未选择对话模型，请先在会话里选好模型再回来生成分镜')
    }
    const resolved = await this.chat.llm.resolveCallConfig({ provider: route.provider, model: route.model })
    const limit = Math.min(Math.max(Math.trunc(count ?? 5), 1), 10)
    const cacheKey = normalizeSemanticKey('plan', text, `${resolved.provider}:${resolved.model}:${limit}`)
    const cachedPlan = this.planCache.get(cacheKey) ?? this.store.getSemanticCache<PlanResult>(cacheKey)
    if (cachedPlan) {
      this.planCache.set(cacheKey, cachedPlan)
      this.addOptStat('llmCacheHits', 1)
      this.ledger.record({
        module: 'canvas',
        kind: 'llm',
        provider: resolved.provider,
        model: resolved.model,
        status: 'succeeded',
        latencyMs: 0,
        cacheHit: true,
      })
      return cachedPlan
    }
    let output = ''
    const planStart = Date.now()
    try {
      for await (const chunk of this.chat.llm.stream({
        provider: resolved.provider,
        model: resolved.model,
        system: PLAN_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: [{ type: 'text', text: `想法：${text}\n请输出 ${limit} 个镜头。` }] }],
        maxTokens: 1600,
        signal: AbortSignal.timeout(90_000),
      })) {
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text
      }
    } catch (error) {
      this.ledger.record({
        module: 'canvas',
        kind: 'llm',
        provider: resolved.provider,
        model: resolved.model,
        status: 'failed',
        latencyMs: Date.now() - planStart,
        errorCode: 'plan-error',
      })
      throw new CanvasRequestError(502, `生成分镜失败：${error instanceof Error ? error.message : String(error)}`)
    }
    try {
      const parsed = parsePlan(output, limit)
      this.planCache.set(cacheKey, parsed)
      this.store.setSemanticCache(cacheKey, 'plan', parsed)
      this.ledger.record({
        module: 'canvas',
        kind: 'llm',
        provider: resolved.provider,
        model: resolved.model,
        status: 'succeeded',
        latencyMs: Date.now() - planStart,
        inputTokens: Math.ceil((PLAN_SYSTEM_PROMPT.length + text.length) / 3),
        outputTokens: Math.ceil(output.length / 3),
      })
      return parsed
    } catch (error) {
      throw new CanvasRequestError(502, error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * 用当前对话模型评审一个镜头的提示词与参数，不改动镜头本身。
   *
   * 评审只覆盖文字与参数层面：画面描述、运镜、光线、与参考镜头的连贯性；
   * 不会假装查看过生成的画面。
   * @param shotId - 镜头标识。
   * @returns 评分、结论、优点、问题与改写建议。
   */
  async critiqueShot(shotId: string): Promise<CritiqueResult> {
    const shot = this.store.getShot(shotId)
    if (!shot) throw new CanvasRequestError(404, '镜头不存在')
    const prompt = (shot.prompt || shot.text).trim()
    if (!prompt) throw new CanvasRequestError(409, '这个镜头还没有提示词，没有可评审的内容')
    if (!this.chat) throw new CanvasRequestError(503, '对话模型不可用，暂时无法评审')
    const catalog = await this.chat.controller.catalog()
    const route = catalog.default
    if (!route?.provider || !route.model) {
      throw new CanvasRequestError(409, '尚未选择对话模型，请先在会话里选好模型再回来评审')
    }
    const resolved = await this.chat.llm.resolveCallConfig({ provider: route.provider, model: route.model })
    const reference = shot.refShotId ? this.store.getShot(shot.refShotId) : undefined
    const assetId = shot.assetIds[shot.assetIds.length - 1]
    const cacheKey = normalizeSemanticKey(
      'critique',
      prompt,
      `${resolved.provider}:${resolved.model}:${shot.type}:${shot.duration}:${shot.negativePrompt}:${shot.refShotId}:${assetId ?? ''}`,
    )
    const cachedCritique = this.critiqueCache.get(cacheKey) ?? this.store.getSemanticCache<CritiqueResult>(cacheKey)
    if (cachedCritique) {
      this.critiqueCache.set(cacheKey, cachedCritique)
      this.addOptStat('llmCacheHits', 1)
      this.ledger.record({
        module: 'canvas',
        kind: 'llm',
        provider: resolved.provider,
        model: resolved.model,
        status: 'succeeded',
        latencyMs: 0,
        cacheHit: true,
      })
      return cachedCritique
    }
    const lines = [
      `镜头类型：${shot.type}`,
      `时长：${shot.duration} 秒`,
      `提示词：${prompt}`,
      shot.negativePrompt ? `反向提示词：${shot.negativePrompt}` : '',
      reference ? `参考镜头：${(reference.prompt || reference.text || '').trim() || '（无提示词）'}` : '',
      shot.assetIds.length > 0 ? '这个镜头已经生成过画面。' : '这个镜头还没有画面。',
    ].filter(Boolean)
    const content: Array<{ type: 'text'; text: string } | { type: 'image'; attachment: ImageAttachmentRef }> = [
      { type: 'text', text: lines.join('\n') },
    ]
    let withImage = false
    if (assetId && this.attachments) {
      const preview = await this.shotPreviewImage(shot, assetId)
      if (preview) {
        try {
          const [ref] = await this.attachments.saveImages([
            { data: preview.bytes, mediaType: preview.mediaType, name: `shot-${shot.seq}` },
          ])
          content.push({ type: 'image', attachment: ref })
          withImage = true
        } catch {
          // 素材超过附件服务的字节或像素上限时跳过图片，评审退回纯文本。
        }
      }
    }
    let output = ''
    const critiqueStart = Date.now()
    try {
      for await (const chunk of this.chat.llm.stream({
        provider: resolved.provider,
        model: resolved.model,
        system: CRITIQUE_SYSTEM_PROMPT,
        messages: [{ role: 'user', content }],
        maxTokens: 900,
        signal: AbortSignal.timeout(60_000),
      })) {
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text
      }
    } catch (error) {
      this.ledger.record({
        module: 'canvas',
        kind: 'llm',
        provider: resolved.provider,
        model: resolved.model,
        status: 'failed',
        latencyMs: Date.now() - critiqueStart,
        errorCode: 'critique-error',
      })
      throw new CanvasRequestError(502, `评审失败：${error instanceof Error ? error.message : String(error)}`)
    }
    try {
      const result: CritiqueResult = { ...parseCritique(output), withImage }
      this.critiqueCache.set(cacheKey, result)
      this.store.setSemanticCache(cacheKey, 'critique', result)
      this.ledger.record({
        module: 'canvas',
        kind: 'llm',
        provider: resolved.provider,
        model: resolved.model,
        status: 'succeeded',
        latencyMs: Date.now() - critiqueStart,
        inputTokens: Math.ceil((CRITIQUE_SYSTEM_PROMPT.length + prompt.length) / 3),
        outputTokens: Math.ceil(output.length / 3),
      })
      return result
    } catch (error) {
      throw new CanvasRequestError(502, error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * 取镜头最近一张素材的图像字节：图片直接读文件，视频抽一帧。
   * @param shot - 镜头。
   * @param assetId - 素材标识。
   * @returns 图像字节与媒体类型；素材缺失、格式不支持或抽帧失败时为 undefined。
   */
  private async shotPreviewImage(
    shot: Shot,
    assetId: string,
  ): Promise<{ bytes: Uint8Array; mediaType: ImageMediaType } | undefined> {
    const location = this.assets.locate(assetId)
    if (!location) return undefined
    if (shot.type === 'video') {
      let bin: string
      try {
        bin = locateFfmpeg(this.ffmpegPath)
      } catch {
        return undefined
      }
      const frame = await extractVideoKeyframesGrid(bin, location.path)
      return frame ? { bytes: frame, mediaType: 'image/png' } : undefined
    }
    const mime = location.mime
    if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp' && mime !== 'image/gif') return undefined
    return { bytes: new Uint8Array(readFileSync(location.path)), mediaType: mime }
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

/**
 * 把创作中心返回的语音合成模型配置收敛为画布能力。
 * @param value - `studio.overview().speechProfiles`。
 * @returns 语音合成能力；没有配置时为 `configured: false`。
 */
export function speechCapabilityOf(value: unknown): CanvasSpeechCapability {
  const rows = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []
  return {
    configured: rows.length > 0,
    profiles: rows.map((row) => ({
      id: String(row.id),
      model: String(row.model ?? ''),
      providerLabel: String(row.providerLabel ?? '语音合成服务'),
    })),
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
