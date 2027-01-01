import { Service, type Context } from '@deepseek-ai/cordis'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { AssetsService } from '../../assets/src/index.ts'
import { sniffFile } from '../../assets/src/store.ts'
import type { AssetMeta } from '../../assets/src/types.ts'
import { profileView, recordProfiles } from '../../wuli/profiles.ts'
import { CallLedger } from '../../wuli/call-ledger.ts'
import { isFallbackEligibleError, ProfileCircuitBreaker } from '../../wuli/circuit-breaker.ts'
import { generateImages, isMiniMaxUrl, type ReferenceImage } from './image-client.ts'
import { JobStore, StudioQueue, type JobRecord } from './jobs.ts'
import { normalizePresets, resolvePreset } from './presets.ts'
import { buildSpeechRequest, decodeMiniMaxSpeech } from './speech.ts'
import type { ImagePreset, StudioConfig } from './types.ts'
import { generateVideo, isMiniMaxVideoV2 } from './video-client.ts'
import { handleStudioApiRequest, handleStudioPageRequest, StudioRequestError } from './web-api.ts'

/** 图片模型配置在凭据服务中的记录地址，与系统设置里的「图片生成」共用。 */
const IMAGE_KEY = 'wuli/image' as CredentialKey
/** 视频模型配置在凭据服务中的记录地址，与系统设置里的「视频生成」共用。 */
const VIDEO_KEY = 'wuli/video' as CredentialKey
/** 语音合成模型配置在凭据服务中的记录地址，与系统设置里的「语音合成」共用。 */
const SPEECH_KEY = 'wuli/speech' as CredentialKey

/** 提示词优化使用的默认系统提示词；可通过插件配置替换。 */
const DEFAULT_OPTIMIZE_SYSTEM = [
  '你是资深 AI 绘图提示词工程师。',
  '把用户的想法改写为一条可直接用于文生图模型的中文提示词：主体、动作、场景、构图、光线、镜头、材质与风格，具体可执行，避免空话、品牌名和平台名。',
  '只输出 JSON：{"prompt":"改写后的正向提示词","negativePrompt":"逗号分隔的常见缺陷"}。',
  'negativePrompt 用于规避变形、多余肢体、文字水印等；用户明确不需要反向提示词时给空字符串。',
].join('\n')

/** 对话模型的目录与一次性调用能力，来自可选注入。 */
interface ChatRuntime {
  controller: { catalog(): Promise<{ default?: { provider: string; model: string } | null }> }
  llm: {
    resolveCallConfig(config: { provider: string; model: string }): Promise<{ provider: string; model: string }>
    stream(options: Record<string, unknown>): AsyncIterable<{ type: string; text?: string }>
  }
}

/** 从模型输出里取出提示词 JSON；模型不守格式时退回整段文本。 */
function parseOptimized(text: string): { prompt: string; negativePrompt: string } {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>
      const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : ''
      const negativePrompt = typeof parsed.negativePrompt === 'string' ? parsed.negativePrompt.trim() : ''
      if (prompt) return { prompt, negativePrompt }
    } catch {
      // 模型没有按 JSON 输出时，按纯文本处理
    }
  }
  return { prompt: cleaned, negativePrompt: '' }
}

/** 取提示词开头作为作品标题，避免素材库全是文件名。 */
function titleFromPrompt(prompt: string): string {
  const flat = prompt.replace(/\s+/g, ' ').trim()
  return flat.length > 24 ? `${flat.slice(0, 24)}…` : flat
}

/**
 * 创作中心服务：托管图片生成任务队列与 `/studio` 工作台。
 *
 * 生成任务不挂在某个对话会话下，因此使用独立队列；历史任务与素材分别落在
 * 任务库和素材库里，重启后仍可查看。模型配置直接读取系统设置中的图片生成项，
 * 不在本插件内重复维护密钥。
 */
export class StudioService extends Service<StudioConfig> {
  static readonly inject = ['assets']

  private readonly assets: AssetsService
  private readonly store: JobStore
  private readonly queue: StudioQueue
  private readonly presetsConfig: ImagePreset[]
  private readonly defaultPresetId: string
  private readonly concurrency: number
  private readonly timeoutMs: number
  private readonly optimizeSystem: string
  private readonly ledger: CallLedger
  private readonly imageBreaker = new ProfileCircuitBreaker()
  private readRecord?: (id: CredentialKey) => Promise<CredentialRecord | undefined>
  private chat?: ChatRuntime

