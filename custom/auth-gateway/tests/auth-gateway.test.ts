import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { hashPassword } from '../../relay/src/crypto.ts'
import { startRelayServer } from '../../relay/src/server.ts'
import { createAuthGatewayServer } from '../src/server.ts'
import { renderAdminHtml, renderLoginHtml } from '../src/ui.ts'

/** 提取 Set-Cookie 中的 wuli_session 键值。 */
function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? ''
  const match = /wuli_session=([^;]+)/.exec(raw)
  return match ? `wuli_session=${match[1]}` : ''
}

test('登录页与管理页绝不出现 DeepSeek 账号登录文案', () => {
  const loginBoot = renderLoginHtml({ needsBootstrap: true, allowRegister: false })
  const loginNormal = renderLoginHtml({ needsBootstrap: false, allowRegister: true })
  const admin = renderAdminHtml()
  for (const html of [loginBoot, loginNormal, admin]) {
    assert.doesNotMatch(html, /deepseek/i)
  }
  assert.match(loginBoot, /初始化管理员账号/)
  assert.match(loginNormal, /使用你的工作台账号密码登录/)
  assert.match(admin, /重置密码/)
})

test('账号密码认证、关闭自助注册、禁用吊销会话与多用户上游物理隔离端到端验证', async (t) => {
  const makeUpstream = (label: string) =>
    createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          upstream: label,
          userId: req.headers['x-wuli-user-id'],
          username: req.headers['x-wuli-username'],
          role: req.headers['x-wuli-user-role'],
        }),
      )
    })

  const upA = makeUpstream('workspace-alice')
  const upB = makeUpstream('workspace-bob')
  await new Promise<void>((resolve) => upA.listen(0, '127.0.0.1', () => resolve()))
  await new Promise<void>((resolve) => upB.listen(0, '127.0.0.1', () => resolve()))
  const urlA = `http://127.0.0.1:${(upA.address() as AddressInfo).port}`
  const urlB = `http://127.0.0.1:${(upB.address() as AddressInfo).port}`

  const { server, store } = createAuthGatewayServer({
    dbPath: ':memory:',
    defaultUpstreamUrl: urlA,
    allowRegister: false,
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const gwUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  t.after(() => {
    server.close()
    upA.close()
    upB.close()
    store.close()
  })

  // 1. 未登录访问页面重定向到 /auth/login，访问 API 返回 401
  const unauthPage = await fetch(`${gwUrl}/workbench`, { redirect: 'manual' })
  assert.equal(unauthPage.status, 302)
  assert.match(unauthPage.headers.get('location') ?? '', /^\/auth\/login/)

  const unauthApi = await fetch(`${gwUrl}/workbench-api/overview`)
  assert.equal(unauthApi.status, 401)

  // 2. 首位用户注册自动成为 admin 并下发 HttpOnly Cookie
  const bootRes = await fetch(`${gwUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'alice', password: 'password123', displayName: 'Alice' }),
  })
  assert.equal(bootRes.status, 201)
  const setCookie = bootRes.headers.get('set-cookie') ?? ''
  assert.match(setCookie, /HttpOnly/i)
  assert.match(setCookie, /SameSite=Lax/i)
  const aliceCookie = extractCookie(bootRes)
  const bootData = (await bootRes.json()) as { user: { userId: string; role: string } }
  assert.equal(bootData.user.role, 'admin')

  // 3. 关闭自助注册后第二人无法自行注册
  const blockedReg = await fetch(`${gwUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'eve', password: 'password123' }),
  })
  assert.equal(blockedReg.status, 403)

  // 4. 管理员创建 bob 并绑定独立上游 workspace-bob
  const createBob = await fetch(`${gwUrl}/auth/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
    body: JSON.stringify({
      username: 'bob',
      password: 'bobpassword',
      displayName: 'Bob',
      upstreamUrl: urlB,
    }),
  })
  assert.equal(createBob.status, 201)
  const bobData = (await createBob.json()) as { user: { userId: string; role: string } }
  assert.equal(bobData.user.role, 'user')

  // 5. 错误密码 401，正确密码登录 bob
  const badLogin = await fetch(`${gwUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'bob', password: 'wrong' }),
  })
  assert.equal(badLogin.status, 401)

  const bobLogin = await fetch(`${gwUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'bob', password: 'bobpassword' }),
  })
  assert.equal(bobLogin.status, 200)
  const bobCookie = extractCookie(bobLogin)

  // 6. 普通用户无权访问管理员接口
  const bobAdmin = await fetch(`${gwUrl}/auth/admin/users`, { headers: { Cookie: bobCookie } })
  assert.equal(bobAdmin.status, 403)

  // 7. 物理上游路由隔离 + 剥离客户端伪造身份头
  const aliceProxy = (await fetch(`${gwUrl}/hello`, {
    headers: { Cookie: aliceCookie, 'X-WuLi-User-Id': 'spoofed-id', 'X-WuLi-User-Role': 'admin' },
  }).then((r) => r.json())) as { upstream: string; userId: string; username: string; role: string }
  assert.equal(aliceProxy.upstream, 'workspace-alice')
  assert.equal(aliceProxy.userId, bootData.user.userId)
  assert.equal(aliceProxy.username, 'alice')

  const bobProxy = (await fetch(`${gwUrl}/hello`, {
    headers: { Cookie: bobCookie, 'X-WuLi-User-Id': bootData.user.userId, 'X-WuLi-User-Role': 'admin' },
  }).then((r) => r.json())) as { upstream: string; userId: string; username: string; role: string }
  assert.equal(bobProxy.upstream, 'workspace-bob')
  assert.equal(bobProxy.userId, bobData.user.userId)
  assert.equal(bobProxy.username, 'bob')
  assert.equal(bobProxy.role, 'user', '客户端伪造的 admin 头必须被网关剥离覆盖')

  // 8. 管理员禁用 bob 后，其已有会话立刻失效
  const disableBob = await fetch(`${gwUrl}/auth/admin/users/${encodeURIComponent(bobData.user.userId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
    body: JSON.stringify({ disabled: true }),
  })
  assert.equal(disableBob.status, 200)
  const bobAfter = await fetch(`${gwUrl}/auth/me`, { headers: { Cookie: bobCookie } })
  assert.equal(bobAfter.status, 401)
})

