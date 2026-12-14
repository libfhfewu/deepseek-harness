import { registerStudioSkills } from './studio-skills.js'

/** Local creation defaults. Store the endpoint and its credential in one atomic record. */
const kinds = ['image', 'video', 'speech']

function view(record) {
  return { baseUrl: record?.env?.BASE_URL ?? '', model: record?.env?.MODEL ?? '', hasKey: Boolean(record?.key) }
}

function validAddress(value) {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  if (url.username || url.password || /[?#\\\s]/.test(value)) return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
}

async function probe(record) {
  const { baseUrl, model } = view(record)
  if (!validAddress(baseUrl) || !model) return { status: 'missing' }
  try {
    const response = await fetch(`${baseUrl}/models`, {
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
            if (req.method === 'GET') return send(200, view(await host.credentials.readRecord(id)))
            if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return send(400)
            const chunks = []
            let size = 0
            for await (const chunk of req) {
              size += chunk.length
              if (size > 16384) return send(413)
              chunks.push(chunk)
            }
            const body = JSON.parse(Buffer.concat(chunks).toString())
            if (body?.action === 'test') return send(200, await probe(await host.credentials.readRecord(id)))
            if (body?.action !== 'save' || typeof body.baseUrl !== 'string' || typeof body.model !== 'string' ||
                typeof body.key !== 'string' || typeof body.clear !== 'boolean') return send(400)
            const baseUrl = body.baseUrl.trim().replace(/\/+$/, '')
            const model = body.model.trim()
            if (!validAddress(baseUrl) || !model || /[\r\n]/.test(body.key)) return send(400)
            const saved = await host.credentials.modifyRecord(id, async current => {
              const retained = view(current).baseUrl === baseUrl ? current?.key : undefined
              const key = body.clear ? undefined : body.key.trim() || retained
              return { kind: 'api-key', env: { BASE_URL: baseUrl, MODEL: model }, ...(key && { key }) }
            })
            send(200, view(saved))
          } catch (error) {
            send(error instanceof SyntaxError ? 400 : 500)
          }
        },
      }))
    }
  })
}
