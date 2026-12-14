import { registerStudioSkills } from './studio-skills.js'
import { changeProfiles, profileView, ProfileError } from './profiles.ts'

/** Local creation defaults. Store the endpoint and its credential in one atomic record. */
const kinds = ['image', 'video', 'speech']

function profiles(record) {
  if (!record) return []
  if (record.kind === 'grant') return record.payload.models
  return [{ id: 'legacy', baseUrl: record.env.BASE_URL, model: record.env.MODEL, key: record.key ?? '' }]
}

function validAddress(value) {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  if (url.username || url.password || /[?#\\\s]/.test(value)) return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
}

async function probe(record) {
  if (!record) return { status: 'missing' }
  const { baseUrl, model } = record
  if (!validAddress(baseUrl) || !model) return { status: 'missing' }
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
      headers: record.key ? { Authorization: `Bearer ${record.key}` } : {},
      redirect: 'error', signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return { status: [401, 403].includes(response.status) ? 'denied' : 'unsupported' }
    }
    const { data } = await response.json()
    if (!Array.isArray(data)) return { status: 'unsupported' }
    return { status: data.some(item => item?.id === model) ? 'listed' : 'unlisted' }
  } catch (error) {
    return { status: error instanceof SyntaxError ? 'unsupported' : 'offline' }
  }
}

/** Register authenticated settings routes only on hosts with a credential store.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Plugin context.
 * @param {{skillRoot?: string}} config - Optional dedicated skill directory.
 */
export function apply(ctx, config = {}) {
  if (config.skillRoot) registerStudioSkills(ctx, config.skillRoot)
  ctx.inject(['webServer', 'agents', 'llm', 'modelController'], host => {
    host.effect(() => host.webServer.register({
      kind: 'exact', path: '/wuli-skill-chat', auth: 'required',
      async handler(req, res) {
        function send(code) {
          res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end('{}')
        }
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return send(400)
        try {
          const chunks = []
          let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > 8192) return send(413)
            chunks.push(chunk)
          }
          const { sessionId, chat } = JSON.parse(Buffer.concat(chunks).toString())
          if (typeof sessionId !== 'string' || typeof chat !== 'string') return send(400)
          const agent = host.agents.get(sessionId)
          if (!agent || agent.status !== 'idle') return send(409)
          const catalog = await host.modelController.catalog()
          const route = chat === 'default' ? catalog.default : null
          const [provider, model] = route ? [route.provider, route.model] : JSON.parse(chat)
          if (!catalog.groups.some(group => group.id === provider && group.models.some(item => item.id === model))) return send(409)
          const selection = route || { provider, model }
          await host.llm.resolveCallConfig(selection)
          if (host.agents.get(sessionId) !== agent || agent.status !== 'idle' || res.destroyed) return send(409)
          agent.model.select(selection)
          send(200)
        } catch (error) {
          send(error instanceof SyntaxError ? 400 : 500)
        }
      },
    }))
  })
  ctx.inject(['webServer', 'credentials'], host => {
    for (const kind of kinds) {
      const id = `wuli/${kind}`
      host.effect(() => host.webServer.register({
        kind: 'exact', path: `/wuli-models/${kind}`, auth: 'required',
        async handler(req, res) {
          function send(code, result = {}) {
            res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            res.end(JSON.stringify(result))
          }
          try {
            if (req.method === 'GET') return send(200, profileView(profiles(await host.credentials.readRecord(id))))
            if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return send(400)
            const chunks = []
            let size = 0
            for await (const chunk of req) {
              size += chunk.length
              if (size > 16384) return send(413)
              chunks.push(chunk)
            }
            const body = JSON.parse(Buffer.concat(chunks).toString())
            if (body?.action === 'test') {
              const rows = profiles(await host.credentials.readRecord(id))
              return send(200, await probe(body.id ? rows.find(row => row.id === body.id) : rows[0]))
            }
            const saved = await host.credentials.modifyRecord(id, async current => ({
              kind: 'grant', payload: { models: changeProfiles(profiles(current), body) },
            }))
            send(200, profileView(profiles(saved)))
          } catch (error) {
            send(error instanceof SyntaxError || error instanceof ProfileError ? 400 : 500)
          }
        },
      }))
    }
  })
}
