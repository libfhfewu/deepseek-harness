/** Exercise the authenticated editor handler without a network listener. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { registerStudioSkills } from './studio-skills.js'

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'wuli-editor-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let handler
  registerStudioSkills({ inject: (_, start) => start({
    effect: run => run(), webServer: { register(route) {
      assert.equal(route.auth, 'required')
      handler = route.handler
    } },
  }) }, root)
  async function call(body, query = '') {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
    Object.assign(req, { url: '/wuli-skills' + query, method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' } })
    const result = {}
    await handler(req, { writeHead(status) { result.status = status }, end(data) { result.body = JSON.parse(data) } })
    return result
  }
  return { root, call }
}

const sample = { name: 'my-notes', title: '会议纪要', description: '整理 "会议" 记录', content: '提取决策。\n整理待办。' }

test('explicit invocation, duplicate names and stale editor revisions', async t => {
  const { root, call } = setup(t)
  assert.equal((await call(sample)).status, 200)
  assert.match(readFileSync(join(root, sample.name, 'SKILL.md'), 'utf8'), /\ndisable-model-invocation: true\n/)
  assert.deepEqual((await call()).body, { 'my-notes': sample.title })
  const { body } = await call(null, '?name=my-notes')
  assert.equal(body.content, sample.content)
  assert.equal((await call(sample)).status, 409)
  assert.equal((await call({ ...body, title: '新版纪要' })).status, 200)
  assert.equal((await call(body)).status, 409)
  assert.equal((await call()).body['my-notes'], '新版纪要')
})

test('rejects foreign names, invalid metadata and empty instructions', async t => {
  const { call } = setup(t)
  for (const invalid of [{ name: 'kb-rag' }, { name: 'my-../other' }, { description: 'title\n---' }, { content: ' ' }]) {
    assert.equal((await call({ ...sample, ...invalid })).status, 400)
  }
  assert.deepEqual((await call()).body, {})
})
