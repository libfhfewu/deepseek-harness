import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startRelayServer } from '../src/server.ts'

test('Relay 端到端流程与多用户 clientToken 强隔离：未授权 401 / 跨设备 403 / 解绑吊销', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-relay-'))
  const { server, store, port } = await startRelayServer({
    dbPath: join(root, 'relay.sqlite'),
    host: '127.0.0.1',
    port: 0,
  })
  t.after(() => {
    server.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${port}`

  const post = async (
    path: string,
    body: Record<string, unknown>,
    opts: { deviceToken?: string; clientToken?: string } = {},
  ) => {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(opts.deviceToken ? { 'X-Device-Token': opts.deviceToken } : {}),
        ...(opts.clientToken ? { 'X-Client-Token': opts.clientToken } : {}),
      },
      body: JSON.stringify(body),
    })
    return { status: res.status, data: (await res.json()) as Record<string, unknown> }
  }

  const get = async (path: string, clientToken?: string) => {
    const res = await fetch(`${base}${path}`, {
      headers: clientToken ? { 'X-Client-Token': clientToken } : {},
    })
    return { status: res.status, data: (await res.json()) as Record<string, unknown> }
  }

  // 0. 匿名访问必须被拦截
  assert.equal((await get('/api/devices')).status, 401)
  assert.equal((await get('/api/tasks')).status, 401)

  // 1. 注册两台设备（用户 A 与用户 B）
  const regA = await post('/api/devices/register', { name: '用户A电脑', platform: 'windows', capabilities: ['kb'] })
  const devA = (regA.data.device as { deviceId: string }).deviceId
  const devTokA = String(regA.data.token)

  const regB = await post('/api/devices/register', { name: '用户B电脑', platform: 'macos', capabilities: ['canvas'] })
  const devB = (regB.data.device as { deviceId: string }).deviceId
  const devTokB = String(regB.data.token)

  // 2. 各自生成 6 位配对码并绑定，获取专属 clientToken
  const pairA = await post('/api/pair/create', { deviceId: devA }, { deviceToken: devTokA })
  const codeA = String(pairA.data.code)
  assert.match(codeA, /^\d{6}$/)
  const claimA = await post('/api/pair/claim', { code: codeA })
  assert.equal(claimA.status, 200)
  const cliTokA = String(claimA.data.clientToken)
  assert.ok(cliTokA.startsWith('cli-'))
  assert.equal((await post('/api/pair/claim', { code: codeA })).status, 404, '配对码只能使用一次')

  const pairB = await post('/api/pair/create', { deviceId: devB }, { deviceToken: devTokB })
  const claimB = await post('/api/pair/claim', { code: String(pairB.data.code) })
  const cliTokB = String(claimB.data.clientToken)

  // 3. 各自只能看到自己绑定的设备
  const listA = await get('/api/devices', cliTokA)
  assert.equal(listA.status, 200)
  assert.deepEqual((listA.data.items as Array<{ deviceId: string }>).map((d) => d.deviceId), [devA])

  // 4. 跨用户越权访问必须返回 403
  assert.equal(
    (await post('/api/tasks', { deviceId: devB, kind: 'agent', prompt: '越权指令' }, { clientToken: cliTokA })).status,
    403,
  )
  assert.equal((await get(`/api/tasks?deviceId=${devB}`, cliTokA)).status, 403)

  // 5. 用户 A 正常下发 -> 拉取 -> 审批 -> 汇报产物
  const created = await post(
    '/api/tasks',
    { deviceId: devA, kind: 'canvas_render', prompt: '导出雨夜短片', payload: { projectId: 'proj-1' } },
    { clientToken: cliTokA },
  )
  assert.equal(created.status, 200)
  const taskId = (created.data.task as { taskId: string }).taskId

  // 用户 B 无法查看用户 A 的任务详情
  assert.equal((await get(`/api/tasks/detail?taskId=${taskId}`, cliTokB)).status, 403)

  const pulled = await post('/api/tasks/pull', { deviceId: devA, limit: 3 }, { deviceToken: devTokA })
  assert.equal((pulled.data.items as Array<{ taskId: string }>)[0]?.taskId, taskId)

  const aprReq = await post(
    '/api/approvals/request',
    { deviceId: devA, taskId, title: '确认导出 1080P 成片', detail: '预计耗时 2 分钟' },
    { deviceToken: devTokA },
  )
  const approvalId = (aprReq.data.approval as { approvalId: string }).approvalId

  // 用户 B 无法批准用户 A 的审批
  assert.equal(
    (await post('/api/approvals/resolve', { approvalId, approved: true }, { clientToken: cliTokB })).status,
    403,
  )

  // 用户 A 正常批准并完成任务
  assert.equal(
    (await post('/api/approvals/resolve', { approvalId, approved: true }, { clientToken: cliTokA })).status,
    200,
  )
  await post(
    '/api/tasks/report',
    {
      deviceId: devA,
      taskId,
      status: 'succeeded',
      resultText: '导出完成',
      artifact: { kind: 'video', title: '雨夜短片', url: '/studio-api/asset?id=v1' },
      message: '成片已就绪',
    },
    { deviceToken: devTokA },
  )

  const detail = await get(`/api/tasks/detail?taskId=${taskId}`, cliTokA)
  assert.equal(detail.status, 200)
  assert.equal((detail.data.task as { status: string }).status, 'succeeded')

  // 6. 解绑后旧 clientToken 立刻失效
  assert.equal((await post('/api/client/unbind', {}, { clientToken: cliTokA })).status, 200)
  assert.equal((await get('/api/devices', cliTokA)).status, 401)
})