  constructor(ctx: Context, config: StudioConfig) {
    super(ctx, 'studio')
    if (!config?.dbPath?.trim()) throw new Error('[studio] 配置缺少必填项 dbPath')
    this.presetsConfig = normalizePresets(config.presets)
    this.defaultPresetId = config.defaultPreset?.trim() || 'openai-compatible'
    if (!this.presetsConfig.some((preset) => preset.id === this.defaultPresetId)) {
      throw new Error(`[studio] defaultPreset 指向不存在的预设：${this.defaultPresetId}`)
    }
    this.concurrency = Math.min(Math.max(Math.trunc(config.concurrency ?? 2), 1), 8)
    this.timeoutMs = Math.max(Math.trunc(config.requestTimeoutMs ?? 180_000), 10_000)
    this.optimizeSystem = config.optimizeSystemPrompt?.trim() || DEFAULT_OPTIMIZE_SYSTEM
    this.assets = ctx.assets as AssetsService
    this.ledger = new CallLedger(join(dirname(dirname(config.dbPath)), 'workbench', 'ledger.sqlite'))

    this.store = new JobStore(config.dbPath)
    const resumed = this.store.requeueExternalVideoJobs()
    const interrupted = this.store.markInterrupted()
    this.queue = new StudioQueue(this.store, this.concurrency, (job, signal) => this.runJob(job, signal))
    this.queue.resume()

    ctx.effect(() => {
      console.log(
        `[studio] 创作中心已就绪 | ${config.dbPath}`
        + `${resumed ? ` | 续查视频任务 ${resumed} 个` : ''}`
        + `${interrupted ? ` | 清理中断任务 ${interrupted} 个` : ''}`,
      )
      return () => {
        this.queue.shutdown()
        this.store.close()
        this.ledger.close()
        console.log('[studio] 创作中心已关闭')
      }
    })

    ctx.inject(['credentials'], (host) => {
      this.readRecord = (id) => host.credentials.readRecord(id)
      host.effect(() => () => {
        this.readRecord = undefined
      })
    })
    ctx.inject(['modelController', 'llm'], (host) => {
      this.chat = {
        controller: host.modelController as ChatRuntime['controller'],
        llm: host.llm as unknown as ChatRuntime['llm'],
      }
      host.effect(() => () => {
        this.chat = undefined
      })
    })
    ctx.inject(['webServer'], (host) => this.registerWeb(host))
  }

  /** 挂载 `/studio` 页面与 `/studio-api` 接口；Web 与 Desktop 共用同一套路由。 */
  private registerWeb(host: Context): void {
    host.effect(() =>
      host.webServer.register({
        kind: 'exact',
        path: '/studio',
        auth: 'required',
        handler: (req, res) => handleStudioPageRequest(req, res),
      }),
    )
    host.effect(() =>
      host.webServer.register({
        kind: 'prefix',
        path: '/studio-api',
        auth: 'required',
        handler: async (req, res) => {
          await handleStudioApiRequest(this.api(), req, res)
        },
      }),
    )
  }

  /** 把服务方法收敛为 HTTP 层可见的操作集合。 */
  private api() {
    return {
      overview: () => this.overview(),
      generate: (input: unknown) => this.generate(input),
      listJobs: (limit?: number) => this.listJobs(limit),
      cancelJob: (id: string) => this.cancelJob(id),
      optimize: (input: { prompt: string; negativePrompt: string }) => this.optimize(input),
      listAssets: (query: { kind?: string; query?: string; limit?: number; offset?: number }) =>
        this.assets.list({
          kind: query.kind === 'image' || query.kind === 'video' || query.kind === 'audio' || query.kind === 'document' ? query.kind : undefined,
          query: query.query,
          limit: query.limit,
          offset: query.offset,
        }),
      uploadAsset: (input: { filename: string; contentBase64: string }) => this.uploadAsset(input),
      removeAsset: (id: string) => this.assets.remove(id),
      locateAsset: (id: string) => {
        const location = this.assets.locate(id)
        return location ? { path: location.path, mime: location.mime, filename: location.filename } : undefined
      },
      assetStats: () => this.assetStorageStats(),
      cleanupAssets: (opts: { clearThumbs?: boolean; clearRenderCache?: boolean }) => this.cleanupStorageCaches(opts),
      synthesizeSpeech: (input) => this.synthesizeSpeechToAsset(input),
      presets: () => this.presetsConfig,
    }
  }

