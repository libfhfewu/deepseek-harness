import { readFileSync, statSync } from 'node:fs'
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Duplex } from 'node:stream'
import { AuthGatewayStore, normalizeUpstreamUrl, type GatewayUser } from './store.ts'
import { renderAdminHtml, renderLoginHtml } from './ui.ts'

/** 认证与多用户隔离网关配置。 */
export interface AuthGatewayConfig {
  /** SQLite 持久化路径。 */
  readonly dbPath: string
  /** 默认上游工作区地址（用户未单独绑定 upstreamUrl 时使用）。 */
  readonly defaultUpstreamUrl: string
  /** 除首位管理员外，是否允许公开注册新账号（默认 false）。 */
  readonly allowRegister?: boolean
  /** 是否强制给会话 Cookie 添加 Secure 标记（反代 HTTPS 时自动启用）。 */
  readonly forceSecureCookie?: boolean
  /** 固定上游 launch-token（可选；适合单实例直连或调试）。 */
  readonly upstreamToken?: string
  /** 自动读取上游 launch-token 的文件路径（如 `entrypoint.sh` 写入的共享文件）。 */
  readonly upstreamTokenFile?: string
  /** 发往默认上游时使用的 `Host` 头（需匹配上游 `bindHost` 或 `trustedHosts`）。 */
  readonly upstreamHost?: string
  /** 自动读取默认上游 `Host` 头的文件路径（如 `entrypoint.sh` 写入的 `dsh-upstream-host`）。 */
  readonly upstreamHostFile?: string
}

const COOKIE_NAME = 'wuli_session'
const MAX_BODY_BYTES = 256 * 1024

function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    const key = part.slice(0, idx).trim()
    if (key === name) return decodeURIComponent(part.slice(idx + 1).trim())
  }
  return undefined
}

function sendJson(res: ServerResponse, status: number, payload: unknown, extraHeaders?: Record<string, string>): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(JSON.stringify(payload))
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(html)
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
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

function isHttpsRequest(req: IncomingMessage, forceSecure?: boolean): boolean {
  if (forceSecure) return true
  const proto = req.headers['x-forwarded-proto']
  return typeof proto === 'string' && proto.split(',')[0]?.trim().toLowerCase() === 'https'
}

