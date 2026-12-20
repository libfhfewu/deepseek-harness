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

function authorizedClientDevice(store: RelayStore, req: IncomingMessage): string | undefined {
  return store.resolveClientDeviceId(clientToken(req))
}

/** 创建 Relay HTTP 请求处理器，便于独立部署与集成测试复用。 */
export function createRelayHandler(store: RelayStore) {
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

    try {
      if (pathname === '/health' && method === 'GET') {
        return sendJson(res, 200, { ok: true, service: 'wuli-relay' })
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
        if (!store.verifyDeviceToken(deviceId, deviceToken(req))) {
          return sendJson(res, 401, { error: '设备认证失败' })
        }
        const limit = Number(body.limit ?? 5)
        return sendJson(res, 200, { items: store.pullPendingTasks(deviceId, deviceToken(req), Number.isFinite(limit) ? limit : 5) })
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
