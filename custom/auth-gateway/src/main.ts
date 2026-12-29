import { join } from 'node:path'
import { createAuthGatewayServer } from './server.ts'

const port = Number(process.env.AUTH_GATEWAY_PORT ?? '3088')
const host = process.env.AUTH_GATEWAY_HOST?.trim() || '0.0.0.0'
const dbPath =
  process.env.AUTH_DB_PATH?.trim() ||
  process.env.RELAY_DB_PATH?.trim() ||
  join(process.cwd(), 'custom', '.dsh-dev', 'relay', 'relay.sqlite')
const defaultUpstreamUrl = process.env.AUTH_DEFAULT_UPSTREAM?.trim() || 'http://127.0.0.1:3080'
const allowRegister = process.env.AUTH_ALLOW_REGISTER === 'true'
const forceSecureCookie = process.env.AUTH_COOKIE_SECURE === 'true'
const upstreamToken = process.env.AUTH_UPSTREAM_TOKEN?.trim() || undefined
const upstreamTokenFile = process.env.AUTH_UPSTREAM_TOKEN_FILE?.trim() || undefined
const upstreamHost = process.env.AUTH_UPSTREAM_HOST?.trim() || undefined
const upstreamHostFile = process.env.AUTH_UPSTREAM_HOST_FILE?.trim() || undefined

const { server, store } = createAuthGatewayServer({
  dbPath,
  defaultUpstreamUrl,
  allowRegister,
  forceSecureCookie,
  upstreamToken,
  upstreamTokenFile,
  upstreamHost,
  upstreamHostFile,
})

server.listen(port, host, () => {
  console.log(`[auth-gateway] 账号密码与多用户隔离网关已启动: http://${host}:${port} -> 默认上游 ${defaultUpstreamUrl} (开放注册=${allowRegister})`)
})

const shutdown = () => {
  server.close(() => {
    store.close()
    process.exit(0)
  })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
