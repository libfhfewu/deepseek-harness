import { startRelayServer } from './server.ts'

/**
 * 独立启动入口：无条件启动 Relay HTTP 服务，避免不同平台/加载器下
 * `import.meta.url` 与 `process.argv[1]` 判定不一致导致容器静默退出。
 */
const dbPath = process.env.RELAY_DB_PATH || './data/relay.sqlite'
const host = process.env.RELAY_HOST || '0.0.0.0'
const port = Number(process.env.RELAY_PORT || '3090')

console.log(`[relay] 正在启动 WuLi 跨端中继网关 | host=${host} port=${port} db=${dbPath}`)

startRelayServer({ dbPath, host, port })
  .then(({ port: actual }) => {
    console.log(`[relay] WuLi 跨端中继网关已启动 | http://${host}:${actual} | ${dbPath}`)
  })
  .catch((error: unknown) => {
    console.error('[relay] 启动失败:', error)
    process.exit(1)
  })
