import { EventEmitter } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { pathToFileURL } from 'node:url'
import { isRelayTaskKind, type RelayArtifact, type RelayDevice, type RelayTaskStatus } from './protocol.ts'
import { RelayStore } from './store.ts'

/** 请求体上限（1 MB，信令与事件均为 JSON）。 */
const MAX_BODY_BYTES = 1024 * 1024

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Token, X-Client-Token',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  })
  res.end(JSON.stringify(payload))
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) throw new Error('请求体过大')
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
  return process.env.RELAY_MASTER_KEY?.trim() || 'wuli-dev-only-change-in-production'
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

/** 创建 Relay HTTP 请求处理器，便于独立部署与集成测试复用。 */
export function createRelayHandler(store: RelayStore) {
  const generalLimiter = createRateLimiter(180)
  const authLimiter = createRateLimiter(20)
  const taskEvents = new EventEmitter()
  taskEvents.setMaxListeners(100)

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
          features: ['pairing', 'memory-sync', 'auth', 'byok', 'sse', 'audit', 'rate-limit'],
        })
      }

      // 1. 设备注册与心跳（本地 DSH Bridge 调用）
      if (pathname === '/api/devices/register' && method === 'POST') {
        const body = await readJson(req)
        const result = store.registerDevice({
          deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
          name: typeof body.name === 'string' ? body.name : '我的电脑',
          platform: (typeof body.platform === 'string' ? body.platform : 'windows') as RelayDevice['platform'],
          capabilities: Array.isArray(body.capabilities)
            ? body.capabilities.filter((item): item is string => typeof item === 'string')
            : [],
        })
        return sendJson(res, 200, result)
      }

      if (pathname === '/api/devices/heartbeat' && method === 'POST') {
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const device = store.heartbeat(deviceId, deviceToken(req))
        if (!device) return sendJson(res, 401, { error: '设备认证失败' })
        return sendJson(res, 200, { device })
      }

      if (pathname === '/api/devices' && method === 'GET') {
        const boundDeviceId = authorizedClientDevice(store, req)
        if (!boundDeviceId) return sendJson(res, 401, { error: '未绑定设备或客户端凭证无效，请先配对' })
        const device = store.getDevice(boundDeviceId)
        return sendJson(res, 200, { items: device ? [device] : [] })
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

      // 3. 任务下发、领取、事件汇报与查询（客户端接口强制校验 X-Client-Token 且仅限绑定设备）
      if (pathname === '/api/tasks' && method === 'POST') {
        const boundDeviceId = authorizedClientDevice(store, req)
        if (!boundDeviceId) return sendJson(res, 401, { error: '未绑定设备或客户端凭证无效，请先配对' })
        const body = await readJson(req)
        const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim() : boundDeviceId
        if (deviceId !== boundDeviceId) return sendJson(res, 403, { error: '无权向其他用户的设备下发任务' })
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
        const kind = isRelayTaskKind(body.kind) ? body.kind : 'agent'
        if (!store.getDevice(deviceId)) {
          return sendJson(res, 404, { error: '目标设备不存在，请先绑定电脑' })
        }
        if (!prompt) return sendJson(res, 400, { error: '请输入任务指令' })
        const payload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? (body.payload as Record<string, unknown>)
          : {}
        const task = store.createTask({
          deviceId,
          kind,
          title: typeof body.title === 'string' ? body.title : undefined,
          prompt,
          payload,
        })
        taskEvents.emit(`task:${deviceId}`)
        return sendJson(res, 200, { task })
      }

      if (pathname === '/api/tasks' && method === 'GET') {
        const boundDeviceId = authorizedClientDevice(store, req)
        if (!boundDeviceId) return sendJson(res, 401, { error: '未绑定设备或客户端凭证无效，请先配对' })
        const requestedDeviceId = url.searchParams.get('deviceId')?.trim()
        if (requestedDeviceId && requestedDeviceId !== boundDeviceId) {
          return sendJson(res, 403, { error: '无权查看其他设备的任务' })
        }
        const limit = Number(url.searchParams.get('limit') ?? '30')
        return sendJson(res, 200, { items: store.listTasks(boundDeviceId, Number.isFinite(limit) ? limit : 30) })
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
        const boundDeviceId = authorizedClientDevice(store, req)
        if (!boundDeviceId) return sendJson(res, 401, { error: '未绑定设备或客户端凭证无效，请先配对' })
        const taskId = url.searchParams.get('taskId')?.trim() || ''
        const afterSeq = Number(url.searchParams.get('afterSeq') ?? '0')
        const task = store.getTask(taskId)
        if (!task) return sendJson(res, 404, { error: '任务不存在' })
        if (task.deviceId !== boundDeviceId) return sendJson(res, 403, { error: '无权查看其他设备的任务详情' })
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
        return sendJson(res, 200, { task })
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
        const boundDeviceId = authorizedClientDevice(store, req)
        if (!boundDeviceId) return sendJson(res, 401, { error: '未绑定设备或客户端凭证无效，请先配对' })
        const body = await readJson(req)
        const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : ''
        if (!approvalId) return sendJson(res, 400, { error: '缺少 approvalId' })
        const ownerTaskId = store.getApprovalTaskId(approvalId)
        if (!ownerTaskId) return sendJson(res, 404, { error: '审批请求不存在或已处理' })
        const ownerTask = store.getTask(ownerTaskId)
        if (!ownerTask || ownerTask.deviceId !== boundDeviceId) {
          return sendJson(res, 403, { error: '无权处理其他设备的审批请求' })
        }
        const approval = store.resolveApproval(approvalId, body.approved === true)
        if (!approval) return sendJson(res, 404, { error: '审批请求不存在或已处理' })
        return sendJson(res, 200, { approval })
      }

      // 5. Phase 8 跨端长期记忆同步（支持客户端 X-Client-Token 与设备端 X-Device-Token）
      if (pathname === '/api/memory/list' && method === 'GET') {
        const boundDeviceId = authorizedClientDevice(store, req)
        const devId = url.searchParams.get('deviceId')?.trim() || ''
        const isDeviceAuth = devId && store.verifyDeviceToken(devId, deviceToken(req))
        const targetDeviceId = boundDeviceId || (isDeviceAuth ? devId : '')
        if (!targetDeviceId) return sendJson(res, 401, { error: '未授权：请提供有效 X-Client-Token 或设备凭证' })
        const includeDeleted = url.searchParams.get('includeDeleted') === '1'
        return sendJson(res, 200, { items: store.listMemories(targetDeviceId, includeDeleted) })
      }

      if (pathname === '/api/memory/upsert' && method === 'POST') {
        const boundDeviceId = authorizedClientDevice(store, req)
        const body = await readJson(req)
        const devId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
        const isDeviceAuth = devId && store.verifyDeviceToken(devId, deviceToken(req))
        const targetDeviceId = boundDeviceId || (isDeviceAuth ? devId : '')
        if (!targetDeviceId) return sendJson(res, 401, { error: '未授权：请提供有效 X-Client-Token 或设备凭证' })
        if (boundDeviceId && devId && devId !== boundDeviceId) {
          return sendJson(res, 403, { error: '无权操作其他设备的记忆' })
        }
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
        const boundDeviceId = authorizedClientDevice(store, req)
        if (!boundDeviceId) return sendJson(res, 401, { error: '未绑定设备或客户端凭证无效' })
        const body = await readJson(req)
        const topicKey = typeof body.topicKey === 'string' ? body.topicKey.trim() : ''
        if (!topicKey) return sendJson(res, 400, { error: '缺少 topicKey' })
        const ok = store.deleteMemory(boundDeviceId, topicKey)
        return sendJson(res, ok ? 200 : 404, { ok })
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
        const boundDeviceId = authorizedClientDevice(store, req)
        if (!boundDeviceId) return sendJson(res, 401, { error: '未绑定设备或客户端凭证无效' })
        const taskId = url.searchParams.get('taskId')?.trim() || ''
        const task = store.getTask(taskId)
        if (!task) return sendJson(res, 404, { error: '任务不存在' })
        if (task.deviceId !== boundDeviceId) return sendJson(res, 403, { error: '无权订阅其他设备的任务' })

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
export function startRelayServer(options: { dbPath: string; host?: string; port?: number }): Promise<{
  server: Server
  store: RelayStore
  port: number
}> {
  const store = new RelayStore(options.dbPath)
  const server = createServer(createRelayHandler(store))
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