function makeSessionCookie(token: string, maxAgeSec: number, secure: boolean): string {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`
}

/** 从 Set-Cookie 数组提取有效 `name=value`（跳过已过期/清除指令）。 */
function mergeSetCookieMap(targetMap: Map<string, string>, setCookieHeader: string | string[] | undefined): void {
  if (!setCookieHeader) return
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader]
  for (const raw of list) {
    const firstSemi = raw.indexOf(';')
    const pair = (firstSemi >= 0 ? raw.slice(0, firstSemi) : raw).trim()
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const name = pair.slice(0, eq).trim()
    const value = pair.slice(eq + 1).trim()
    if (/;\s*max-age\s*=\s*0\b/i.test(raw) || !value) {
      targetMap.delete(name)
    } else {
      targetMap.set(name, value)
    }
  }
}

/** 构造发往上游的 Cookie 头：剔除网关自身的 wuli_session，并注入上游缓存 Cookie。 */
function buildUpstreamCookieHeader(clientCookieHeader: string | undefined, upstreamCookies: Map<string, string> | undefined): string | undefined {
  const merged = new Map<string, string>()
  if (clientCookieHeader && (!upstreamCookies || upstreamCookies.size === 0)) {
    for (const part of clientCookieHeader.split(';')) {
      const idx = part.indexOf('=')
      if (idx <= 0) continue
      const k = part.slice(0, idx).trim()
      const v = part.slice(idx + 1).trim()
      if (k === COOKIE_NAME || !v) continue
      merged.set(k, v)
    }
  }
  if (upstreamCookies) {
    for (const [k, v] of upstreamCookies.entries()) {
      merged.set(k, v)
    }
  }
  if (merged.size === 0) return undefined
  return [...merged.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

/**
 * 服务端代持上游 `dsh` launch-token Cookie：消除用户登录后撞上第二层 `401 Connect to this Host` 页面，
 * 且不把上游 Cookie 暴露给浏览器（用户在网关退出登录后立刻切断访问）。
 */
function createUpstreamSessionManager(options: {
  token?: string
  tokenFile?: string
  host?: string
  hostFile?: string
  defaultOrigin: string
}) {
  const staticToken = (options.token ?? '').trim()
  const tokenFile = (options.tokenFile ?? '').trim()
  const staticHost = (options.host ?? '').trim()
  const hostFile = (options.hostFile ?? '').trim()
  const defaultOrigin = options.defaultOrigin
  const caches = new Map<string, { token: string; host: string; cookies: Map<string, string> }>()
  const inflight = new Map<string, Promise<Map<string, string> | undefined>>()
  let lastMtime = -1
  let lastFileToken = ''
  let lastHostMtime = -1
  let lastFileHost = ''

  const readToken = (): string => {
    if (tokenFile) {
      try {
        const stat = statSync(tokenFile)
        if (stat.mtimeMs !== lastMtime) {
          lastMtime = stat.mtimeMs
          lastFileToken = readFileSync(tokenFile, 'utf8').trim()
        }
        if (lastFileToken) return lastFileToken
      } catch (_err) {
        // 文件尚未由上游容器写入或暂不可读时回退到静态环境变量。
      }
    }
    return staticToken
  }

  /** 解析发往上游时使用的 Host 头（仅对默认上游应用 hostFile，避免多用户串用）。 */
  const resolveHost = (target: URL): string => {
    if (target.origin !== defaultOrigin) return target.host
    if (hostFile) {
      try {
        const stat = statSync(hostFile)
        if (stat.mtimeMs !== lastHostMtime) {
          lastHostMtime = stat.mtimeMs
          lastFileHost = readFileSync(hostFile, 'utf8').trim()
        }
        if (lastFileHost) return lastFileHost
      } catch (_err) {
        // 文件暂不可读时回退到静态配置或目标 URL 的 host。
      }
    }
    return staticHost || target.host
  }

  const exchange = (target: URL, token: string, hostHeader: string): Promise<Map<string, string> | undefined> =>
    new Promise((resolve) => {
      const sender = target.protocol === 'https:' ? httpsRequest : httpRequest
      const req = sender(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          path: `/?token=${encodeURIComponent(token)}`,
          method: 'GET',
          headers: { host: hostHeader },
          timeout: 5000,
        },
        (res) => {
          const cookies = new Map<string, string>()
          mergeSetCookieMap(cookies, res.headers['set-cookie'])
          res.resume()
          if ((res.statusCode === 303 || res.statusCode === 200 || res.statusCode === 302) && cookies.size > 0) {
            caches.set(target.origin, { token, host: hostHeader, cookies })
            resolve(cookies)
            return
          }
          resolve(undefined)
        },
      )
      req.on('error', () => resolve(undefined))
      req.on('timeout', () => {
        req.destroy()
        resolve(undefined)
      })
      req.end()
    })

  return {
    hasConfiguredToken: (): boolean => Boolean(readToken()),
    resolveHost,
    getCookies: async (target: URL, forceRefresh = false): Promise<Map<string, string> | undefined> => {
      const token = readToken()
      if (!token) return undefined
      const hostHeader = resolveHost(target)
      const cached = caches.get(target.origin)
      if (!forceRefresh && cached && cached.token === token && cached.host === hostHeader && cached.cookies.size > 0) {
        return cached.cookies
      }
      const key = `${target.origin}|${token}|${hostHeader}`
      const existing = inflight.get(key)
      if (existing) return existing
      const pending = exchange(target, token, hostHeader).finally(() => inflight.delete(key))
      inflight.set(key, pending)
      return pending
    },
    absorbSetCookie: (target: URL, setCookieHeader: string | string[] | undefined): void => {
      const cached = caches.get(target.origin)
      if (!cached || !setCookieHeader) return
      mergeSetCookieMap(cached.cookies, setCookieHeader)
    },
    invalidate: (target: URL): void => {
      caches.delete(target.origin)
    },
  }
}

/** 构造发往上游的清洗后请求头：剥离伪造身份头与网关 Cookie，注入验签值与上游信任的 Host / Cookie。 */
function buildUpstreamHeaders(
  req: IncomingMessage,
  target: URL,
  user: GatewayUser,
  upstreamCookies?: Map<string, string>,
  hostHeader?: string,
): Record<string, string | string[] | undefined> {
  const effectiveHost = hostHeader || target.host
  const headers: Record<string, string | string[] | undefined> = {}
  for (const [k, v] of Object.entries(req.headers)) {
    const lower = k.toLowerCase()
    if (lower === 'x-wuli-user-id' || lower === 'x-wuli-username' || lower === 'x-wuli-user-role') continue
    if (lower === 'host' || lower === 'cookie' || lower === 'origin') continue
    headers[k] = v
  }
  headers.host = effectiveHost
  if (req.headers.origin) headers.origin = `${target.protocol}//${effectiveHost}`
  const cookieHeader = buildUpstreamCookieHeader(req.headers.cookie, upstreamCookies)
  if (cookieHeader) headers.cookie = cookieHeader
  headers['x-wuli-user-id'] = user.userId
  headers['x-wuli-username'] = user.username
  headers['x-wuli-user-role'] = user.role
  headers['x-forwarded-host'] = req.headers.host ?? ''
  return headers
}

