import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isRelayTaskKind, sanitizeModelOptions, type RelayArtifact, type RelayDevice, type RelayTaskStatus } from './protocol.ts'
import { RelayStore } from './store.ts'

/** 请求体上限（普通 JSON 1 MB，媒体中转上传支持单文件 40 MB / JSON 56 MB）。 */
const MAX_BODY_BYTES = 1024 * 1024
const MAX_UPLOAD_FILE_BYTES = 40 * 1024 * 1024
const MAX_UPLOAD_BODY_BYTES = 56 * 1024 * 1024
const FILE_SIGN_TTL_MS = 3600 * 1000
const ALLOWED_UPLOAD_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.wav', '.m4a', '.mp4', '.webm', '.pdf', '.txt', '.md', '.csv', '.json', '.docx', '.srt'])

/** 生成带短时过期时间与 HMAC-SHA256 签名的文件访问查询参数。 */
function signFileQuery(fileId: string, exp: number, masterKey: string): string {
  const payload = `${fileId}:${exp}`
  return createHmac('sha256', masterKey).update(payload).digest('base64url')
}

function verifyFileQuery(fileId: string, exp: number, sig: string, masterKey: string): boolean {
  if (!fileId || !Number.isFinite(exp) || exp < Date.now() || !sig) return false
  const expected = Buffer.from(signFileQuery(fileId, exp, masterKey))
  const actual = Buffer.from(sig)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

function safeFilename(raw: string): string {
  const cleaned = raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  return cleaned.slice(0, 100) || 'file.bin'
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Token, X-Client-Token, X-Cluster-Secret',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  })
  res.end(JSON.stringify(payload))
}

/** 校验同集群内网共享密钥（仅同集群部署的云端工作站可标记为默认自动对接设备）。 */
function hasValidClusterSecret(req: IncomingMessage): boolean {
  const expected = process.env.RELAY_CLUSTER_SECRET?.trim()
  if (!expected) return false
  const header = req.headers['x-cluster-secret']
  const actual = typeof header === 'string' ? header.trim() : ''
  if (!actual) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(actual)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 判定当前访问范围是否有权访问目标任务（在共享云端工作站上严格按 ownerUserId 隔离）。 */
function canAccessTask(store: RelayStore, scope: ClientScope, task: { deviceId: string; ownerUserId?: string }): boolean {
  if (!scope.deviceIds.includes(task.deviceId)) return false
  if (scope.mode === 'user' && scope.userId) {
    if (task.ownerUserId && task.ownerUserId !== scope.userId) return false
    if (!task.ownerUserId) {
      const dev = store.getDevice(task.deviceId)
      if (dev?.shared && !store.userOwnsDevice(scope.userId, task.deviceId)) return false
    }
  }
  return true
}

async function readJson(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) throw new Error('请求体过大')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  const parsed = JSON.parse(raw) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('请求体必须是 JSON 对象')
  return parsed as Record<string, unknown>
}

function deviceToken(req: IncomingMessage): string {
  const header = req.headers['x-device-token']
  if (typeof header === 'string' && header.trim()) return header.trim()
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : ''
  return auth.replace(/^Bearer\s+/i, '').trim()
}

function clientToken(req: IncomingMessage): string {
  const header = req.headers['x-client-token']
  return typeof header === 'string' ? header.trim() : ''
}

function userBearerToken(req: IncomingMessage): string {
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : ''
  const match = auth.match(/^Bearer\s+(.+)$/i)
  return match?.[1]?.trim() ?? ''
}

function resolveMasterKey(): string {
  const val = process.env.RELAY_MASTER_KEY?.trim()
  if (val) return val
  if (process.env.RELAY_REQUIRE_MASTER_KEY === 'true') {
    throw new Error('生产模式已启用 RELAY_REQUIRE_MASTER_KEY=true，请先配置强随机 RELAY_MASTER_KEY')
  }
  return 'wuli-dev-only-change-in-production'
}

/** 轻量内存滑动窗口限流器，防止公网暴刷与暴力破解密码。 */
function createRateLimiter(maxPerMinute: number) {
  const buckets = new Map<string, number[]>()
  return (key: string): boolean => {
    const now = Date.now()
    const windowStart = now - 60_000
    const list = (buckets.get(key) ?? []).filter((ts) => ts > windowStart)
    if (list.length >= maxPerMinute) {
      buckets.set(key, list)
      return false
    }
    list.push(now)
    buckets.set(key, list)
    return true
  }
}

function authorizedClientDevice(store: RelayStore, req: IncomingMessage): string | undefined {
  return store.resolveClientDeviceId(clientToken(req))
}

interface ClientScope {
  readonly mode: 'user' | 'client'
  readonly userId?: string
  readonly deviceIds: string[]
  readonly devices: RelayDevice[]
}

/**
 * 统一解析客户端访问范围：
 * 1. 优先支持账号 Bearer 令牌（登录同一账号即可直连名下全部设备，无需手输配对码）；
 * 2. 向后兼容旧版 6 位配对码签发的 X-Client-Token。
 */
function resolveClientScope(store: RelayStore, req: IncomingMessage): ClientScope | undefined {
  const bearer = userBearerToken(req)
  if (bearer) {
    const user = store.resolveUserByToken(bearer)
    if (user) {
      const devices = store.listUserDevices(user.userId)
      return {
        mode: 'user',
        userId: user.userId,
        deviceIds: devices.map((d) => d.deviceId),
        devices,
      }
    }
  }
  const boundDeviceId = authorizedClientDevice(store, req)
  if (boundDeviceId) {
    const dev = store.getDevice(boundDeviceId)
    return {
      mode: 'client',
      deviceIds: [boundDeviceId],
      devices: dev ? [dev] : [],
    }
  }
  return undefined
}

/** 从账号名下或配对设备列表中挑选目标设备（优先在线设备）。 */
function pickDefaultDeviceId(scope: ClientScope): string | undefined {
  const online = scope.devices.find((d) => d.online)
  return online?.deviceId ?? scope.deviceIds[0]
}

/** 创建 Relay HTTP 请求处理器，便于独立部署与集成测试复用。 */
export function createRelayHandler(store: RelayStore, options?: { filesDir?: string }) {
  const generalLimiter = createRateLimiter(240)
  const authLimiter = createRateLimiter(20)
  const taskEvents = new EventEmitter()
  taskEvents.setMaxListeners(100)
  const filesDir = options?.filesDir || join(process.cwd(), 'data', 'relay-files')

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase()
    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Token, X-Client-Token',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      })
      res.end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = url.pathname.replace(/\/+$/, '') || '/'
    const clientIp = (typeof req.headers['x-real-ip'] === 'string' && req.headers['x-real-ip']) || req.socket.remoteAddress || 'unknown'

    if (pathname !== '/health') {
      const allowed = pathname.startsWith('/api/auth/')
        ? authLimiter(`${clientIp}:auth`)
        : generalLimiter(clientIp)
      if (!allowed) {
        return sendJson(res, 429, { error: '请求过于频繁，请稍后再试' })
      }
    }

    try {
      if (pathname === '/health' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          service: 'wuli-relay',
          features: ['auto-attach', 'device-manage', 'memory-sync', 'auth', 'byok', 'sse', 'audit', 'rate-limit', 'models', 'conversations', 'signed-files', 'cancel', 'briefing'],
        })
      }

      // 1. 设备注册与心跳（本地/云端 DSH Bridge 调用；带合法 X-Cluster-Secret 自动成为默认云端工作站）
      if (pathname === '/api/devices/register' && method === 'POST') {
        const body = await readJson(req)
        const models = sanitizeModelOptions(body.models)
        const defaultModel = body.defaultModel ? sanitizeModelOptions([body.defaultModel])[0] : undefined
        const shared = hasValidClusterSecret(req) ? true : undefined
        const result = store.registerDevice({
          deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
          name: typeof body.name === 'string' ? body.name : '我的电脑',
          platform: (typeof body.platform === 'string' ? body.platform : 'windows') as RelayDevice['platform'],
          capabilities: Array.isArray(body.capabilities)
            ? body.capabilities.filter((item): item is string => typeof item === 'string')
            : [],
          models,
          defaultModel,
          shared,
        })
        return sendJson(res, 200, result)
      }

      if (pathname === '/api/devices/heartbeat' && method === 'POST') {
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const clusterShared = hasValidClusterSecret(req) ? true : undefined
        const meta =
          body.models !== undefined || body.capabilities !== undefined || body.defaultModel !== undefined || clusterShared !== undefined
            ? {
                capabilities: Array.isArray(body.capabilities)
                  ? body.capabilities.filter((item): item is string => typeof item === 'string')
                  : undefined,
                models: body.models !== undefined ? sanitizeModelOptions(body.models) : undefined,
                defaultModel: body.defaultModel !== undefined ? sanitizeModelOptions([body.defaultModel])[0] : undefined,
                shared: clusterShared,
              }
            : undefined
        const device = store.heartbeat(deviceId, deviceToken(req), meta)
        if (!device) return sendJson(res, 401, { error: '设备认证失败' })
        return sendJson(res, 200, { device })
      }

      // 本地电脑/桌面端凭同一套账号密码直接挂载到账号名下（彻底替代 6 位配对码）
      if (pathname === '/api/devices/login-bind' && method === 'POST') {
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        if (!store.verifyDeviceToken(deviceId, deviceToken(req))) {
          return sendJson(res, 401, { error: '设备认证失败' })
        }
        const username = typeof body.username === 'string' ? body.username : ''
        const password = typeof body.password === 'string' ? body.password : ''
        const login = store.loginUser(username, password)
        if (!login) return sendJson(res, 401, { error: '用户名或密码不正确，或账号已被禁用' })
        store.bindDeviceToUser(login.user.userId, deviceId)
        store.revokeUserSession(login.accessToken)
        store.logAudit({ actorType: 'user', actorId: login.user.userId, action: 'device.auto_bind', target: deviceId, detail: 'login-bind' })
        return sendJson(res, 200, { ok: true, userId: login.user.userId, username: login.user.username, deviceId })
      }

      if (pathname === '/api/devices/rename' && method === 'POST') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        if (!deviceId || !name) return sendJson(res, 400, { error: '请填写设备 ID 与新名称' })
        const updated = store.renameUserDevice(user.userId, deviceId, name)
        if (!updated) return sendJson(res, 403, { error: '设备不存在或无权重命名' })
        store.logAudit({ actorType: 'user', actorId: user.userId, action: 'device.rename', target: deviceId, detail: updated.name })
        return sendJson(res, 200, { device: updated })
      }

      if (pathname === '/api/devices/remove' && method === 'POST') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        if (!deviceId) return sendJson(res, 400, { error: '缺少 deviceId' })
        const resRm = store.removeUserDevice(user.userId, deviceId)
        if (!resRm.ok) return sendJson(res, 400, { error: resRm.error || '移除失败' })
        store.logAudit({ actorType: 'user', actorId: user.userId, action: 'device.remove', target: deviceId })
        return sendJson(res, 200, { ok: true })
      }

      if (pathname === '/api/devices/bind-owner' && method === 'POST') {
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        if (!store.verifyDeviceToken(deviceId, deviceToken(req))) {
          return sendJson(res, 401, { error: '设备认证失败' })
        }
        const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
        const username = typeof body.username === 'string' ? body.username.trim() : ''
        let owner = userId ? store.getUser(userId) : undefined
        if (owner && owner.disabled) owner = undefined
        if (owner) {
          store.bindDeviceToUser(owner.userId, deviceId)
        } else if (username) {
          owner = store.bindDeviceToUsername(username, deviceId)
        }
        if (!owner) return sendJson(res, 404, { error: '目标账号不存在或已禁用' })
        store.logAudit({ actorType: 'device', actorId: owner.userId, action: 'device.auto_bind', target: deviceId })
        return sendJson(res, 200, { ok: true, userId: owner.userId, username: owner.username, deviceId })
      }

      if (pathname === '/api/devices' && method === 'GET') {
        const scope = resolveClientScope(store, req)
        if (!scope) return sendJson(res, 401, { error: '请先登录账号或绑定设备' })
        return sendJson(res, 200, { items: scope.devices })
      }

      // 2. 6 位短码配对绑定（签发专属 clientToken，禁止匿名枚举设备）
      if (pathname === '/api/pair/create' && method === 'POST') {
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const pair = store.createPairCode(deviceId, deviceToken(req))
        if (!pair) return sendJson(res, 401, { error: '设备认证失败' })
        return sendJson(res, 200, pair)
      }

      if (pathname === '/api/pair/claim' && method === 'POST') {
        const body = await readJson(req)
        const code = typeof body.code === 'string' ? body.code.trim() : ''
        if (!code) return sendJson(res, 400, { error: '请输入 6 位配对码' })
        const claimed = store.claimPairCode(code)
        if (!claimed) return sendJson(res, 404, { error: '配对码无效或已过期' })
        return sendJson(res, 200, claimed)
      }

      if (pathname === '/api/client/unbind' && method === 'POST') {
        const token = clientToken(req)
        if (!token) return sendJson(res, 401, { error: '缺少客户端凭证' })
        store.revokeClientToken(token)
        return sendJson(res, 200, { ok: true })
      }

      // 3. 任务下发、领取、事件汇报与查询（支持账号 Bearer 免配对直连，并向后兼容 X-Client-Token）
      if (pathname === '/api/tasks' && method === 'POST') {
        const scope = resolveClientScope(store, req)
        if (!scope) return sendJson(res, 401, { error: '请先登录账号或绑定设备' })
        const body = await readJson(req)
        const requestedDeviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim() : ''
        const deviceId = requestedDeviceId || pickDefaultDeviceId(scope) || ''
        if (!deviceId) return sendJson(res, 404, { error: '当前账号下还没有在线电脑或工作区，请先打开网页端/桌面端登录同一账号' })
        if (!scope.deviceIds.includes(deviceId)) return sendJson(res, 403, { error: '无权向其他用户的设备下发任务' })
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
        const kind = isRelayTaskKind(body.kind) ? body.kind : 'agent'
        if (!store.getDevice(deviceId)) {
          return sendJson(res, 404, { error: '目标设备不存在，请先打开对应工作区' })
        }
        if (!prompt) return sendJson(res, 400, { error: '请输入任务指令' })
        const payload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? (body.payload as Record<string, unknown>)
          : {}
        const conversationId =
          (typeof body.conversationId === 'string' && body.conversationId.trim()) ||
          (typeof payload.conversationId === 'string' && payload.conversationId.trim()) ||
          'default'
        const task = store.createTask({
          deviceId,
          ownerUserId: scope.userId,
          conversationId,
          kind,
          title: typeof body.title === 'string' ? body.title : undefined,
          prompt,
          payload: { ...payload, conversationId },
        })
        const ownerIds = scope.userId ? [scope.userId] : store.getDeviceOwnerUserIds(deviceId)
        for (const uid of ownerIds.length > 0 ? ownerIds : ['']) {
          try {
            store.appendChatMessage({
              userId: uid || undefined,
              deviceId,
              conversationId,
              source: 'mobile',
              role: 'user',
              content: prompt,
              externalId: `${task.taskId}:prompt`,
            })
          } catch {
            // 同步聊天记录失败不影响任务下发
          }
        }
        taskEvents.emit(`task:${deviceId}`)
        return sendJson(res, 200, { task })
      }

      if (pathname === '/api/tasks' && method === 'GET') {
        const scope = resolveClientScope(store, req)
        if (!scope) return sendJson(res, 401, { error: '请先登录账号或绑定设备' })
        const requestedDeviceId = url.searchParams.get('deviceId')?.trim()
        if (requestedDeviceId && !scope.deviceIds.includes(requestedDeviceId)) {
          return sendJson(res, 403, { error: '无权查看其他设备的任务' })
        }
        const conversationId = url.searchParams.get('conversationId')?.trim() || undefined
        const limit = Number(url.searchParams.get('limit') ?? '30')
        const safeLimit = Number.isFinite(limit) ? limit : 30
        const items = requestedDeviceId
          ? store.listTasks(requestedDeviceId, safeLimit, conversationId, scope.userId)
          : store.listTasksForDevices(scope.deviceIds, safeLimit, conversationId, scope.userId)
        return sendJson(res, 200, { items })
      }

      if (pathname === '/api/tasks/cancel' && method === 'POST') {
        const scope = resolveClientScope(store, req)
        if (!scope) return sendJson(res, 401, { error: '请先登录账号或绑定设备' })
        const body = await readJson(req)
        const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : ''
        const existing = store.getTask(taskId)
        if (!existing) return sendJson(res, 404, { error: '任务不存在' })
        if (!canAccessTask(store, scope, existing)) return sendJson(res, 403, { error: '无权取消其他用户的任务' })
        const task = store.cancelTask(taskId)
        return sendJson(res, 200, { task })
      }

      if (pathname === '/api/tasks/pull' && method === 'POST') {
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const token = deviceToken(req)
        if (!store.verifyDeviceToken(deviceId, token)) {
          return sendJson(res, 401, { error: '设备认证失败' })
        }
        const rawLimit = Number(body.limit ?? 5)
        const limit = Number.isFinite(rawLimit) ? rawLimit : 5
        let items = store.pullPendingTasks(deviceId, token, limit)
        const rawWait = Number(body.waitMs ?? 0)
        const waitMs = Number.isFinite(rawWait) ? Math.max(0, Math.min(25_000, Math.trunc(rawWait))) : 0
        if (items.length === 0 && waitMs > 0) {
          await new Promise<void>((resolve) => {
            const eventKey = `task:${deviceId}`
            const done = () => {
              clearTimeout(timer)
              taskEvents.off(eventKey, done)
              req.off('close', done)
              resolve()
            }
            const timer = setTimeout(done, waitMs)
            taskEvents.once(eventKey, done)
            req.once('close', done)
          })
          items = store.pullPendingTasks(deviceId, token, limit)
        }
        return sendJson(res, 200, { items })
      }

      if (pathname === '/api/tasks/detail' && method === 'GET') {
        const scope = resolveClientScope(store, req)
        if (!scope) return sendJson(res, 401, { error: '请先登录账号或绑定设备' })
        const taskId = url.searchParams.get('taskId')?.trim() || ''
        const afterSeq = Number(url.searchParams.get('afterSeq') ?? '0')
        const task = store.getTask(taskId)
        if (!task) return sendJson(res, 404, { error: '任务不存在' })
        if (!canAccessTask(store, scope, task)) return sendJson(res, 403, { error: '无权查看其他用户的任务详情' })
        return sendJson(res, 200, {
          task,
          events: store.listEvents(taskId, Number.isFinite(afterSeq) ? afterSeq : 0),
          approvals: store.listApprovals(taskId),
        })
      }

      if (pathname === '/api/tasks/report' && method === 'POST') {
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : ''
        if (!store.verifyDeviceToken(deviceId, deviceToken(req))) {
          return sendJson(res, 401, { error: '设备认证失败' })
        }
        const existing = store.getTask(taskId)
        if (!existing || existing.deviceId !== deviceId) return sendJson(res, 404, { error: '任务不存在' })
        const status = typeof body.status === 'string' ? (body.status as RelayTaskStatus) : undefined
        const resultText = typeof body.resultText === 'string' ? body.resultText : undefined
        const errorText = typeof body.error === 'string' ? body.error : undefined
        const artifact = body.artifact && typeof body.artifact === 'object'
          ? (body.artifact as RelayArtifact)
          : undefined
        const task = store.updateTask(taskId, { status, resultText, error: errorText, artifact })
        if (typeof body.message === 'string' && body.message.trim()) {
          store.appendEvent(
            taskId,
            artifact ? 'artifact' : errorText ? 'error' : 'progress',
            body.message.trim(),
            artifact ? { ...artifact } : undefined,
          )
        }
        if (task && (status === 'succeeded' || status === 'failed')) {
          const reply = status === 'succeeded' ? (task.resultText || '已完成') : `执行失败：${task.error || '未知错误'}`
          const ownerIds = task.ownerUserId ? [task.ownerUserId] : store.getDeviceOwnerUserIds(deviceId)
          for (const uid of ownerIds.length > 0 ? ownerIds : ['']) {
            try {
              store.appendChatMessage({
                userId: uid || undefined,
                deviceId,
                conversationId: task.conversationId,
                source: 'task',
                role: 'assistant',
                content: reply,
                externalId: `${task.taskId}:result`,
              })
            } catch {
              // 同步聊天记录失败不影响任务汇报
            }
          }
        }
        return sendJson(res, 200, { task, canceled: existing.status === 'canceled' })
      }

      // 4. 远程审批
      if (pathname === '/api/approvals/request' && method === 'POST') {
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : ''
        if (!store.verifyDeviceToken(deviceId, deviceToken(req))) {
          return sendJson(res, 401, { error: '设备认证失败' })
        }
        const existing = store.getTask(taskId)
        if (!existing || existing.deviceId !== deviceId) return sendJson(res, 404, { error: '任务不存在' })
        const approval = store.requestApproval(
          taskId,
          typeof body.title === 'string' ? body.title : '敏感操作确认',
          typeof body.detail === 'string' ? body.detail : '',
        )
        return sendJson(res, 200, { approval })
      }

      if (pathname === '/api/approvals/resolve' && method === 'POST') {
        const scope = resolveClientScope(store, req)
        if (!scope) return sendJson(res, 401, { error: '请先登录账号或绑定设备' })
        const body = await readJson(req)
        const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : ''
        if (!approvalId) return sendJson(res, 400, { error: '缺少 approvalId' })
        const ownerTaskId = store.getApprovalTaskId(approvalId)
        if (!ownerTaskId) return sendJson(res, 404, { error: '审批请求不存在或已处理' })
        const ownerTask = store.getTask(ownerTaskId)
        if (!ownerTask || !canAccessTask(store, scope, ownerTask)) {
          return sendJson(res, 403, { error: '无权处理其他用户的审批请求' })
        }
        const approval = store.resolveApproval(approvalId, body.approved === true)
        if (!approval) return sendJson(res, 404, { error: '审批请求不存在或已处理' })
        return sendJson(res, 200, { approval })
      }

      // 5. Phase 8 跨端长期记忆同步（支持账号 Bearer、X-Client-Token 与 X-Device-Token）
      if (pathname === '/api/memory/list' && method === 'GET') {
        const scope = resolveClientScope(store, req)
        const devId = url.searchParams.get('deviceId')?.trim() || ''
        const isDeviceAuth = devId && store.verifyDeviceToken(devId, deviceToken(req))
        if (scope && devId && !scope.deviceIds.includes(devId)) {
          return sendJson(res, 403, { error: '无权读取其他设备的记忆' })
        }
        const targetDeviceId = (devId && (isDeviceAuth || scope?.deviceIds.includes(devId)) ? devId : '') || (scope ? pickDefaultDeviceId(scope) : '') || ''
        if (!targetDeviceId) {
          if (scope) return sendJson(res, 200, { items: [] })
          return sendJson(res, 401, { error: '未授权：请先登录账号或提供有效设备凭证' })
        }
        const includeDeleted = url.searchParams.get('includeDeleted') === '1'
        return sendJson(res, 200, { items: store.listMemories(targetDeviceId, includeDeleted) })
      }

      if (pathname === '/api/memory/upsert' && method === 'POST') {
        const scope = resolveClientScope(store, req)
        const body = await readJson(req)
        const devId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const isDeviceAuth = devId && store.verifyDeviceToken(devId, deviceToken(req))
        if (scope && devId && !scope.deviceIds.includes(devId)) {
          return sendJson(res, 403, { error: '无权操作其他设备的记忆' })
        }
        const targetDeviceId = (devId && (isDeviceAuth || scope?.deviceIds.includes(devId)) ? devId : '') || (scope ? pickDefaultDeviceId(scope) : '') || ''
        if (!targetDeviceId) return sendJson(res, 401, { error: '未授权：请先登录账号或绑定设备' })
        const topicKey = typeof body.topicKey === 'string' ? body.topicKey.trim() : ''
        const content = typeof body.content === 'string' ? body.content.trim() : ''
        if (!topicKey || !content) return sendJson(res, 400, { error: '缺少 topicKey 或 content' })
        const item = store.upsertMemory({
          deviceId: targetDeviceId,
          topicKey,
          category: typeof body.category === 'string' ? body.category : 'personal',
          content,
        })
        return sendJson(res, 200, { item })
      }

      if (pathname === '/api/memory/delete' && method === 'POST') {
        const scope = resolveClientScope(store, req)
        if (!scope) return sendJson(res, 401, { error: '请先登录账号或绑定设备' })
        const body = await readJson(req)
        const devId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        if (devId && !scope.deviceIds.includes(devId)) return sendJson(res, 403, { error: '无权删除其他设备的记忆' })
        const targetDeviceId = devId || pickDefaultDeviceId(scope) || ''
        const topicKey = typeof body.topicKey === 'string' ? body.topicKey.trim() : ''
        if (!topicKey || !targetDeviceId) return sendJson(res, 400, { error: '缺少 topicKey 或可用设备' })
        const ok = store.deleteMemory(targetDeviceId, topicKey)
        return sendJson(res, ok ? 200 : 404, { ok })
      }

      // 5.5 跨端统一聊天记录（网页版 / 桌面端 / 小程序登录同一账号即互通可见，支持 conversationId 多话题）
      if (pathname === '/api/chat/messages' && method === 'GET') {
        const limit = Number(url.searchParams.get('limit') ?? '60')
        const afterId = Number(url.searchParams.get('afterId') ?? '0')
        const conversationId = url.searchParams.get('conversationId')?.trim() || undefined
        const safeLimit = Number.isFinite(limit) ? limit : 60
        const safeAfter = Number.isFinite(afterId) ? afterId : 0
        const scope = resolveClientScope(store, req)
        if (scope?.userId) {
          return sendJson(res, 200, { items: store.listChatMessages({ userId: scope.userId, conversationId, limit: safeLimit, afterId: safeAfter }) })
        }
        const devId = url.searchParams.get('deviceId')?.trim() || ''
        if (devId && store.verifyDeviceToken(devId, deviceToken(req))) {
          const owners = store.getDeviceOwnerUserIds(devId)
          const items = owners.length > 0
            ? store.listChatMessages({ userId: owners[0], conversationId, limit: safeLimit, afterId: safeAfter })
            : store.listChatMessages({ deviceId: devId, conversationId, limit: safeLimit, afterId: safeAfter })
          return sendJson(res, 200, { items })
        }
        if (scope?.deviceIds[0]) {
          return sendJson(res, 200, { items: store.listChatMessages({ deviceId: scope.deviceIds[0], conversationId, limit: safeLimit, afterId: safeAfter }) })
        }
        return sendJson(res, 401, { error: '请先登录账号或提供有效设备凭证' })
      }

      if (pathname === '/api/chat/messages' && method === 'POST') {
        const body = await readJson(req)
        const content = typeof body.content === 'string' ? body.content.trim() : ''
        if (!content) return sendJson(res, 400, { error: '消息内容不能为空' })
        const role = body.role === 'assistant' || body.role === 'system' ? body.role : 'user'
        const source = body.source === 'web' || body.source === 'desktop' || body.source === 'task' ? body.source : 'mobile'
        const conversationId = typeof body.conversationId === 'string' && body.conversationId.trim() ? body.conversationId.trim() : 'default'
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const externalId = typeof body.externalId === 'string' ? body.externalId : ''

        const scope = resolveClientScope(store, req)
        if (scope?.userId) {
          const requestedDev = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
          const deviceId = requestedDev && scope.deviceIds.includes(requestedDev) ? requestedDev : (pickDefaultDeviceId(scope) ?? '')
          const item = store.appendChatMessage({
            userId: scope.userId,
            deviceId,
            conversationId,
            source,
            role,
            content,
            sessionId,
            externalId,
          })
          return sendJson(res, 201, { item })
        }
        const devId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        if (devId && store.verifyDeviceToken(devId, deviceToken(req))) {
          const owners = store.getDeviceOwnerUserIds(devId)
          const item = store.appendChatMessage({
            userId: owners[0] ?? '',
            deviceId: devId,
            conversationId,
            source,
            role,
            content,
            sessionId,
            externalId,
          })
          return sendJson(res, 201, { item })
        }
        if (scope?.deviceIds[0]) {
          const item = store.appendChatMessage({
            deviceId: scope.deviceIds[0],
            conversationId,
            source,
            role,
            content,
            sessionId,
            externalId,
          })
          return sendJson(res, 201, { item })
        }
        return sendJson(res, 401, { error: '请先登录账号或提供有效设备凭证' })
      }

      // 5.6 多话题管理
      if (pathname === '/api/conversations' && method === 'GET') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        return sendJson(res, 200, { items: store.listConversations(user.userId) })
      }

      if (pathname === '/api/conversations' && method === 'POST') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const body = await readJson(req)
        const item = store.createConversation(user.userId, typeof body.title === 'string' ? body.title : undefined)
        return sendJson(res, 201, { item })
      }

      if (pathname === '/api/conversations/update' && method === 'POST') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const body = await readJson(req)
        const conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : ''
        if (!conversationId) return sendJson(res, 400, { error: '缺少 conversationId' })
        if (conversationId === 'default') store.ensureDefaultConversation(user.userId)
        const item = store.updateConversation(user.userId, conversationId, {
          title: typeof body.title === 'string' ? body.title : undefined,
          pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
        })
        if (!item) return sendJson(res, 404, { error: '话题不存在' })
        return sendJson(res, 200, { item })
      }

      if (pathname === '/api/conversations/delete' && method === 'POST') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const body = await readJson(req)
        const conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : ''
        if (!conversationId || conversationId === 'default') return sendJson(res, 400, { error: '默认对话不可删除' })
        const ok = store.deleteConversation(user.userId, conversationId)
        return sendJson(res, ok ? 200 : 404, { ok })
      }

      // 5.7 文件中转与短时 HMAC 签名直链（拍照识图 / 微信文件上传知识库 / 产物手机直看与播放）
      if (pathname === '/api/files/upload' && method === 'POST') {
        const scope = resolveClientScope(store, req)
        const body = await readJson(req, MAX_UPLOAD_BODY_BYTES)
        const devId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const isDeviceAuth = devId && store.verifyDeviceToken(devId, deviceToken(req))
        if (!scope && !isDeviceAuth) return sendJson(res, 401, { error: '请先登录账号或提供有效设备凭证' })
        const rawName = typeof body.filename === 'string' ? body.filename : 'file.bin'
        const filename = safeFilename(rawName)
        const ext = extname(filename).toLowerCase()
        if (!ALLOWED_UPLOAD_EXT.has(ext)) {
          return sendJson(res, 400, { error: `不支持的文件类型: ${ext || '未知'}` })
        }
        const base64 = typeof body.base64 === 'string' ? body.base64.replace(/^data:[^;]+;base64,/, '').trim() : ''
        if (!base64) return sendJson(res, 400, { error: '文件内容为空' })
        const buf = Buffer.from(base64, 'base64')
        if (buf.length === 0 || buf.length > MAX_UPLOAD_FILE_BYTES) {
          return sendJson(res, 400, { error: '文件大小须在 1B – 40MB 之间' })
        }
        const sha256 = createHash('sha256').update(buf).digest('hex')
        const fileId = `fil-${randomUUID().slice(0, 12)}`
        const storagePath = join(filesDir, sha256.slice(0, 2), `${sha256}${ext}`)
        mkdirSync(dirname(storagePath), { recursive: true })
        if (!existsSync(storagePath)) writeFileSync(storagePath, buf)
        const ownerUserId = scope?.userId || (isDeviceAuth ? (store.getDeviceOwnerUserIds(devId)[0] ?? '') : '')
        const mime = typeof body.mime === 'string' && body.mime.trim() ? body.mime.trim().slice(0, 80) : 'application/octet-stream'
        store.saveFileRecord({
          fileId,
          ownerUserId,
          deviceId: isDeviceAuth ? devId : (scope?.deviceIds[0] ?? ''),
          filename,
          mime,
          bytes: buf.length,
          sha256,
          storagePath,
          createdAt: Date.now(),
        })
        const exp = Date.now() + FILE_SIGN_TTL_MS
        const sig = signFileQuery(fileId, exp, resolveMasterKey())
        const signedPath = `/api/files/raw?fileId=${encodeURIComponent(fileId)}&exp=${exp}&sig=${encodeURIComponent(sig)}`
        return sendJson(res, 201, { fileId, filename, mime, bytes: buf.length, signedPath, exp })
      }

      if (pathname === '/api/files/sign' && method === 'GET') {
        const scope = resolveClientScope(store, req)
        const devId = url.searchParams.get('deviceId')?.trim() || ''
        const isDeviceAuth = devId && store.verifyDeviceToken(devId, deviceToken(req))
        if (!scope && !isDeviceAuth) return sendJson(res, 401, { error: '未授权' })
        const fileId = url.searchParams.get('fileId')?.trim() || ''
        const rec = store.getFileRecord(fileId)
        if (!rec) return sendJson(res, 404, { error: '文件不存在' })
        const allowed =
          (scope?.userId && rec.ownerUserId === scope.userId) ||
          (scope && rec.deviceId && scope.deviceIds.includes(rec.deviceId)) ||
          (isDeviceAuth && rec.deviceId === devId)
        if (!allowed) return sendJson(res, 403, { error: '无权访问该文件' })
        const exp = Date.now() + FILE_SIGN_TTL_MS
        const sig = signFileQuery(fileId, exp, resolveMasterKey())
        return sendJson(res, 200, {
          signedPath: `/api/files/raw?fileId=${encodeURIComponent(fileId)}&exp=${exp}&sig=${encodeURIComponent(sig)}`,
          exp,
        })
      }

      if (pathname === '/api/files/raw' && method === 'GET') {
        const fileId = url.searchParams.get('fileId')?.trim() || ''
        const exp = Number(url.searchParams.get('exp') ?? '0')
        const sig = url.searchParams.get('sig')?.trim() || ''
        if (!verifyFileQuery(fileId, exp, sig, resolveMasterKey())) {
          return sendJson(res, 403, { error: '文件签名无效或已过期' })
        }
        const rec = store.getFileRecord(fileId)
        if (!rec || !existsSync(rec.storagePath)) return sendJson(res, 404, { error: '文件不存在' })
        const range = req.headers.range
        if (typeof range === 'string' && /^bytes=\d*-\d*$/.test(range)) {
          const [startStr, endStr] = range.slice(6).split('-')
          const start = startStr ? Number(startStr) : 0
          const end = endStr ? Math.min(Number(endStr), rec.bytes - 1) : rec.bytes - 1
          if (start >= rec.bytes || end < start) {
            res.writeHead(416, { 'Content-Range': `bytes */${rec.bytes}` })
            res.end()
            return
          }
          res.writeHead(206, {
            'Content-Type': rec.mime,
            'Content-Length': end - start + 1,
            'Content-Range': `bytes ${start}-${end}/${rec.bytes}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'private, max-age=300',
            'Access-Control-Allow-Origin': '*',
          })
          createReadStream(rec.storagePath, { start, end }).pipe(res)
          return
        }
        res.writeHead(200, {
          'Content-Type': rec.mime,
          'Content-Length': rec.bytes,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=300',
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(rec.filename)}`,
          'Access-Control-Allow-Origin': '*',
        })
        createReadStream(rec.storagePath).pipe(res)
        return
      }

      // 6. Phase 10 多用户账号体系与 BYOK 密钥管理（与网页版 / 桌面端网关共用 relay.sqlite）
      if (pathname === '/api/auth/register' && method === 'POST') {
        const allowRegister = process.env.RELAY_ALLOW_REGISTER !== 'false'
        if (!allowRegister && store.userCount() > 0) {
          return sendJson(res, 403, { error: '已关闭自助注册，请联系管理员创建账号' })
        }
        const body = await readJson(req)
        const username = typeof body.username === 'string' ? body.username : ''
        const password = typeof body.password === 'string' ? body.password : ''
        const displayName = typeof body.displayName === 'string' ? body.displayName : undefined
        try {
          const result = store.registerUser(username, password, displayName)
          store.logAudit({ actorType: 'user', actorId: result.user.userId, action: 'auth.register', target: result.user.username })
          return sendJson(res, 201, result)
        } catch (err) {
          return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
        }
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJson(req)
        const username = typeof body.username === 'string' ? body.username : ''
        const password = typeof body.password === 'string' ? body.password : ''
        const result = store.loginUser(username, password)
        if (!result) return sendJson(res, 401, { error: '用户名或密码不正确，或账号已被禁用' })
        store.logAudit({ actorType: 'user', actorId: result.user.userId, action: 'auth.login', target: result.user.username })
        return sendJson(res, 200, result)
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        store.revokeUserSession(userBearerToken(req))
        return sendJson(res, 200, { ok: true })
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        return sendJson(res, 200, { user })
      }

      if (pathname === '/api/auth/password' && method === 'POST') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const body = await readJson(req)
        const oldPassword = typeof body.oldPassword === 'string' ? body.oldPassword : ''
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
        if (!oldPassword || newPassword.length < 6) {
          return sendJson(res, 400, { error: '请填写原密码与至少 6 位的新密码' })
        }
        const ok = store.changeUserPassword(user.userId, oldPassword, newPassword)
        if (!ok) return sendJson(res, 400, { error: '原密码不正确' })
        store.logAudit({ actorType: 'user', actorId: user.userId, action: 'auth.password_change', target: user.username })
        return sendJson(res, 200, { ok: true })
      }

      if (pathname === '/api/user/briefing' && method === 'GET') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        return sendJson(res, 200, { briefing: store.getUserBriefing(user.userId) })
      }

      if (pathname === '/api/user/keys' && method === 'GET') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        return sendJson(res, 200, { items: store.listUserSecrets(user.userId) })
      }

      if (pathname === '/api/user/keys' && method === 'POST') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const body = await readJson(req)
        const provider = typeof body.provider === 'string' ? body.provider : ''
        const apiKey = typeof body.apiKey === 'string' ? body.apiKey : ''
        if (!provider.trim() || !apiKey.trim()) return sendJson(res, 400, { error: '缺少 provider 或 apiKey' })
        const saved = store.setUserSecret(user.userId, provider, apiKey, resolveMasterKey())
        store.logAudit({ actorType: 'user', actorId: user.userId, action: 'byok.upsert', target: saved.provider, detail: saved.masked })
        return sendJson(res, 200, { item: saved })
      }

      if (pathname === '/api/user/keys' && method === 'DELETE') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const provider = url.searchParams.get('provider') || ''
        if (!provider.trim()) return sendJson(res, 400, { error: '缺少 provider 参数' })
        const ok = store.deleteUserSecret(user.userId, provider)
        if (ok) store.logAudit({ actorType: 'user', actorId: user.userId, action: 'byok.delete', target: provider })
        return sendJson(res, ok ? 200 : 404, { ok })
      }

      // 7. 用户设备归属、审计日志与任务 SSE 实时推送
      if (pathname === '/api/user/devices' && method === 'GET') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        return sendJson(res, 200, { items: store.listUserDevices(user.userId) })
      }

      if (pathname === '/api/user/devices/bind' && method === 'POST') {
        const user = store.resolveUserByToken(userBearerToken(req))
        const boundDeviceId = authorizedClientDevice(store, req)
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        if (!boundDeviceId) return sendJson(res, 401, { error: '请同时提供已配对设备的 X-Client-Token' })
        store.bindDeviceToUser(user.userId, boundDeviceId)
        store.logAudit({ actorType: 'user', actorId: user.userId, action: 'device.bind', target: boundDeviceId })
        return sendJson(res, 200, { ok: true, deviceId: boundDeviceId })
      }

      if (pathname === '/api/audit' && method === 'GET') {
        const user = store.resolveUserByToken(userBearerToken(req))
        if (!user) return sendJson(res, 401, { error: '未登录或会话已过期' })
        const limit = Number(url.searchParams.get('limit') ?? '50')
        return sendJson(res, 200, { items: store.listAuditLogs(user.userId, Number.isFinite(limit) ? limit : 50) })
      }

      if (pathname === '/api/tasks/stream' && method === 'GET') {
        const scope = resolveClientScope(store, req)
        if (!scope) return sendJson(res, 401, { error: '请先登录账号或绑定设备' })
        const taskId = url.searchParams.get('taskId')?.trim() || ''
        const task = store.getTask(taskId)
        if (!task) return sendJson(res, 404, { error: '任务不存在' })
        if (!canAccessTask(store, scope, task)) return sendJson(res, 403, { error: '无权订阅其他用户的任务' })

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        })
        let cursor = Number(url.searchParams.get('afterSeq') ?? '0') || 0
        let timer: ReturnType<typeof setInterval> | undefined
        let closed = false
        const push = () => {
          if (closed) return
          const fresh = store.getTask(taskId)
          const events = store.listEvents(taskId, cursor)
          for (const ev of events) {
            cursor = Math.max(cursor, ev.seq)
            res.write(`event: task_event\ndata: ${JSON.stringify(ev)}\n\n`)
          }
          if (fresh && ['succeeded', 'failed', 'canceled'].includes(fresh.status)) {
            closed = true
            res.write(`event: done\ndata: ${JSON.stringify({ status: fresh.status })}\n\n`)
            if (timer) clearInterval(timer)
            res.end()
          }
        }
        push()
        if (!closed) {
          timer = setInterval(push, 1000)
          req.on('close', () => {
            closed = true
            if (timer) clearInterval(timer)
          })
        }
        return
      }

      return sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` })
    } catch (error) {
      return sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

/** 启动独立 Relay HTTP 服务。 */
export function startRelayServer(options: { dbPath: string; host?: string; port?: number; fileRetentionMs?: number }): Promise<{
  server: Server
  store: RelayStore
  port: number
}> {
  const store = new RelayStore(options.dbPath)
  const filesDir = options.dbPath === ':memory:' ? join(process.cwd(), 'custom', '.dsh-dev', 'relay-files-mem') : join(dirname(options.dbPath), 'files')
  const retentionMs = options.fileRetentionMs ?? Number(process.env.RELAY_FILE_RETENTION_MS || String(7 * 86_400_000))
  const runPrune = () => {
    try {
      store.pruneExpiredFiles(retentionMs)
    } catch {
      // 清理失败不影响主服务运行
    }
  }
  runPrune()
  const pruneTimer = setInterval(runPrune, 6 * 3_600_000)
  pruneTimer.unref?.()
  const server = createServer(createRelayHandler(store, { filesDir }))
  server.on('close', () => clearInterval(pruneTimer))
  const host = options.host ?? '0.0.0.0'
  const port = options.port ?? 3090
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address()
      const actualPort = typeof addr === 'object' && addr ? addr.port : port
      resolve({ server, store, port: actualPort })
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dbPath = process.env.RELAY_DB_PATH || './data/relay.sqlite'
  const port = Number(process.env.RELAY_PORT || '3090')
  void startRelayServer({ dbPath, port }).then(({ port: actual }) => {
    console.log(`[relay] WuLi 跨端中继网关已启动 | http://0.0.0.0:${actual} | ${dbPath}`)
  })
}