test('网页版/桌面端网关与小程序 Relay 共享同一 relay.sqlite 账号源并同步吊销会话', async (t) => {
  const prevAllow = process.env.RELAY_ALLOW_REGISTER
  process.env.RELAY_ALLOW_REGISTER = 'true'
  const root = mkdtempSync(join(tmpdir(), 'wuli-unified-auth-'))
  const dbPath = join(root, 'relay.sqlite')

  const upstream = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  const upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`

  const relay = await startRelayServer({ dbPath, host: '127.0.0.1', port: 0 })
  const relayUrl = `http://127.0.0.1:${relay.port}`
  const gw = createAuthGatewayServer({ dbPath, defaultUpstreamUrl: upstreamUrl, allowRegister: false })
  await new Promise<void>((resolve) => gw.server.listen(0, '127.0.0.1', () => resolve()))
  const gwUrl = `http://127.0.0.1:${(gw.server.address() as AddressInfo).port}`

  t.after(async () => {
    if (prevAllow === undefined) delete process.env.RELAY_ALLOW_REGISTER
    else process.env.RELAY_ALLOW_REGISTER = prevAllow
    await new Promise<void>((resolve) => gw.server.close(() => resolve()))
    await new Promise<void>((resolve) => relay.server.close(() => resolve()))
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
    gw.store.close()
    relay.store.close()
    rmSync(root, { recursive: true, force: true })
  })

  // 1. 首位管理员在小程序 Relay 接口注册
  const adminReg = await fetch(`${relayUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'owner', password: 'ownerpassword', displayName: 'Owner' }),
  })
  assert.equal(adminReg.status, 201)
  const adminData = (await adminReg.json()) as { user: { userId: string; role: string }; accessToken: string }
  assert.equal(adminData.user.role, 'admin')

  // 2. 第二位用户在小程序 Relay 接口注册
  const memberReg = await fetch(`${relayUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'mobile_user', password: 'mobilepassword', displayName: 'Mobile' }),
  })
  assert.equal(memberReg.status, 201)
  const memberData = (await memberReg.json()) as { user: { userId: string; role: string }; accessToken: string }
  assert.equal(memberData.user.role, 'user')

  // 3. 在小程序注册的账号可直接登录网页版/桌面端网关
  const ownerGwLogin = await fetch(`${gwUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'owner', password: 'ownerpassword' }),
  })
  assert.equal(ownerGwLogin.status, 200)
  const ownerCookie = extractCookie(ownerGwLogin)

  const memberGwLogin = await fetch(`${gwUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'mobile_user', password: 'mobilepassword' }),
  })
  assert.equal(memberGwLogin.status, 200)
  const memberCookie = extractCookie(memberGwLogin)

  // 4. 关闭 RELAY_ALLOW_REGISTER 后，小程序端也无法自助注册
  process.env.RELAY_ALLOW_REGISTER = 'false'
  const blockedMobileReg = await fetch(`${relayUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'intruder', password: 'password123' }),
  })
  assert.equal(blockedMobileReg.status, 403)

  // 5. 管理员在网页网关禁用 mobile_user，小程序与网页端会话同步立即失效
  const disableRes = await fetch(`${gwUrl}/auth/admin/users/${encodeURIComponent(memberData.user.userId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
    body: JSON.stringify({ disabled: true }),
  })
  assert.equal(disableRes.status, 200)

  const webMe = await fetch(`${gwUrl}/auth/me`, { headers: { Cookie: memberCookie } })
  assert.equal(webMe.status, 401)
  const mobileMe = await fetch(`${relayUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${memberData.accessToken}` },
  })
  assert.equal(mobileMe.status, 401)
  const mobileLoginAgain = await fetch(`${relayUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'mobile_user', password: 'mobilepassword' }),
  })
  assert.equal(mobileLoginAgain.status, 401)
})

test('旧版 relay.sqlite 自动迁移并保留已有账号、提升首位用户为管理员', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-relay-migrate-'))
  const dbPath = join(root, 'legacy.sqlite')
  const legacyDb = new DatabaseSync(dbPath)
  legacyDb.exec(`
    CREATE TABLE relay_users (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
  legacyDb
    .prepare('INSERT INTO relay_users (user_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('usr-legacy-1', 'legacy_owner', '旧管理员', hashPassword('legacypass'), 1700000000000)
  legacyDb
    .prepare('INSERT INTO relay_users (user_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('usr-legacy-2', 'legacy_member', '旧成员', hashPassword('memberpass'), 1700000001000)
  legacyDb.close()

  const { server, store } = createAuthGatewayServer({
    dbPath,
    defaultUpstreamUrl: 'http://127.0.0.1:3080',
    allowRegister: false,
  })
  t.after(() => {
    server.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })

  const users = store.listUsers()
  assert.equal(users.length, 2)
  assert.equal(users[0].username, 'legacy_owner')
  assert.equal(users[0].role, 'admin')
  assert.equal(users[0].disabled, false)
  assert.equal(users[0].updatedAt, 1700000000000)
  assert.equal(users[1].username, 'legacy_member')
  assert.equal(users[1].role, 'user')

  const loginRes = store.login('legacy_owner', 'legacypass')
  assert.ok(loginRes)
  assert.equal(loginRes.user.role, 'admin')
})

test('网关自动代持上游 launch-token Cookie（消除二次 401）并支持重启轮换重试', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-upstream-token-'))
  const tokenFile = join(root, 'dsh-launch-token')
  const hostFile = join(root, 'dsh-upstream-host')
  let activeToken = 'tok-generation-1'
  let activeCookie = 'dsh_auth=cookie-gen-1'
  let trustedBindHost = '172.18.0.5:3080'
  writeFileSync(tokenFile, activeToken, 'utf8')
  writeFileSync(hostFile, trustedBindHost, 'utf8')

  const upstream = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    // 模拟上游 dsh api-request-trust Host 围栏：只接受 bindHost，拒绝反代服务名
    if (req.headers.host !== trustedBindHost) {
      res.writeHead(403, { 'Content-Type': 'text/plain' })
      res.end('forbidden')
      return
    }
    const queryToken = reqUrl.searchParams.get('token')
    if (reqUrl.pathname === '/' && queryToken) {
      if (queryToken === activeToken) {
        res.writeHead(303, {
          Location: './',
          'Set-Cookie': `${activeCookie}; Path=/; HttpOnly; SameSite=Lax`,
        })
        res.end()
        return
      }
      res.writeHead(401, { 'Content-Type': 'text/plain' })
      res.end('invalid token')
      return
    }
    const cookieHeader = String(req.headers.cookie ?? '')
    if (!cookieHeader.includes(activeCookie)) {
      res.writeHead(401, { 'Content-Type': 'text/plain' })
      res.end('Connect to this Host')
      return
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Set-Cookie': `${activeCookie}; Path=/; HttpOnly`,
    })
    res.end(
      JSON.stringify({
        ok: true,
        cookieSeen: cookieHeader,
        originSeen: req.headers.origin ?? '',
        hostSeen: req.headers.host ?? '',
      }),
    )
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  const upstreamPort = (upstream.address() as AddressInfo).port
  const upstreamUrl = `http://127.0.0.1:${upstreamPort}`

  const { server, store } = createAuthGatewayServer({
    dbPath: ':memory:',
    defaultUpstreamUrl: upstreamUrl,
    allowRegister: false,
    upstreamTokenFile: tokenFile,
    upstreamHostFile: hostFile,
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const gwUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
    store.close()
    rmSync(root, { recursive: true, force: true })
  })

  // 1. 登录网关
  const regRes = await fetch(`${gwUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'password123' }),
  })
  assert.equal(regRes.status, 201)
  const cookie = extractCookie(regRes)

  // 2. 首次访问直达上游 200：Host/Origin 对齐 bindHost（绕过服务名 403），不透传上游 Set-Cookie，不泄露 wuli_session
  const first = await fetch(`${gwUrl}/app`, {
    headers: { Cookie: cookie, Origin: gwUrl },
  })
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('set-cookie'), null)
  const firstJson = (await first.json()) as { ok: boolean; cookieSeen: string; originSeen: string; hostSeen: string }
  assert.equal(firstJson.ok, true)
  assert.doesNotMatch(firstJson.cookieSeen, /wuli_session/)
  assert.match(firstJson.cookieSeen, /dsh_auth=cookie-gen-1/)
  assert.equal(firstJson.originSeen, `http://${trustedBindHost}`)
  assert.equal(firstJson.hostSeen, trustedBindHost)

  // 3. 模拟上游容器重启：更换 container bindHost + launch-token + Cookie，验证网关自动刷新并无感重试 GET
  trustedBindHost = '172.18.0.9:3080'
  activeToken = 'tok-generation-2'
  activeCookie = 'dsh_auth=cookie-gen-2'
  await new Promise((r) => setTimeout(r, 20))
  writeFileSync(hostFile, trustedBindHost, 'utf8')
  writeFileSync(tokenFile, activeToken, 'utf8')

  const second = await fetch(`${gwUrl}/app`, { headers: { Cookie: cookie } })
  assert.equal(second.status, 200)
  const secondJson = (await second.json()) as { cookieSeen: string; hostSeen: string }
  assert.match(secondJson.cookieSeen, /dsh_auth=cookie-gen-2/)
  assert.equal(secondJson.hostSeen, trustedBindHost)
})