/** 简易登录限流器（每 IP 每分钟 20 次）。 */
function createLoginLimiter(limit = 20) {
  const hits = new Map<string, number[]>()
  return (key: string): boolean => {
    const now = Date.now()
    const recent = (hits.get(key) ?? []).filter((ts) => ts > now - 60_000)
    if (recent.length >= limit) {
      hits.set(key, recent)
      return false
    }
    recent.push(now)
    hits.set(key, recent)
    return true
  }
}

function isApiPath(pathname: string): boolean {
  return (
    pathname.includes('-api/') ||
    pathname.startsWith('/api/') ||
    pathname === '/wuli-skill-chat'
  )
}

/** 创建独立账号密码认证与多用户隔离反代网关服务。 */
export function createAuthGatewayServer(config: AuthGatewayConfig): {
  server: Server
  store: AuthGatewayStore
} {
  const defaultUpstream = normalizeUpstreamUrl(config.defaultUpstreamUrl)
  if (!defaultUpstream) throw new Error('defaultUpstreamUrl 不能为空')
  const store = new AuthGatewayStore(config.dbPath)
  const allowRegister = config.allowRegister === true
  const loginLimiter = createLoginLimiter(20)
  const upstreamSessions = createUpstreamSessionManager({
    token: config.upstreamToken,
    tokenFile: config.upstreamTokenFile,
    host: config.upstreamHost,
    hostFile: config.upstreamHostFile,
    defaultOrigin: new URL(defaultUpstream).origin,
  })

  const resolveUpstreamFor = (user: GatewayUser): URL => new URL(user.upstreamUrl || defaultUpstream)

  const proxyHttp = async (req: IncomingMessage, res: ServerResponse, user: GatewayUser, retried = false): Promise<void> => {
    const target = resolveUpstreamFor(user)
    const hostHeader = upstreamSessions.resolveHost(target)
    const upstreamCookies = await upstreamSessions.getCookies(target, retried)
    const sender = target.protocol === 'https:' ? httpsRequest : httpRequest
    const method = (req.method ?? 'GET').toUpperCase()
    const canRetry401 = !retried && (method === 'GET' || method === 'HEAD') && upstreamSessions.hasConfiguredToken()
    const proxyReq = sender(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: req.url ?? '/',
        method: req.method,
        headers: buildUpstreamHeaders(req, target, user, upstreamCookies, hostHeader),
      },
      (proxyRes) => {
        if (proxyRes.statusCode === 401 && canRetry401) {
          proxyRes.resume()
          upstreamSessions.invalidate(target)
          void proxyHttp(req, res, user, true)
          return
        }
        const outHeaders: Record<string, string | string[] | undefined> = { ...proxyRes.headers }
        if (upstreamCookies && upstreamCookies.size > 0) {
          upstreamSessions.absorbSetCookie(target, proxyRes.headers['set-cookie'])
          // 不将上游 Token Cookie 透传给浏览器，确保网关退出登录后彻底切断访问。
          delete outHeaders['set-cookie']
        }
        res.writeHead(proxyRes.statusCode ?? 502, outHeaders)
        proxyRes.pipe(res)
      },
    )
    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        sendJson(res, 502, { error: `工作区上游不可用：${err.message}` })
      } else {
        res.end()
      }
    })
    if (retried) {
      proxyReq.end()
    } else {
      req.pipe(proxyReq)
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = url.pathname
    const method = (req.method ?? 'GET').toUpperCase()
    const token = parseCookie(req.headers.cookie, COOKIE_NAME)
    const currentUser = store.resolveSession(token)

    try {
      if (pathname === '/auth/health' && method === 'GET') {
        return sendJson(res, 200, { ok: true, users: store.userCount() })
      }

      if (pathname === '/auth/login' && method === 'GET') {
        if (currentUser) {
          res.writeHead(302, { Location: '/' })
          res.end()
          return
        }
        return sendHtml(
          res,
          200,
          renderLoginHtml({ needsBootstrap: store.userCount() === 0, allowRegister }),
        )
      }

      if (pathname === '/auth/register' && method === 'POST') {
        const ip = String(req.socket.remoteAddress ?? 'local')
        if (!loginLimiter(`${ip}:reg`)) return sendJson(res, 429, { error: '操作过于频繁，请稍后再试' })
        const isBootstrap = store.userCount() === 0
        if (!isBootstrap && !allowRegister) {
          return sendJson(res, 403, { error: '已关闭自助注册，请联系管理员创建账号' })
        }
        const body = await readJsonBody(req)
        const user = store.createUser({
          username: String(body.username ?? ''),
          password: String(body.password ?? ''),
          displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
        })
        store.audit(user.userId, isBootstrap ? 'auth.bootstrap_admin' : 'auth.register', user.username)
        const session = store.login(user.username, String(body.password ?? ''))
        if (!session) return sendJson(res, 500, { error: '注册成功但登录会话创建失败' })
        const cookie = makeSessionCookie(session.token, 7 * 24 * 3600, isHttpsRequest(req, config.forceSecureCookie))
        return sendJson(res, 201, { user: session.user }, { 'Set-Cookie': cookie })
      }

      if (pathname === '/auth/login' && method === 'POST') {
        const ip = String(req.socket.remoteAddress ?? 'local')
        if (!loginLimiter(`${ip}:login`)) return sendJson(res, 429, { error: '尝试过于频繁，请稍后再试' })
        const body = await readJsonBody(req)
        const session = store.login(String(body.username ?? ''), String(body.password ?? ''))
        if (!session) return sendJson(res, 401, { error: '用户名或密码不正确，或账号已被禁用' })
        store.audit(session.user.userId, 'auth.login', session.user.username)
        const cookie = makeSessionCookie(session.token, 7 * 24 * 3600, isHttpsRequest(req, config.forceSecureCookie))
        return sendJson(res, 200, { user: session.user }, { 'Set-Cookie': cookie })
      }

      if (pathname === '/auth/logout' && method === 'POST') {
        if (currentUser) store.audit(currentUser.userId, 'auth.logout', currentUser.username)
        store.revokeSession(token)
        const clearCookie = makeSessionCookie('', 0, isHttpsRequest(req, config.forceSecureCookie))
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie })
      }

      if (pathname === '/auth/me' && method === 'GET') {
        if (!currentUser) return sendJson(res, 401, { error: '未登录或会话已过期' })
        return sendJson(res, 200, { user: currentUser })
      }

      if (pathname === '/auth/admin' && method === 'GET') {
        if (!currentUser) {
          res.writeHead(302, { Location: `/auth/login?next=${encodeURIComponent('/auth/admin')}` })
          res.end()
          return
        }
        if (currentUser.role !== 'admin') return sendHtml(res, 403, '<h1>403 仅管理员可访问</h1>')
        return sendHtml(res, 200, renderAdminHtml())
      }

      if (pathname === '/auth/admin/users' && method === 'GET') {
        if (!currentUser || currentUser.role !== 'admin') return sendJson(res, 403, { error: '仅管理员可访问' })
        return sendJson(res, 200, { items: store.listUsers() })
      }

      if (pathname === '/auth/admin/users' && method === 'POST') {
        if (!currentUser || currentUser.role !== 'admin') return sendJson(res, 403, { error: '仅管理员可访问' })
        const body = await readJsonBody(req)
        const user = store.createUser({
          username: String(body.username ?? ''),
          password: String(body.password ?? ''),
          displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
          role: body.role === 'admin' ? 'admin' : 'user',
          upstreamUrl: typeof body.upstreamUrl === 'string' ? body.upstreamUrl : undefined,
        })
        store.audit(currentUser.userId, 'admin.user_create', user.username, user.upstreamUrl)
        return sendJson(res, 201, { user })
      }

      if (pathname.startsWith('/auth/admin/users/') && method === 'POST') {
        if (!currentUser || currentUser.role !== 'admin') return sendJson(res, 403, { error: '仅管理员可访问' })
        const userId = decodeURIComponent(pathname.slice('/auth/admin/users/'.length))
        const body = await readJsonBody(req)
        const updated = store.updateUser(userId, {
          displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
          disabled: typeof body.disabled === 'boolean' ? body.disabled : undefined,
          upstreamUrl: typeof body.upstreamUrl === 'string' ? body.upstreamUrl : undefined,
          password: typeof body.password === 'string' ? body.password : undefined,
          role: body.role === 'admin' || body.role === 'user' ? body.role : undefined,
        })
        if (!updated) return sendJson(res, 404, { error: '用户不存在' })
        store.audit(currentUser.userId, 'admin.user_update', updated.username)
        return sendJson(res, 200, { user: updated })
      }

      // 其余所有路径均强制校验登录态并按用户路由反代到对应上游工作区
      if (!currentUser) {
        if (isApiPath(pathname)) return sendJson(res, 401, { error: '未登录或会话已过期，请先登录' })
        res.writeHead(302, { Location: `/auth/login?next=${encodeURIComponent(req.url ?? '/')}` })
        res.end()
        return
      }

      await proxyHttp(req, res, currentUser)
    } catch (error) {
      if (!res.headersSent) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
      } else {
        res.end()
      }
    }
  })

  // WebSocket 升级转发（同样强制鉴权、代持上游 Cookie 并按用户路由）
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const token = parseCookie(req.headers.cookie, COOKIE_NAME)
    const user = store.resolveSession(token)
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    const target = resolveUpstreamFor(user)
    void upstreamSessions.getCookies(target).then((upstreamCookies) => {
      const hostHeader = upstreamSessions.resolveHost(target)
      const sender = target.protocol === 'https:' ? httpsRequest : httpRequest
      const proxyReq = sender({
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: req.url ?? '/',
        method: 'GET',
        headers: buildUpstreamHeaders(req, target, user, upstreamCookies, hostHeader),
      })
      proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
        const status = proxyRes.statusCode ?? 101
        const lines = [`HTTP/1.1 ${status} ${proxyRes.statusMessage ?? 'Switching Protocols'}`]
        for (const [k, v] of Object.entries(proxyRes.headers)) {
          if (v === undefined) continue
          if (upstreamCookies && upstreamCookies.size > 0 && k.toLowerCase() === 'set-cookie') continue
          if (Array.isArray(v)) v.forEach((item) => lines.push(`${k}: ${item}`))
          else lines.push(`${k}: ${v}`)
        }
        socket.write(`${lines.join('\r\n')}\r\n\r\n`)
        if (proxyHead.length > 0) socket.write(proxyHead)
        if (head.length > 0) proxySocket.write(head)
        proxySocket.pipe(socket)
        socket.pipe(proxySocket)
        proxySocket.on('error', () => socket.destroy())
        socket.on('error', () => proxySocket.destroy())
      })
      proxyReq.on('response', (proxyRes) => {
        proxyRes.resume()
        if (proxyRes.statusCode === 401) upstreamSessions.invalidate(target)
        socket.write(`HTTP/1.1 ${proxyRes.statusCode ?? 502} ${proxyRes.statusMessage ?? 'Upstream Rejected'}\r\nConnection: close\r\n\r\n`)
        socket.destroy()
      })
      proxyReq.on('error', () => socket.destroy())
      proxyReq.end()
    })
  })

  return { server, store }
}