  /** 扫描素材根目录下的全部缩略图与相邻画布渲染缓存目录。 */
  private scanCacheDirs(): { thumbFiles: Array<{ path: string; size: number }>; renderFiles: Array<{ path: string; size: number }> } {
    const thumbFiles: Array<{ path: string; size: number }> = []
    const root = this.assets.store.storageRoot
    if (existsSync(root)) {
      for (const bucket of readdirSync(root)) {
        const thumbDir = join(root, bucket, '.thumbs')
        if (!existsSync(thumbDir)) continue
        try {
          for (const name of readdirSync(thumbDir)) {
            if (!name.endsWith('.jpg')) continue
            const full = join(thumbDir, name)
            const st = statSync(full)
            if (st.isFile()) thumbFiles.push({ path: full, size: st.size })
          }
        } catch {
          // 跳过不可读分桶目录。
        }
      }
    }
    const renderFiles: Array<{ path: string; size: number }> = []
    const renderCacheDir = join(dirname(root), 'canvas', 'render-cache')
    if (existsSync(renderCacheDir)) {
      try {
        for (const name of readdirSync(renderCacheDir)) {
          if (!name.endsWith('.mp4')) continue
          const full = join(renderCacheDir, name)
          const st = statSync(full)
          if (st.isFile()) renderFiles.push({ path: full, size: st.size })
        }
      } catch {
        // 跳过不可读渲染缓存目录。
      }
    }
    return { thumbFiles, renderFiles }
  }

  /** 汇总素材库与衍生缓存磁盘占用，供作品页顶部展示。 */
  private assetStorageStats(): {
    total: number
    bytes: number
    byKind: Record<string, number>
    thumbCount: number
    thumbBytes: number
    renderCacheCount: number
    renderCacheBytes: number
  } {
    const base = this.assets.stats()
    const { thumbFiles, renderFiles } = this.scanCacheDirs()
    return {
      ...base,
      thumbCount: thumbFiles.length,
      thumbBytes: thumbFiles.reduce((sum, f) => sum + f.size, 0),
      renderCacheCount: renderFiles.length,
      renderCacheBytes: renderFiles.reduce((sum, f) => sum + f.size, 0),
    }
  }

  /** 清理缩略图与成片分片缓存（绝不删除原始素材文件）。 */
  private cleanupStorageCaches(opts: { clearThumbs?: boolean; clearRenderCache?: boolean }): {
    removedFiles: number
    freedBytes: number
  } {
    const { thumbFiles, renderFiles } = this.scanCacheDirs()
    const targets = [
      ...(opts.clearThumbs !== false ? thumbFiles : []),
      ...(opts.clearRenderCache !== false ? renderFiles : []),
    ]
    let removedFiles = 0
    let freedBytes = 0
    for (const file of targets) {
      try {
        rmSync(file.path, { force: true })
        removedFiles += 1
        freedBytes += file.size
      } catch {
        // 忽略并发移除文件。
      }
    }
    return { removedFiles, freedBytes }
  }

  /** 读取系统设置里已保存的图片模型配置，密钥不出宿主。 */
  private async imageProfiles(): Promise<Array<{ id: string; model: string; baseUrl: string; hasKey: boolean }>> {
    if (!this.readRecord) return []
    const record = await this.readRecord(IMAGE_KEY)
    return profileView(recordProfiles(record)).models
  }

  /** 读取系统设置里已保存的视频模型配置，密钥不出宿主。 */
  private async videoProfiles(): Promise<Array<{ id: string; model: string; baseUrl: string; hasKey: boolean }>> {
    if (!this.readRecord) return []
    const record = await this.readRecord(VIDEO_KEY)
    return profileView(recordProfiles(record)).models
  }

  /** 读取系统设置里已保存的语音合成模型配置，密钥不出宿主。 */
  private async speechProfiles(): Promise<Array<{ id: string; model: string; baseUrl: string; hasKey: boolean }>> {
    if (!this.readRecord) return []
    const record = await this.readRecord(SPEECH_KEY)
    return profileView(recordProfiles(record)).models
  }

