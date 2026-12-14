/** Studio-authored skills use a fixed frontmatter format and explicit invocation. */
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const revision = text => createHash('sha256').update(text).digest('hex')
const valid = name => typeof name === 'string' && name.length <= 64 && /^my-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
const field = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value)

function render({ name, title, description, content }) {
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ndisable-model-invocation: true\nwuli-title: ${JSON.stringify(title)}\n---\n${content}\n`
}

function readSkill(dir, name) {
  const stat = lstatSync(dir, { throwIfNoEntry: false })
  if (!stat?.isDirectory()) return null
  const path = join(dir, 'SKILL.md')
  const file = lstatSync(path, { throwIfNoEntry: false })
  if (!file?.isFile() || file.size > 100000) return null
  const text = readFileSync(path, 'utf8')
  const lines = text.split('\n')
  if (!lines[4]?.startsWith('wuli-title: ')) return null
  let skill
  try {
    skill = { name, title: JSON.parse(lines[4].slice(12)), description: JSON.parse(lines[2].slice(13)), content: lines.slice(6, -1).join('\n') }
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
  if (render(skill) !== text || !field(skill.title, 48) || !field(skill.description, 300)) return null
  return { ...skill, revision: revision(text) }
}

/** Register the editor under the authenticated host, separate from bundled skills.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Studio context.
 * @param {string} root - Dedicated local skill root watched by the filesystem provider.
 */
export function registerStudioSkills(ctx, root) {
  ctx.inject(['webServer'], host => {
    mkdirSync(root, { recursive: true })
    if (!lstatSync(root).isDirectory()) throw new Error('Invalid studio skill directory')
    host.effect(() => host.webServer.register({
      kind: 'exact', path: '/wuli-skills', auth: 'required',
      async handler(req, res) {
        function send(status, result = {}) {
          res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify(result))
        }
        try {
          if (req.method === 'GET') {
            const name = new URL(req.url, 'http://localhost').searchParams.get('name')
            if (name === null) {
              const titles = {}
              for (const entry of readdirSync(root).filter(valid)) {
                const skill = readSkill(join(root, entry), entry)
                if (skill) titles[entry] = skill.title
              }
              return send(200, titles)
            }
            if (!valid(name)) return send(400)
            const skill = readSkill(join(root, name), name)
            return skill ? send(200, skill) : send(404)
          }
          if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return send(400)
          const chunks = []
          let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > 100000) return send(413)
            chunks.push(chunk)
          }
          const body = JSON.parse(Buffer.concat(chunks).toString())
          if (!valid(body?.name) || !field(body.title, 48) || !field(body.description, 300) ||
              typeof body.content !== 'string' || !body.content.trim() || body.content.length > 12000 || body.content.includes('\0')) return send(400)
          const dir = join(root, body.name)
          const path = join(dir, 'SKILL.md')
          const text = render(body)
          if (body.revision === undefined) {
            mkdirSync(dir)
            writeFileSync(path, text, { flag: 'wx', mode: 0o600 })
          } else {
            const current = readSkill(dir, body.name)
            if (!current || current.revision !== body.revision) return send(409)
            const temp = join(dir, `${randomUUID()}.tmp`)
            writeFileSync(temp, text, { flag: 'wx', mode: 0o600 })
            try { renameSync(temp, path) } catch (error) {
              unlinkSync(temp)
              throw error
            }
          }
          send(200, { revision: revision(text) })
        } catch (error) {
          if (error.code === 'EEXIST') return send(409)
          send(error instanceof SyntaxError ? 400 : 500)
        }
      },
    }))
  })
}
