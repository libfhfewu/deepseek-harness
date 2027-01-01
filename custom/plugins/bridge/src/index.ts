import { Service, type Context } from '@deepseek-ai/cordis'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { hostname, tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { RelayArtifact, RelayTask } from '../../../relay/src/protocol.ts'
import { buildMultiTurnMessages, type BridgeChatHistoryItem } from './chat-context.ts'

export { buildMultiTurnMessages, type BridgeChatHistoryItem }

/** 本地 Bridge 插件配置。 */
export interface BridgeConfig {
  /** 云端 Relay 地址，如 https://ai.example.com/relay；留空时静默待机。 */
  relayUrl?: string
  /** 本机在小程序中展示的名称。 */
  deviceName?: string
  /** 设备身份持久化文件路径，重启后沿用同一设备 ID。 */
  statePath?: string
  /** 心跳与拉取任务间隔毫秒数，默认 5000ms。 */
  pollIntervalMs?: number
  /** 启动时自动将本设备归属到该用户名（同账号登录即直连，免手输配对码）。 */
  ownerUsername?: string
  /** 与同集群 Relay 共享的内网密钥；配置后该云端工作站自动对所有已登录用户默认可用。 */
  clusterSecret?: string
}

interface PersistedIdentity {
  deviceId: string
  token: string
}

/** 轻量 HTTP JSON 响应。 */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/** 探测本机平台类型。 */
function currentPlatform(): 'windows' | 'macos' | 'linux' {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'macos'
  return 'linux'
}

/** 最小知识库检索与入库接口，与 KnowledgeBaseService.engine 对齐。 */
interface KbRuntime {
  engine: {
    search(input: {
      query: string
      topK?: number
      expandParent?: boolean
    }): Promise<{
      hits: Array<{
        rank: number
        title?: string
        filePath?: string
        sectionPath?: string
        parentContent?: string
        content?: string
        score?: number
      }>
    }>
    ingest?(collectionName: string, targetPath: string, options?: { description?: string; force?: boolean }): Promise<{
      added?: number
      updated?: number
      skipped?: number
      errors?: Array<{ path: string; error: string }>
    }>
  }
}

/** 最小对话模型接口，与 canvas/studio 复用一致。 */
interface ChatRuntime {
  controller: {
    catalog(): Promise<{
      default?: { provider?: string; model?: string } | null
      groups?: Array<{
        id: string
        name?: string
        models?: Array<{ id: string; name?: string }>
      }>
    }>
  }
  llm: {
    resolveCallConfig(input: { provider: string; model: string }): Promise<{ provider: string; model: string }>
    stream(input: {
      provider: string
      model: string
      system: string
      messages: Array<{ role: 'user' | 'assistant'; content: Array<{ type: 'text'; text: string }> }>
      maxTokens: number
      signal: AbortSignal
    }): AsyncIterable<{ type: string; text?: string }>
  }
}

/**
 * 本地 DSH Bridge 服务：
 * - 主动连接云端 Relay 注册设备与可用能力清单（kb / studio / canvas / speech / agent）
 * - 定时心跳并拉取远程队列任务，按任务类型分发到本机插件真实执行
 * - 提供 `/bridge-api/status` 与 `/bridge-api/pair` 供本机查看在线状态与生成配对码
 */
export class BridgeService extends Service<BridgeConfig> {
  private readonly relayUrl: string
  private readonly deviceName: string
  private readonly statePath?: string
  private readonly pollIntervalMs: number
  private readonly ownerUsername?: string
  private readonly clusterSecret?: string
  private readonly boundUserIds = new Set<string>()
  private identity?: PersistedIdentity
  private connected = false
  private lastError = ''
  private lastLoggedError = ''
  private timer?: ReturnType<typeof setInterval>
  private polling = false
  private chat?: ChatRuntime
  private kb?: KbRuntime
  private studio?: {
    synthesizeSpeechToAsset(input: { text: string; voice?: string; speed?: number }): Promise<{ id: string; title: string }>
    generate?(input: {
      kind: 'image' | 'video'
      prompt: string
      negativePrompt?: string
      size?: string
      sizeId?: string
      ratio?: string
      duration?: number
      resolution?: string
      referenceId?: string
      count?: number
    }): Promise<{ id: string; status: string; model: string; size: string }>
    getJob?(id: string): { id: string; status: string; assetIds?: string[]; error?: string; model?: string; size?: string } | undefined
    cancelJob?(id: string): unknown
    uploadAsset?(input: { filename: string; contentBase64: string }): Promise<{ id: string; title: string }>
  }
  private storyboard?: {
    planStoryboard(idea: string, count?: number): Promise<{ title: string; shots: Array<{ type: 'image' | 'video'; prompt: string; duration: number; ref: number; narration?: string }> }>
    renderFilm(projectId: string, opts?: Record<string, unknown>): Promise<{ asset: { id: string; title: string }; segments: number; srtAssetId?: string }>
  }
  private assets?: {
    get(id: string): { id: string; kind: string; ext: string; mime: string; bytes: number; title: string } | undefined
    read(id: string): Uint8Array | undefined
    filename(meta: { id: string; ext: string; title: string }): string
  }
  private hasAssets = false
  private temporalMemory?: {
    store: {
      listActiveFacts(opts?: { domain?: string }): Array<{ topicKey: string; content: string; validAt: number }>
      addFact(input: { domain: string; topicKey: string; content: string; validAt?: number; source?: string }): unknown
      invalidateFact(id: string): boolean
    }
  }

  constructor(ctx: Context, config: BridgeConfig = {}) {
    super(ctx, 'wuliBridge')
    this.relayUrl = (config.relayUrl ?? '').trim().replace(/\/+$/, '')
    this.deviceName = (config.deviceName ?? '').trim() || hostname() || '我的电脑'
    this.statePath = config.statePath?.trim() || undefined
    this.pollIntervalMs = Math.max(1000, Math.trunc(config.pollIntervalMs ?? 5000))
    this.ownerUsername = config.ownerUsername?.trim().toLowerCase() || undefined
    this.clusterSecret = config.clusterSecret?.trim() || undefined
    this.identity = this.loadIdentity()

    ctx.inject(['modelController', 'llm'], (host) => {
      this.chat = {
        controller: host.modelController as ChatRuntime['controller'],
        llm: host.llm as ChatRuntime['llm'],
      }
      host.effect(() => () => {
        this.chat = undefined
      })
    })

    // 所有可选自研服务均通过 Cordis ctx.inject 绑定，避免直接访问未注入属性抛错。
    ctx.inject(['knowledgeBase'], (host) => {
      this.kb = (host as unknown as Record<string, unknown>).knowledgeBase as KbRuntime
      host.effect(() => () => {
        this.kb = undefined
      })
    })
    ctx.inject(['studio'], (host) => {
      this.studio = (host as unknown as Record<string, unknown>).studio as BridgeService['studio']
      host.effect(() => () => {
        this.studio = undefined
      })
    })
    ctx.inject(['storyboard'], (host) => {
      this.storyboard = (host as unknown as Record<string, unknown>).storyboard as BridgeService['storyboard']
      host.effect(() => () => {
        this.storyboard = undefined
      })
    })
    ctx.inject(['assets'], (host) => {
      this.hasAssets = true
      this.assets = (host as unknown as Record<string, unknown>).assets as BridgeService['assets']
      host.effect(() => () => {
        this.hasAssets = false
        this.assets = undefined
      })
    })
    ctx.inject(['temporalMemory'], (host) => {
      this.temporalMemory = (host as unknown as Record<string, unknown>).temporalMemory as BridgeService['temporalMemory']
      host.effect(() => () => {
        this.temporalMemory = undefined
      })
    })

    ctx.effect(() => {
      if (this.relayUrl) {
        console.log(`[bridge] 已启用跨端联动 -> ${this.relayUrl}`)
        void this.tick()
        this.timer = setInterval(() => void this.tick(), this.pollIntervalMs)
      } else {
        console.log('[bridge] 未配置 relayUrl，跨端 Bridge 处于待机状态')
      }
      return () => {
        if (this.timer) clearInterval(this.timer)
        this.timer = undefined
        this.connected = false
      }
    })

    ctx.inject(['webServer'], (host) => {
      host.effect(() =>
        host.webServer.register({
          kind: 'prefix',
          path: '/bridge-api',
          auth: 'required',
          handler: (req, res) => void this.handleHttp(req, res),
        }),
      )
    })
  }

  /** 当前连接状态与设备身份摘要（不暴露 token）。 */
  status() {
    return {
      enabled: Boolean(this.relayUrl),
      relayUrl: this.relayUrl,
      deviceId: this.identity?.deviceId ?? '',
      deviceName: this.deviceName,
      connected: this.connected,
      capabilities: this.detectCapabilities(),
      lastError: this.lastError,
    }
  }

  /** 探测当前宿主已挂载的自研能力（仅读取已注入引用，避免 Cordis 未注入访问报错）。 */
  detectCapabilities(): string[] {
    const caps: string[] = []
    if (this.kb) caps.push('kb')
    if (this.studio) caps.push('studio', 'speech')
    if (this.storyboard) caps.push('canvas')
    if (this.hasAssets) caps.push('assets')
    if (this.chat) caps.push('agent')
    return caps
  }

  /** 向云端 Relay 申请一次性 6 位配对码。 */
  async createPairCode(): Promise<{ code: string; expiresAt: number }> {
    if (!this.relayUrl) throw new Error('尚未配置 relayUrl')
    await this.ensureRegistered()
    if (!this.identity) throw new Error('设备尚未注册成功')
    const data = (await this.post('/api/pair/create', { deviceId: this.identity.deviceId })) as {
      code: string
      expiresAt: number
    }
    return data
  }

  /** 收集当前宿主已配置的可用模型元数据（严格不含任何 API Key）。 */
  private async collectModels(): Promise<{
    models: Array<{ provider: string; model: string; label: string }>
    defaultModel?: { provider: string; model: string; label: string }
  }> {
    if (!this.chat) return { models: [] }
    try {
      const cat = await this.chat.controller.catalog()
      const models: Array<{ provider: string; model: string; label: string }> = []
      for (const g of cat.groups ?? []) {
        for (const m of g.models ?? []) {
          if (!g.id || !m.id) continue
          const gLabel = g.name ? `${g.name} · ` : ''
          models.push({ provider: g.id, model: m.id, label: `${gLabel}${m.name || m.id}` })
          if (models.length >= 40) break
        }
        if (models.length >= 40) break
      }
      const def = cat.default?.provider && cat.default?.model
        ? { provider: cat.default.provider, model: cat.default.model, label: cat.default.model }
        : undefined
      return { models, defaultModel: def }
    } catch {
      return { models: [] }
    }
  }

  /** 执行一次心跳与任务拉取（遇 401 时自动清理失效 identity 并重新注册）。 */
  async tick(): Promise<void> {
    if (!this.relayUrl || this.polling) return
    this.polling = true
    try {
      await this.ensureRegistered()
      if (!this.identity) return
      const modelMeta = await this.collectModels()
      const hbBody = {
        deviceId: this.identity.deviceId,
        capabilities: this.detectCapabilities(),
        models: modelMeta.models,
        defaultModel: modelMeta.defaultModel,
      }
      try {
        await this.post('/api/devices/heartbeat', hbBody)
      } catch (hbError) {
        if (hbError instanceof Error && (hbError as Error & { status?: number }).status === 401) {
          console.warn('[bridge] 设备凭证失效（401），将自动重新注册:', this.identity.deviceId)
          this.clearIdentity()
          await this.ensureRegistered()
          if (!this.identity) return
          await this.post('/api/devices/heartbeat', { ...hbBody, deviceId: this.identity.deviceId })
        } else {
          throw hbError
        }
      }
      this.connected = true
      this.lastError = ''
      this.lastLoggedError = ''
      const pulled = (await this.post('/api/tasks/pull', {
        deviceId: this.identity.deviceId,
        limit: 3,
        waitMs: 12_000,
      })) as {
        items?: RelayTask[]
      }
      for (const task of pulled.items ?? []) {
        await this.executeTask(task)
      }
      await this.syncMemories()
    } catch (error) {
      this.connected = false
      this.lastError = error instanceof Error ? error.message : String(error)
      if (this.lastError !== this.lastLoggedError) {
        this.lastLoggedError = this.lastError
        console.warn('[bridge] 跨端联动异常:', this.lastError)
      }
    } finally {
      this.polling = false
    }
  }

  /** 与云端 Relay 双向同步个人长期记忆（仅当宿主挂载了 temporalMemory 服务时执行）。 */
  private async syncMemories(): Promise<void> {
    if (!this.identity) return
    const memService = this.temporalMemory
    if (!memService) return

    try {
      const deviceId = encodeURIComponent(this.identity.deviceId)
      const res = await fetch(`${this.relayUrl}/api/memory/list?deviceId=${deviceId}`, {
        headers: { 'X-Device-Token': this.identity.token },
        signal: AbortSignal.timeout(8_000),
      })
      if (!res.ok) return
      const data = (await res.json()) as {
        items?: Array<{ topicKey: string; category: string; content: string; updatedAt: number; deleted: boolean }>
      }
      const remoteItems = data.items ?? []
      const localFacts = memService.store.listActiveFacts({ domain: 'personal' })
      const localMap = new Map(localFacts.map((f) => [f.topicKey, f]))

      // 1. 拉取远端较新的记忆到本地双时序记忆库
      for (const remote of remoteItems) {
        if (remote.deleted) continue
        const local = localMap.get(remote.topicKey)
        if (!local || (remote.updatedAt > local.validAt && remote.content !== local.content)) {
          memService.store.addFact({
            domain: 'personal',
            topicKey: remote.topicKey,
            content: remote.content,
            validAt: remote.updatedAt,
            source: 'mobile-sync',
          })
        }
      }

      // 2. 将本地独有或较新的个人规则推送到云端供小程序读取
      const remoteMap = new Map(remoteItems.map((r) => [r.topicKey, r]))
      for (const local of localFacts) {
        const remote = remoteMap.get(local.topicKey)
        if (!remote || (local.validAt > remote.updatedAt && local.content !== remote.content)) {
          await this.post('/api/memory/upsert', {
            deviceId: this.identity.deviceId,
            topicKey: local.topicKey,
            category: 'personal',
            content: local.content,
          })
        }
      }
    } catch {
      // 记忆同步失败不阻断心跳与任务执行
    }
  }

  private async ensureRegistered(): Promise<void> {
    if (this.identity?.deviceId && this.identity?.token) return
    const res = await fetch(`${this.relayUrl}/api/devices/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.clusterSecret ? { 'X-Cluster-Secret': this.clusterSecret } : {}),
      },
      body: JSON.stringify({
        deviceId: this.identity?.deviceId,
        name: this.deviceName,
        platform: currentPlatform(),
        capabilities: this.detectCapabilities(),
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`注册设备失败（${res.status}）`)
    const data = (await res.json()) as { device: { deviceId: string }; token: string }
    this.identity = { deviceId: data.device.deviceId, token: data.token }
    this.saveIdentity(this.identity)
    console.log(`[bridge] 已注册设备: ${this.identity.deviceId} (${this.deviceName})`)
    if (this.ownerUsername) {
      await this.bindOwner({ username: this.ownerUsername }).catch(() => {
        // 账号尚未初始化时静默忽略，后续浏览器登录或心跳会再触发自动绑定。
      })
    }
  }

  /** 本地电脑/桌面端直接凭同一账号密码自动挂载到该账号名下（彻底替代 6 位配对码）。 */
  async loginBind(username: string, password: string): Promise<{ ok: boolean; userId: string; username: string; deviceId: string }> {
    if (!this.relayUrl) throw new Error('尚未配置 relayUrl')
    await this.ensureRegistered()
    if (!this.identity) throw new Error('设备尚未注册成功')
    const data = (await this.post('/api/devices/login-bind', {
      deviceId: this.identity.deviceId,
      username,
      password,
    })) as { ok: boolean; userId: string; username: string; deviceId: string }
    if (data.userId) this.boundUserIds.add(data.userId)
    return data
  }

  /** 将当前设备自动归属给指定账号（登录同一账号即直连，无需手输 6 位配对码）。 */
  async bindOwner(owner: { userId?: string; username?: string }): Promise<{ ok: boolean; userId: string; username: string; deviceId: string }> {
    if (!this.relayUrl) throw new Error('尚未配置 relayUrl')
    await this.ensureRegistered()
    if (!this.identity) throw new Error('设备尚未注册成功')
    const data = (await this.post('/api/devices/bind-owner', {
      deviceId: this.identity.deviceId,
      userId: owner.userId,
      username: owner.username,
    })) as { ok: boolean; userId: string; username: string; deviceId: string }
    if (data.userId) this.boundUserIds.add(data.userId)
    return data
  }

  /** 读取同一账号下跨端统一聊天记录（支持 conversationId 多话题隔离）。 */
  async listMessages(
    limit = 60,
    afterId = 0,
    conversationId?: string,
  ): Promise<Array<{ id: number; userId: string; deviceId: string; conversationId?: string; source: string; role: string; content: string; createdAt: number }>> {
    if (!this.relayUrl) return []
    await this.ensureRegistered()
    if (!this.identity) return []
    const deviceId = encodeURIComponent(this.identity.deviceId)
    const convQuery = conversationId ? `&conversationId=${encodeURIComponent(conversationId)}` : ''
    const res = await fetch(`${this.relayUrl}/api/chat/messages?deviceId=${deviceId}&limit=${limit}&afterId=${afterId}${convQuery}`, {
      headers: { 'X-Device-Token': this.identity.token },
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) throw new Error(`拉取跨端消息失败（${res.status}）`)
    const data = (await res.json()) as {
      items?: Array<{ id: number; userId: string; deviceId: string; conversationId?: string; source: string; role: string; content: string; createdAt: number }>
    }
    return data.items ?? []
  }

  /** 将网页版 / 桌面端的一条聊天消息同步到跨端统一聊天流。 */
  async postMessage(input: { role?: 'user' | 'assistant' | 'system'; source?: 'web' | 'desktop'; content: string; conversationId?: string; sessionId?: string; externalId?: string }): Promise<unknown> {
    if (!this.relayUrl) throw new Error('尚未配置 relayUrl')
    await this.ensureRegistered()
    if (!this.identity) throw new Error('设备尚未注册成功')
    return this.post('/api/chat/messages', {
      deviceId: this.identity.deviceId,
      role: input.role ?? 'user',
      source: input.source ?? 'web',
      content: input.content,
      conversationId: input.conversationId,
      sessionId: input.sessionId,
      externalId: input.externalId,
    })
  }

  private async executeTask(task: RelayTask): Promise<void> {
    await this.report(task.taskId, { status: 'running', message: `开始执行任务：${task.title}` })
    try {
      if (task.payload.requireApproval === true) {
        await this.post('/api/approvals/request', {
          deviceId: this.identity?.deviceId,
          taskId: task.taskId,
          title: `确认执行：${task.title}`,
          detail: task.prompt.slice(0, 240),
        })
        await this.report(task.taskId, {
          status: 'waiting_approval',
          message: '任务需要你在移动端确认审批后才会继续执行',
        })
        return
      }
      if (task.kind === 'canvas_create') {
        const board = this.storyboard
        if (!board) throw new Error('本机未启用视频创作画布（custom-canvas）')
        const plan = await board.planStoryboard(task.prompt, Number(task.payload.count ?? 5))
        const totalSec = plan.shots.reduce((sum, s) => sum + (Number(s.duration) || 0), 0)
        const lines: string[] = [
          `## 🎬 分镜脚本：《${plan.title}》`,
          `共 **${plan.shots.length}** 个镜头 · 预计总时长 **${totalSec}s**`,
          '',
        ]
        plan.shots.forEach((shot, i) => {
          lines.push(`### 镜头 ${i + 1}（${shot.type === 'video' ? '动态视频' : '静帧画面'} · ${shot.duration}s）`)
          lines.push(`- **画面**：${shot.prompt}`)
          if (shot.narration?.trim()) lines.push(`- **旁白**：${shot.narration.trim()}`)
          lines.push('')
        })
        await this.report(task.taskId, {
          status: 'succeeded',
          resultText: lines.join('\n').trim(),
          message: `分镜草稿生成完成（${plan.shots.length} 镜）`,
        })
        return
      }

      if (task.kind === 'canvas_render') {
        const board = this.storyboard
        if (!board) throw new Error('本机未启用视频创作画布（custom-canvas）')
        const projectId = String(task.payload.projectId ?? '').trim()
        if (!projectId) throw new Error('缺少 projectId 参数')
        const rendered = await board.renderFilm(projectId, task.payload)
        const artifact = await this.uploadAssetToRelay(rendered.asset.id, 'video', rendered.asset.title)
        await this.report(task.taskId, {
          status: 'succeeded',
          resultText: `成片导出完成（${rendered.segments} 个镜头），已归档至作品库。`,
          artifact,
          message: '成片已同步至云端可预览',
        })
        return
      }

      if (task.kind === 'image_gen') {
        const studio = this.studio
        if (!studio || typeof studio.generate !== 'function') {
          throw new Error('本机未启用创作中心生图服务（custom-studio）')
        }
        const referenceId = await this.importReferenceFromRelay(
          typeof task.payload.referenceSignedPath === 'string' ? task.payload.referenceSignedPath : '',
          typeof task.payload.referenceFilename === 'string' ? task.payload.referenceFilename : 'reference.jpg',
        )
        const rawSize = typeof task.payload.size === 'string' ? task.payload.size.trim() : undefined
        const rawRatio = typeof task.payload.ratio === 'string' ? task.payload.ratio.trim() : undefined
        const job = await studio.generate({
          kind: 'image',
          prompt: task.prompt,
          negativePrompt: typeof task.payload.negativePrompt === 'string' ? task.payload.negativePrompt : '',
          size: rawSize,
          sizeId: rawSize,
          ratio: rawRatio,
          referenceId,
          count: 1,
        })
        await this.report(task.taskId, {
          status: 'running',
          resultText: `已接入 ${job.model || '绘图模型'}（${job.size || '默认比例'}），正在绘制画面…`,
          message: `绘图任务已入队（${job.id}）`,
        })
        if (typeof studio.getJob !== 'function') {
          await this.report(task.taskId, {
            status: 'succeeded',
            resultText: `已提交 AI 绘图任务（${job.id}），请在工作区查看产出。`,
            message: '绘图任务已提交',
          })
          return
        }
        const deadline = Date.now() + 120_000
        let lastPing = Date.now()
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 2000))
          const cur = studio.getJob(job.id)
          if (!cur) break
          if (cur.status === 'succeeded') {
            const firstAssetId = cur.assetIds?.[0]
            let artifact: RelayArtifact | undefined
            if (firstAssetId) {
              artifact = await this.uploadAssetToRelay(firstAssetId, 'image', task.title || 'AI 绘图作品')
            }
            await this.report(task.taskId, {
              status: 'succeeded',
              resultText: `绘图完成（模型：${cur.model || job.model || '默认'} · 规格：${cur.size || job.size || '默认'}）`,
              artifact,
              message: 'AI 绘图已完成并同步作品库',
            })
            return
          }
          if (cur.status === 'failed' || cur.status === 'canceled') {
            throw new Error(cur.error || (cur.status === 'canceled' ? '绘图任务已取消' : '绘图任务执行失败'))
          }
          if (Date.now() - lastPing >= 4000) {
            lastPing = Date.now()
            const ack = (await this.report(task.taskId, {
              status: 'running',
              resultText: `正在绘制中（${job.model || '绘图模型'}）…`,
            })) as { canceled?: boolean } | undefined
            if (ack?.canceled) {
              studio.cancelJob?.(job.id)
              return
            }
          }
        }
        await this.report(task.taskId, {
          status: 'succeeded',
          resultText: `绘图任务仍在后台渲染中（任务号：${job.id}），完成后会自动落入工作区素材库。`,
          message: '绘图仍在后台进行',
        })
        return
      }

      if (task.kind === 'video_gen') {
        const studio = this.studio
        if (!studio || typeof studio.generate !== 'function') {
          throw new Error('本机未启用创作中心视频生成服务（custom-studio）')
        }
        const referenceId = await this.importReferenceFromRelay(
          typeof task.payload.referenceSignedPath === 'string' ? task.payload.referenceSignedPath : '',
          typeof task.payload.referenceFilename === 'string' ? task.payload.referenceFilename : 'first-frame.jpg',
        )
        const duration = Number(task.payload.duration ?? 6)
        const resolution = typeof task.payload.resolution === 'string' ? task.payload.resolution.trim().toUpperCase() : '768P'
        const ratio = typeof task.payload.ratio === 'string' ? task.payload.ratio.trim() : '16:9'
        const job = await studio.generate({
          kind: 'video',
          prompt: task.prompt,
          duration: Number.isFinite(duration) ? duration : 6,
          resolution,
          ratio,
          referenceId,
        })
        await this.report(task.taskId, {
          status: 'running',
          resultText: `已接入 ${job.model || '视频模型'}（${resolution} · ${duration}s${referenceId ? ' · 图生视频' : ''}），视频渲染通常需要 1–3 分钟，请稍候…`,
          message: `视频任务已入队（${job.id}）`,
        })
        if (typeof studio.getJob !== 'function') {
          await this.report(task.taskId, {
            status: 'succeeded',
            resultText: `已提交视频生成任务（${job.id}），完成后将存入工作区素材库。`,
            message: '视频任务已提交',
          })
          return
        }
        const startedAt = Date.now()
        const deadline = startedAt + 360_000
        let lastPing = startedAt
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 3000))
          const cur = studio.getJob(job.id)
          if (!cur) break
          if (cur.status === 'succeeded') {
            const firstAssetId = cur.assetIds?.[0]
            let artifact: RelayArtifact | undefined
            if (firstAssetId) {
              artifact = await this.uploadAssetToRelay(firstAssetId, 'video', task.title || 'AI 视频作品')
            }
            const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
            await this.report(task.taskId, {
              status: 'succeeded',
              resultText: `视频生成完成（模型：${cur.model || job.model || '默认'} · ${resolution} · 耗时 ${elapsedSec}s），点击下方播放器即可观看或保存相册。`,
              artifact,
              message: 'AI 视频已生成并同步作品库',
            })
            return
          }
          if (cur.status === 'failed' || cur.status === 'canceled') {
            throw new Error(cur.error || (cur.status === 'canceled' ? '视频生成已取消' : '视频生成失败'))
          }
          if (Date.now() - lastPing >= 6000) {
            lastPing = Date.now()
            const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
            const ack = (await this.report(task.taskId, {
              status: 'running',
              resultText: `正在渲染视频（${job.model || '视频模型'} · 已耗时 ${elapsedSec}s）…`,
            })) as { canceled?: boolean } | undefined
            if (ack?.canceled) {
              studio.cancelJob?.(job.id)
              return
            }
          }
        }
        await this.report(task.taskId, {
          status: 'succeeded',
          resultText: `视频仍在后台渲染中（任务号：${job.id}），完成后会自动保存在网页端工作区素材库。`,
          message: '视频仍在后台渲染',
        })
        return
      }

      if (task.kind === 'speech') {
        const studio = this.studio
        if (!studio) throw new Error('本机未启用创作中心（custom-studio）')
        const asset = await studio.synthesizeSpeechToAsset({
          text: task.prompt,
          voice: typeof task.payload.voice === 'string' ? task.payload.voice : undefined,
          speed: typeof task.payload.speed === 'number' ? task.payload.speed : undefined,
        })
        const artifact = await this.uploadAssetToRelay(asset.id, 'audio', asset.title)
        await this.report(task.taskId, {
          status: 'succeeded',
          resultText: `配音已生成：**${asset.title}**，点击下方播放器即可直接试听。`,
          artifact,
          message: '配音音频已同步，可立即试听',
        })
        return
      }

      if (task.kind === 'kb_search') {
        const kb = this.kb
        if (!kb) throw new Error('本机未启用知识库插件（custom-kb）')
        const result = await kb.engine.search({ query: task.prompt, topK: 5, expandParent: true })
        const hits = result.hits ?? []
        if (hits.length === 0) {
          await this.report(task.taskId, {
            status: 'succeeded',
            resultText: `知识库中未检索到与「${task.prompt}」相关的内容。`,
            message: '检索完成（0 条命中）',
          })
          return
        }
        const summary = hits
          .map((hit, idx) => {
            const name = hit.title || hit.filePath || `文档 ${idx + 1}`
            const section = hit.sectionPath ? ` · ${hit.sectionPath}` : ''
            const body = (hit.parentContent || hit.content || '').replace(/\s+/g, ' ').trim().slice(0, 180)
            return `${idx + 1}. 【${name}${section}】\n${body}`
          })
          .join('\n\n')
        await this.report(task.taskId, {
          status: 'succeeded',
          resultText: summary,
          message: `检索完成，命中 ${hits.length} 条片段`,
        })
        return
      }

      if (task.kind === 'briefing') {
        const memFacts = this.temporalMemory ? this.temporalMemory.store.listActiveFacts({ domain: 'personal' }) : []
        const lines = [
          `## 今日工作台简报`,
          `- 设备：${this.deviceName}（在线）`,
          `- 可用能力：${this.detectCapabilities().join(' / ') || '基础对话'}`,
          `- 活跃长期记忆：${memFacts.length} 条`,
        ]
        if (memFacts.length > 0) {
          lines.push('', '### 近期关注规则')
          for (const f of memFacts.slice(0, 5)) lines.push(`- **${f.topicKey}**：${f.content.slice(0, 80)}`)
        }
        await this.report(task.taskId, {
          status: 'succeeded',
          resultText: lines.join('\n'),
          message: '简报已生成',
        })
        return
      }

      if (task.kind === 'kb_upload') {
        const kb = this.kb
        if (!kb) throw new Error('本机未启用知识库插件（custom-kb）')
        const rawName = typeof task.payload.filename === 'string' && task.payload.filename.trim()
          ? task.payload.filename.trim()
          : `upload-${Date.now()}.txt`
        const safeName = rawName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 80)
        const signedPath = typeof task.payload.signedPath === 'string' ? task.payload.signedPath.trim() : ''
        const uploadDir = join(tmpdir(), 'wuli-kb-uploads', task.taskId)
        mkdirSync(uploadDir, { recursive: true })
        const filePath = join(uploadDir, extname(safeName) ? safeName : `${safeName}.txt`)
        let fileBytes = 0
        try {
          if (signedPath) {
            const downloadUrl = /^https?:\/\//i.test(signedPath) ? signedPath : `${this.relayUrl}${signedPath.startsWith('/') ? '' : '/'}${signedPath}`
            const dl = await fetch(downloadUrl, { signal: AbortSignal.timeout(25_000) })
            if (!dl.ok) throw new Error(`下载中转文件失败（${dl.status}）`)
            const buf = Buffer.from(await dl.arrayBuffer())
            fileBytes = buf.length
            writeFileSync(filePath, buf)
          } else {
            const textContent = typeof task.payload.textContent === 'string' ? task.payload.textContent : task.prompt
            const buf = Buffer.from(textContent, 'utf8')
            fileBytes = buf.length
            writeFileSync(filePath, buf)
          }
          if (typeof kb.engine.ingest !== 'function') {
            throw new Error('当前知识库引擎未暴露 ingest 接口')
          }
          const summary = await kb.engine.ingest('mobile-uploads', filePath, {
            description: '来自微信小程序上传的资料',
          })
          const errCount = summary.errors?.length ?? 0
          const kbText = errCount > 0
            ? `资料《${safeName}》处理完成，但有 ${errCount} 个问题：${summary.errors?.[0]?.error || '未知错误'}`
            : `已将《${safeName}》（${Math.max(1, Math.round(fileBytes / 1024))} KB）解析入库到「mobile-uploads」知识库。可在「资料」页搜索或对话时开启知识库引用。`
          await this.report(task.taskId, {
            status: 'succeeded',
            resultText: kbText,
            message: `资料已入库：${safeName}`,
          })
        } finally {
          try {
            if (existsSync(filePath)) unlinkSync(filePath)
          } catch {
            // 忽略临时文件清理异常
          }
        }
        return
      }

      // 默认 agent 类型：支持模型覆盖、回复风格、知识库引用出处、伪流式吐字与随时取消。
      if (!this.chat) {
        throw new Error('当前对话模型服务未就绪，请先在「系统设置 → 模型」中配置对话模型')
      }
      const catalog = await this.chat.controller.catalog()
      const requestedModel = task.payload.model && typeof task.payload.model === 'object'
        ? (task.payload.model as { provider?: string; model?: string })
        : undefined
      let provider = requestedModel?.provider?.trim() || catalog.default?.provider || ''
      let model = requestedModel?.model?.trim() || catalog.default?.model || ''
      if (!provider || !model) {
        throw new Error('尚未选择默认对话模型，请先在网页端「系统设置 → 模型」中配置')
      }
      let resolved: { provider: string; model: string }
      let fallbackNote = ''
      try {
        resolved = await this.chat.llm.resolveCallConfig({ provider, model })
      } catch {
        if (catalog.default?.provider && catalog.default?.model) {
          resolved = await this.chat.llm.resolveCallConfig({ provider: catalog.default.provider, model: catalog.default.model })
          fallbackNote = `> 注：所选模型不可用，已自动回退到 \`${resolved.model}\`\n\n`
        } else {
          throw new Error(`模型 ${model} 不可用，请重新选择`)
        }
      }
      let contextPrefix = ''
      let sourceRefs: string[] = []
      const kb = this.kb
      if (kb && task.payload.useKb === true) {
        try {
          const found = await kb.engine.search({ query: task.prompt, topK: 3, expandParent: true })
          if (found.hits?.length) {
            sourceRefs = found.hits.map((h, i) => `[^${i + 1}] ${h.title ?? h.filePath ?? `资料 ${i + 1}`}${h.sectionPath ? ` · ${h.sectionPath}` : ''}`)
            contextPrefix = found.hits
              .map((h, i) => `[参考 ${i + 1}] ${h.title ?? h.filePath ?? ''}\n${(h.parentContent || h.content || '').slice(0, 320)}`)
              .join('\n\n')
          }
        } catch {
          // 知识库检索异常时不阻断主对话。
        }
      }
      const style = typeof task.payload.style === 'string' ? task.payload.style : 'balanced'
      const styleHint =
        style === 'concise'
          ? '请极其简练地回答，结论先行，控制在 3–5 条要点内。'
          : style === 'detailed'
            ? '请结构化、详尽地展开分析，并给出具体步骤与示例。'
            : style === 'reasoning'
              ? '请先梳理关键假设与推理步骤，再给出清晰结论与风险提示。'
              : '请用简洁清晰的简体中文直接回答。'
      const convId = typeof task.payload.conversationId === 'string' && task.payload.conversationId.trim()
        ? task.payload.conversationId.trim()
        : (task.conversationId || 'default')
      const freshContext = task.payload.freshContext === true
      let history: BridgeChatHistoryItem[] = []
      if (!freshContext) {
        try {
          history = await this.listMessages(12, 0, convId)
        } catch {
          // 拉取历史失败不阻断本轮回答
        }
      }
      await this.report(task.taskId, { status: 'running', message: `已接入 ${resolved.model}，正在生成…` })
      const userPrompt = contextPrefix
        ? `参考以下知识库资料回答问题（资料无关时可忽略，若引用请标注 [参考 N]）：\n\n${contextPrefix}\n\n问题：${task.prompt}`
        : task.prompt
      const messages = buildMultiTurnMessages(history, userPrompt, task.prompt, 10)
      const abort = new AbortController()
      const timeout = setTimeout(() => abort.abort(), 90_000)
      let answer = ''
      let lastReportAt = Date.now()
      let canceled = false
      try {
        for await (const chunk of this.chat.llm.stream({
          provider: resolved.provider,
          model: resolved.model,
          system: `你是 WuLi 个人 AI 工作台助理。你在网页端、桌面端和小程序共享连续对话，可使用清晰的 Markdown 排版。${styleHint}`,
          messages,
          maxTokens: 1600,
          signal: abort.signal,
        })) {
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
            answer += chunk.text
            if (Date.now() - lastReportAt >= 750) {
              lastReportAt = Date.now()
              const ack = (await this.report(task.taskId, {
                status: 'running',
                resultText: fallbackNote + answer,
              })) as { canceled?: boolean } | undefined
              if (ack?.canceled) {
                canceled = true
                abort.abort()
                break
              }
            }
          }
        }
      } finally {
        clearTimeout(timeout)
      }
      if (canceled) return
      const refsFooter = sourceRefs.length > 0 ? `\n\n---\n**参考来源**\n${sourceRefs.map((s) => `- ${s}`).join('\n')}` : ''
      await this.report(task.taskId, {
        status: 'succeeded',
        resultText: (fallbackNote + (answer.trim() || '模型未返回文本内容') + refsFooter),
        message: `回复完成（${resolved.model}）`,
      })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      await this.report(task.taskId, { status: 'failed', error: msg, message: `执行失败：${msg}` })
    }
  }

  /** 从 Relay 下载小程序上传的参考图并写入本地素材库，供图生图/图生视频首帧使用。 */
  private async importReferenceFromRelay(signedPath: string, filename: string): Promise<string | undefined> {
    const clean = signedPath.trim()
    if (!clean || !this.studio || typeof this.studio.uploadAsset !== 'function') return undefined
    const downloadUrl = /^https?:\/\//i.test(clean)
      ? clean
      : `${this.relayUrl}${clean.startsWith('/') ? '' : '/'}${clean}`
    const res = await fetch(downloadUrl, { signal: AbortSignal.timeout(25_000) })
    if (!res.ok) throw new Error(`下载参考图失败（${res.status}）`)
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0) return undefined
    const asset = await this.studio.uploadAsset({
      filename: filename || 'reference.jpg',
      contentBase64: buf.toString('base64'),
    })
    return asset.id
  }

  /** 将本地素材库的媒体文件上传到 Relay 中转并换取短时 HMAC 签名直链，供小程序手机端直接看图、播音或看视频。 */
  private async uploadAssetToRelay(
    assetId: string,
    kind: RelayArtifact['kind'],
    fallbackTitle: string,
  ): Promise<RelayArtifact> {
    const fallback: RelayArtifact = {
      kind,
      title: fallbackTitle,
      url: `/studio-api/asset?id=${encodeURIComponent(assetId)}`,
      assetId,
    }
    if (!this.assets || !this.identity) return fallback
    try {
      const meta = this.assets.get(assetId)
      const bytes = meta ? this.assets.read(assetId) : undefined
      if (!meta || !bytes || bytes.byteLength === 0 || bytes.byteLength > 40 * 1024 * 1024) {
        return fallback
      }
      const filename = this.assets.filename(meta)
      const base64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
      const uploaded = (await this.post('/api/files/upload', {
        deviceId: this.identity.deviceId,
        filename,
        mime: meta.mime,
        base64,
      }, 60_000)) as { fileId?: string; signedPath?: string; mime?: string; bytes?: number }
      if (!uploaded?.signedPath) return fallback
      return {
        kind,
        title: meta.title || fallbackTitle,
        url: uploaded.signedPath,
        assetId,
        fileId: uploaded.fileId,
        mime: uploaded.mime || meta.mime,
        bytes: uploaded.bytes ?? bytes.byteLength,
      }
    } catch {
      return fallback
    }
  }

  private async report(taskId: string, body: Record<string, unknown>): Promise<unknown> {
    if (!this.identity) return undefined
    return this.post('/api/tasks/report', { deviceId: this.identity.deviceId, taskId, ...body })
  }

  private async post(path: string, body: Record<string, unknown>, timeoutMs = 15_000): Promise<unknown> {
    const res = await fetch(`${this.relayUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.identity?.token ? { 'X-Device-Token': this.identity.token } : {}),
        ...(this.clusterSecret ? { 'X-Cluster-Secret': this.clusterSecret } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      const err = new Error(`Relay 接口 ${path} 返回 ${res.status}`) as Error & { status?: number }
      err.status = res.status
      throw err
    }
    return res.json()
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/bridge-api', 'http://127.0.0.1')
    const pathname = url.pathname.replace(/\/+$/, '')
    const method = (req.method ?? 'GET').toUpperCase()
    try {
      if (pathname === '/bridge-api/status' && method === 'GET') {
        return sendJson(res, 200, this.status())
      }
      if (pathname === '/bridge-api/pair' && method === 'POST') {
        return sendJson(res, 200, await this.createPairCode())
      }
      if (pathname === '/bridge-api/login-bind' && method === 'POST') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
        const username = typeof body.username === 'string' ? body.username.trim() : ''
        const password = typeof body.password === 'string' ? body.password : ''
        if (!username || !password) return sendJson(res, 400, { error: '请填写用户名与密码' })
        return sendJson(res, 200, await this.loginBind(username, password))
      }
      if (pathname === '/bridge-api/bind-current-user' && method === 'POST') {
        const userId = typeof req.headers['x-wuli-user-id'] === 'string' ? req.headers['x-wuli-user-id'].trim() : ''
        const username = typeof req.headers['x-wuli-username'] === 'string' ? req.headers['x-wuli-username'].trim() : ''
        if (!userId && !username) return sendJson(res, 200, { ok: false, reason: 'no_gateway_user' })
        if (userId && this.boundUserIds.has(userId)) {
          return sendJson(res, 200, { ok: true, alreadyBound: true, deviceId: this.identity?.deviceId ?? '' })
        }
        return sendJson(res, 200, await this.bindOwner({ userId, username }))
      }
      if (pathname === '/bridge-api/messages' && method === 'GET') {
        const limit = Number(url.searchParams.get('limit') ?? '60')
        const afterId = Number(url.searchParams.get('afterId') ?? '0')
        const conversationId = url.searchParams.get('conversationId')?.trim() || undefined
        return sendJson(res, 200, { items: await this.listMessages(Number.isFinite(limit) ? limit : 60, Number.isFinite(afterId) ? afterId : 0, conversationId) })
      }
      if (pathname === '/bridge-api/messages' && method === 'POST') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
        const content = typeof body.content === 'string' ? body.content.trim() : ''
        if (!content) return sendJson(res, 400, { error: '消息内容不能为空' })
        const role = body.role === 'assistant' || body.role === 'system' ? body.role : 'user'
        const source = body.source === 'desktop' ? 'desktop' : 'web'
        const conversationId = typeof body.conversationId === 'string' && body.conversationId.trim() ? body.conversationId.trim() : undefined
        return sendJson(res, 201, await this.postMessage({ role, source, content, conversationId }))
      }
      sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` })
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  private loadIdentity(): PersistedIdentity | undefined {
    if (!this.statePath || !existsSync(this.statePath)) return undefined
    try {
      const parsed = JSON.parse(readFileSync(this.statePath, 'utf8')) as PersistedIdentity
      return parsed.deviceId && parsed.token ? parsed : undefined
    } catch {
      return undefined
    }
  }

  private saveIdentity(identity: PersistedIdentity): void {
    if (!this.statePath) return
    mkdirSync(dirname(this.statePath), { recursive: true })
    writeFileSync(this.statePath, JSON.stringify(identity, null, 2), 'utf8')
  }

  private clearIdentity(): void {
    this.identity = undefined
    this.boundUserIds.clear()
    if (!this.statePath || !existsSync(this.statePath)) return
    try {
      unlinkSync(this.statePath)
    } catch {
      // 忽略文件删除失败，内存身份已清空
    }
  }
}

export const name = 'custom-bridge'

export default BridgeService