  /**
   * 用已配置的语音合成模型把台词读成音频。
   * @param input - 台词与可选的模型标识。
   * @returns 音频字节、媒体类型、扩展名与实际使用的模型。
   */
  async synthesizeSpeech(input: unknown): Promise<{ bytes: Uint8Array; mediaType: string; ext: string; model: string }> {
    const body = (input ?? {}) as Record<string, unknown>
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) throw new StudioRequestError(400, '请填写要合成的台词')
    if (text.length > 2000) throw new StudioRequestError(400, '台词超过 2000 字符')
    const models = await this.speechProfiles()
    const wanted = typeof body.profileId === 'string' ? body.profileId : ''
    const profile = models.find((row) => row.id === wanted) ?? models[0]
    if (!profile) {
      throw new StudioRequestError(409, '尚未配置语音合成模型，请先在「系统设置 → 模型 → 语音合成」中添加')
    }
    const apiKey = await this.profileKey(SPEECH_KEY, profile.id)
    if (!apiKey) throw new StudioRequestError(409, '语音合成模型缺少密钥，请在系统设置里补全')
    const voice = typeof body.voice === 'string' ? body.voice : undefined
    const speed = typeof body.speed === 'number' ? body.speed : undefined
    const callerSignal = body.signal instanceof AbortSignal ? body.signal : undefined
    const timeout = AbortSignal.timeout(60_000)
    const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout
    const request = buildSpeechRequest(profile.baseUrl, profile.model, apiKey, text, voice, speed)
    const t0 = Date.now()
    let response: Response
    try {
      response = await fetch(request.url, { ...request.init, signal })
    } catch (error) {
      this.ledger.record({
        module: 'studio',
        kind: 'speech',
        model: profile.model,
        status: 'failed',
        latencyMs: Date.now() - t0,
        errorCode: callerSignal?.aborted ? 'aborted' : 'network',
      })
      if (callerSignal?.aborted) throw new StudioRequestError(499, '已取消语音合成')
      throw new StudioRequestError(502, `语音合成请求失败：${error instanceof Error ? error.message : String(error)}`)
    }
    if (!response.ok) {
      this.ledger.record({
        module: 'studio',
        kind: 'speech',
        model: profile.model,
        status: 'failed',
        latencyMs: Date.now() - t0,
        errorCode: `http-${response.status}`,
      })
      let detail = ''
      try {
        detail = (await response.text()).slice(0, 300)
      } catch {
        // 服务商错误响应不是文本时只报告状态码。
      }
      throw new StudioRequestError(502, `语音合成失败（${response.status}）${detail ? `：${detail}` : ''}`)
    }
    if (request.encoding === 'hex') {
      const decoded = decodeMiniMaxSpeech(await response.json())
      if ('error' in decoded) {
        this.ledger.record({
          module: 'studio',
          kind: 'speech',
          model: profile.model,
          status: 'failed',
          latencyMs: Date.now() - t0,
          errorCode: 'decode',
        })
        throw new StudioRequestError(502, `语音合成失败：${decoded.error}`)
      }
      this.ledger.record({
        module: 'studio',
        kind: 'speech',
        model: profile.model,
        status: 'succeeded',
        latencyMs: Date.now() - t0,
      })
      return { bytes: decoded.bytes, mediaType: 'audio/mpeg', ext: 'mp3', model: profile.model }
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length === 0) {
      this.ledger.record({
        module: 'studio',
        kind: 'speech',
        model: profile.model,
        status: 'failed',
        latencyMs: Date.now() - t0,
        errorCode: 'empty',
      })
      throw new StudioRequestError(502, '语音合成返回空音频')
    }
    this.ledger.record({
      module: 'studio',
      kind: 'speech',
      model: profile.model,
      status: 'succeeded',
      latencyMs: Date.now() - t0,
    })
    return { bytes, mediaType: 'audio/mpeg', ext: 'mp3', model: profile.model }
  }

  /**
   * 合成配音并直接存入统一素材库，供独立配音工作台试听、下载与画布复用。
   * @param input - 台词、可选模型标识、音色与语速。
   * @returns 落库后的音频素材元数据。
   */
  async synthesizeSpeechToAsset(input: {
    text: string
    profileId?: string
    voice?: string
    speed?: number
  }): Promise<AssetMeta> {
    const text = input.text.trim()
    const audio = await this.synthesizeSpeech(input)
    return this.assets.put({
      bytes: audio.bytes,
      kind: 'audio',
      mime: audio.mediaType,
      ext: audio.ext,
      title: titleFromPrompt(text),
      provider: 'studio',
      model: audio.model,
      source: 'speech-gen',
      params: { text: text.slice(0, 500), voice: input.voice ?? '', speed: input.speed ?? 1 },
    })
  }

  /** 界面概览：可用模型、各自能力、队列与素材统计。 */
  async overview(): Promise<Record<string, unknown>> {
    const [models, videoModels, speechModels] = await Promise.all([
      this.imageProfiles(),
      this.videoProfiles(),
      this.speechProfiles(),
    ])
    const profiles = models.map((row, index) => {
      const preset = resolvePreset(this.presetsConfig, this.defaultPresetId, row.baseUrl)
      return {
        id: row.id,
        model: row.model,
        baseUrl: row.baseUrl,
        hasKey: row.hasKey,
        active: index === 0,
        presetId: preset.id,
        presetLabel: preset.label,
        sizes: preset.sizes,
        maxCount: preset.maxCount,
        negativePrompt: preset.negativePrompt,
        supportsReference: preset.supportsReference,
      }
    })
    const videoProfiles = videoModels.map((row, index) => {
      const v2 = isMiniMaxUrl(row.baseUrl) && isMiniMaxVideoV2(row.baseUrl, row.model)
      return {
        id: row.id,
        model: row.model,
        baseUrl: row.baseUrl,
        hasKey: row.hasKey,
        active: index === 0,
        providerLabel: isMiniMaxUrl(row.baseUrl) ? 'MiniMax 海螺视频' : '视频模型服务',
        durations: v2 ? [5, 6, 10] : [6, 10],
        resolutions: v2 ? ['768P', '1080P', '2K'] : ['768P', '1080P'],
        supportsFirstFrame: true,
      }
    })
    const speechProfiles = speechModels.map((row, index) => ({
      id: row.id,
      model: row.model,
      baseUrl: row.baseUrl,
      hasKey: row.hasKey,
      active: index === 0,
      providerLabel: isMiniMaxUrl(row.baseUrl) ? 'MiniMax 语音合成' : '语音合成服务',
    }))
    return {
      profiles,
      activeProfileId: profiles[0]?.id ?? '',
      videoProfiles,
      activeVideoProfileId: videoProfiles[0]?.id ?? '',
      speechProfiles,
      activeSpeechProfileId: speechProfiles[0]?.id ?? '',
      jobs: this.store.counts(),
      assets: this.assets.stats(),
      concurrency: this.concurrency,
      running: this.queue.running,
      circuitBreakers: this.imageBreaker.snapshot(),
    }
  }

  /**
   * 校验生成参数并排队。
   * @param input - 界面提交的生成参数（支持 kind: 'image' | 'video'）。
   * @returns 新建的任务；图片/视频由队列异步产出。
   */
  async generate(input: unknown): Promise<JobRecord> {
    const body = (input ?? {}) as Record<string, unknown>
    const kind = body.kind === 'video' ? 'video' : 'image'
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (!prompt) throw new StudioRequestError(400, '请填写提示词')
    if (prompt.length > 4000) throw new StudioRequestError(400, '提示词超过 4000 字符')
    const negativePrompt = typeof body.negativePrompt === 'string' ? body.negativePrompt.trim().slice(0, 1000) : ''

    if (kind === 'video') {
      const models = await this.videoProfiles()
      if (models.length === 0) {
        throw new StudioRequestError(409, '尚未配置视频生成模型，请先在「系统设置 → 模型 → 视频生成」中添加')
      }
      const requestedId = typeof body.profileId === 'string' ? body.profileId : ''
      const profile = requestedId ? models.find((row) => row.id === requestedId) : models[0]
      if (!profile) throw new StudioRequestError(409, '所选视频模型已被删除，请刷新界面后重试')
      if (!profile.baseUrl || !profile.model) throw new StudioRequestError(409, '所选视频模型缺少接口地址或模型标识')

      const v2 = isMiniMaxUrl(profile.baseUrl) && isMiniMaxVideoV2(profile.baseUrl, profile.model)
      const allowedDurations = v2 ? [5, 6, 10] : [6, 10]
      const allowedResolutions = v2 ? ['768P', '1080P', '2K'] : ['768P', '1080P']
      const durationInput = Number(body.duration ?? 6)
      const duration = allowedDurations.includes(durationInput) ? durationInput : allowedDurations[0]
      const resolutionInput = typeof body.resolution === 'string' ? body.resolution.trim().toUpperCase() : ''
      const resolution = allowedResolutions.includes(resolutionInput) ? resolutionInput : '768P'
      const rawRatio = typeof body.ratio === 'string' ? body.ratio.trim() : ''
      const ratio = /^\d{1,2}:\d{1,2}$/.test(rawRatio) ? rawRatio : ''
      const referenceId = typeof body.referenceId === 'string' ? body.referenceId.trim() : ''
      if (referenceId) {
        const reference = this.assets.get(referenceId)
        if (!reference || reference.kind !== 'image') throw new StudioRequestError(400, '首帧参考图不存在，请重新选择或上传')
      }

      const job = this.store.insert({
        kind: 'video',
        prompt,
        negativePrompt: '',
        size: resolution,
        count: 1,
        duration,
        resolution,
        ratio,
        presetId: isMiniMaxUrl(profile.baseUrl) ? 'minimax-video' : 'video-generic',
        profileId: profile.id,
        model: profile.model,
        baseUrl: profile.baseUrl,
        referenceId,
      })
      this.queue.enqueue(job)
      return job
    }

    const models = await this.imageProfiles()
    if (models.length === 0) {
      throw new StudioRequestError(409, '尚未配置图片生成模型，请先在「系统设置 → 模型」中添加')
    }
    const requestedId = typeof body.profileId === 'string' ? body.profileId : ''
    const profile = requestedId ? models.find((row) => row.id === requestedId) : models[0]
    if (!profile) throw new StudioRequestError(409, '所选图片模型已被删除，请刷新界面后重试')
    if (!profile.baseUrl || !profile.model) throw new StudioRequestError(409, '所选图片模型缺少接口地址或模型标识')

    const preset = resolvePreset(this.presetsConfig, this.defaultPresetId, profile.baseUrl)
    const sizeId = typeof body.sizeId === 'string' ? body.sizeId.trim() : ''
    const ratio = typeof body.ratio === 'string' ? body.ratio.trim() : ''
    const size =
      (sizeId ? preset.sizes.find((row) => row.id === sizeId || row.size === sizeId) : undefined) ??
      (ratio ? preset.sizes.find((row) => row.ratio === ratio) : undefined) ??
      preset.sizes[0]
    const countInput = Number(body.count ?? 1)
    const count = Number.isInteger(countInput) ? Math.min(Math.max(countInput, 1), preset.maxCount) : 1

    const referenceId = typeof body.referenceId === 'string' ? body.referenceId.trim() : ''
    if (referenceId) {
      if (!preset.supportsReference) throw new StudioRequestError(400, `当前预设（${preset.label}）不支持参考图`)
      const reference = this.assets.get(referenceId)
      if (!reference || reference.kind !== 'image') throw new StudioRequestError(400, '参考图不存在，请重新上传')
    }

    const job = this.store.insert({
      kind: 'image',
      prompt,
      negativePrompt,
      size: size.size,
      count,
      presetId: preset.id,
      profileId: profile.id,
      model: profile.model,
      baseUrl: profile.baseUrl,
      referenceId,
    })
    this.queue.enqueue(job)
    return job
  }

  /** 执行一次生成任务，把结果写入素材库并返回素材 id。 */
  private async runJob(job: JobRecord, signal: AbortSignal): Promise<string[]> {
    if (job.kind === 'video') {
      const models = await this.videoProfiles()
      const profile = job.profileId ? models.find((row) => row.id === job.profileId) : models[0]
      if (!profile?.baseUrl || !profile.model) {
        throw new StudioRequestError(409, '任务对应的视频模型已被删除或配置失效，请重新选择模型')
      }

      let firstFrame: ReferenceImage | undefined
      if (job.referenceId) {
        const meta = this.assets.get(job.referenceId)
        const bytes = meta ? this.assets.read(job.referenceId) : undefined
        if (!meta || !bytes) throw new StudioRequestError(409, '首帧参考图已被删除，请重新上传')
        firstFrame = { bytes, mime: meta.mime, filename: this.assets.filename(meta) }
      }

      const videoStart = Date.now()
      let result
      try {
        result = await generateVideo({
          baseUrl: profile.baseUrl,
          apiKey: await this.profileKey(VIDEO_KEY, profile.id),
          model: profile.model,
          prompt: job.prompt,
          duration: job.duration || 6,
          resolution: job.resolution || '768P',
          ratio: job.ratio || undefined,
          firstFrame,
          timeoutMs: Math.max(this.timeoutMs, 600_000),
          existingTaskId: job.externalTaskId || undefined,
          onTaskCreated: (taskId) => {
            this.store.update(job.id, { externalTaskId: taskId })
          },
          signal,
        })
        this.ledger.record({
          module: 'studio',
          kind: 'video',
          provider: job.presetId || 'minimax-video',
          model: profile.model,
          status: 'succeeded',
          latencyMs: Date.now() - videoStart,
        })
      } catch (error) {
        this.ledger.record({
          module: 'studio',
          kind: 'video',
          provider: job.presetId || 'minimax-video',
          model: profile.model,
          status: 'failed',
          latencyMs: Date.now() - videoStart,
          errorCode: String((error as { code?: string })?.code ?? 'error'),
        })
        throw error
      }

      return [
        this.assets.put({
          bytes: result.bytes,
          kind: 'video',
          mime: result.mime,
          prompt: job.prompt,
          negativePrompt: '',
          provider: job.presetId || 'minimax-video',
          model: profile.model,
          params: {
            duration: job.duration,
            resolution: job.resolution,
            referenceId: job.referenceId,
            taskId: result.taskId,
            fileId: result.fileId,
          },
          source: 'video-gen',
          title: titleFromPrompt(job.prompt),
        }).id,
      ]
    }

    const models = (await this.imageProfiles()).filter((row) => Boolean(row.baseUrl && row.model))
    if (models.length === 0) {
      throw new StudioRequestError(409, '任务对应的图片模型已被删除或配置失效，请重新选择模型')
    }
    const candidates = this.imageBreaker.pickCandidates(models, job.profileId || undefined)

    let reference: ReferenceImage | undefined
    if (job.referenceId) {
      const meta = this.assets.get(job.referenceId)
      const bytes = meta ? this.assets.read(job.referenceId) : undefined
      if (!meta || !bytes) throw new StudioRequestError(409, '参考图已被删除，请重新上传')
      reference = { bytes, mime: meta.mime, filename: this.assets.filename(meta) }
    }

    let lastError: unknown
    for (let idx = 0; idx < candidates.length; idx += 1) {
      const profile = candidates[idx]
      const fallbackUsed = idx > 0 || (Boolean(job.profileId) && profile.id !== job.profileId)
      const preset = resolvePreset(this.presetsConfig, this.defaultPresetId, profile.baseUrl)
      if (reference && !preset.supportsReference && idx > 0) continue
      const imgStart = Date.now()
      try {
        const results = await generateImages({
          baseUrl: profile.baseUrl,
          apiKey: await this.profileKey(IMAGE_KEY, profile.id),
          model: profile.model,
          preset,
          prompt: job.prompt,
          negativePrompt: job.negativePrompt,
          size: job.size,
          count: job.count,
          reference,
          timeoutMs: this.timeoutMs,
          signal,
        })
        this.imageBreaker.recordSuccess(profile.id)
        this.ledger.record({
          module: 'studio',
          kind: 'image',
          provider: preset.id,
          model: profile.model,
          status: 'succeeded',
          latencyMs: Date.now() - imgStart,
          fallbackUsed,
        })
        return results.map((result) =>
          this.assets.put({
            bytes: result.bytes,
            kind: 'image',
            mime: result.mime,
            prompt: job.prompt,
            negativePrompt: job.negativePrompt,
            provider: preset.id,
            model: profile.model,
            params: { size: job.size, count: job.count, referenceId: job.referenceId, revisedPrompt: result.revisedPrompt },
            source: 'image-gen',
            title: titleFromPrompt(job.prompt),
          }).id,
        )
      } catch (error) {
        lastError = error
        const eligible = isFallbackEligibleError(error)
        if (eligible) {
          this.imageBreaker.recordFailure(profile.id, error instanceof Error ? error.message : String(error))
        }
        this.ledger.record({
          module: 'studio',
          kind: 'image',
          provider: preset.id,
          model: profile.model,
          status: 'failed',
          latencyMs: Date.now() - imgStart,
          fallbackUsed,
          errorCode: String((error as { code?: string })?.code ?? 'error'),
        })
        if (!eligible || signal.aborted || idx >= candidates.length - 1) throw error
      }
    }
    throw lastError ?? new StudioRequestError(502, '图片生成失败')
  }

  /** 读取指定模型的密钥；密钥只在发起请求时取出，不进入任务记录或界面快照。 */
  private async profileKey(key: CredentialKey, id: string): Promise<string> {
    if (!this.readRecord) return ''
    const rows = recordProfiles(await this.readRecord(key))
    return rows.find((row) => row.id === id)?.key ?? ''
  }

  /** 列出最近任务。 */
  listJobs(limit?: number): JobRecord[] {
    return this.store.list(limit ?? 20)
  }

  /**
   * 读取单条任务记录。
   * @param id - 任务标识。
   * @returns 任务记录；不存在时为 undefined。
   */
  getJob(id: string): JobRecord | undefined {
    return this.store.get(id)
  }

  /** 取消任务。 */
  cancelJob(id: string): JobRecord | undefined {
    return this.queue.cancel(id)
  }

  /**
   * 用当前对话模型改写提示词。
   * @param input - 原始正向与反向提示词。
   * @returns 改写后的正向与反向提示词。
   */
  async optimize(input: { prompt: string; negativePrompt: string }): Promise<{ prompt: string; negativePrompt: string }> {
    if (!this.chat) throw new StudioRequestError(503, '对话模型不可用，暂时无法优化提示词')
    const catalog = await this.chat.controller.catalog()
    const route = catalog.default
    if (!route?.provider || !route.model) {
      throw new StudioRequestError(409, '尚未选择对话模型，请先在会话中选好模型再回来优化提示词')
    }
    const resolved = await this.chat.llm.resolveCallConfig({ provider: route.provider, model: route.model })
    const instruction = [
      `原始想法：${input.prompt}`,
      input.negativePrompt ? `已有反向提示词：${input.negativePrompt}` : '',
      '请返回 JSON。',
    ]
      .filter(Boolean)
      .join('\n')
    let text = ''
    try {
      for await (const chunk of this.chat.llm.stream({
        provider: resolved.provider,
        model: resolved.model,
        system: this.optimizeSystem,
        messages: [{ role: 'user', content: [{ type: 'text', text: instruction }] }],
        maxTokens: 1200,
        signal: AbortSignal.timeout(60_000),
      })) {
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      }
    } catch (error) {
      throw new StudioRequestError(502, `提示词优化失败：${error instanceof Error ? error.message : String(error)}`)
    }
    const parsed = parseOptimized(text)
    if (!parsed.prompt) throw new StudioRequestError(502, '模型没有返回可用的提示词，请稍后重试')
    return parsed
  }

  /**
   * 保存一张上传的图片，作为参考图或素材。
   * @param input - 文件名与 base64 内容。
   * @returns 新素材元数据。
   */
  async uploadAsset(input: { filename: string; contentBase64: string }): Promise<AssetMeta> {
    const buffer = Buffer.from(input.contentBase64, 'base64')
    if (buffer.length === 0) throw new StudioRequestError(400, '上传内容为空')
    if (buffer.length > 16 * 1024 * 1024) throw new StudioRequestError(413, '单张参考图不能超过 16MB')
    const sniffed = sniffFile(buffer)
    if (sniffed.kind !== 'image') throw new StudioRequestError(400, '只能上传图片作为参考图')
    const title = input.filename.replace(/\.[^.]+$/, '').trim() || '参考图'
    return this.assets.put({
      bytes: buffer,
      kind: sniffed.kind,
      mime: sniffed.mime,
      ext: sniffed.ext,
      title,
      source: 'upload',
      params: { originalName: input.filename },
    })
  }
}

export const name = 'custom-studio'

export default StudioService
