import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startRelayServer } from '../src/server.ts'

test('Relay 端到端流程：设备注册 -> 6 位配对 -> 任务下发/拉取/产物回传 -> 远程审批', async (t) => {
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

  const post = async (path: string, body: Record<string, unknown>, token?: string) => {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'X-Device-Token': token } : {}),
      },
      body: JSON.stringify(body),
    })
    return { status: res.status, data: (await res.json()) as Record<string, unknown> }
  }

  // 1. 桌面端注册设备
  const reg = await post('/api/devices/register', {
    name: '主力工作站',
    platform: 'windows',
    capabilities: ['kb', 'studio', 'canvas'],
  })
  assert.equal(reg.status, 200)
  const device = reg.data.device as { deviceId: string }
  const token = String(reg.data.token)
  assert.ok(device.deviceId && token)

  // 2. 生成 6 位配对码并由小程序绑定（一次性）
  const pair = await post('/api/pair/create', { deviceId: device.deviceId }, token)
  assert.equal(pair.status, 200)
  const code = String(pair.data.code)
  assert.match(code, /^\d{6}$/)

  const claimed = await post('/api/pair/claim', { code })
  assert.equal(claimed.status, 200)
  assert.equal((claimed.data.device as { deviceId: string }).deviceId, device.deviceId)
  const reused = await post('/api/pair/claim', { code })
  assert.equal(reused.status, 404, '配对码只能使用一次')

  // 3. 小程序下发任务，桌面端拉取
  const created = await post('/api/tasks', {
    deviceId: device.deviceId,
    kind: 'canvas_render',
    prompt: '导出雨夜短片',
    payload: { projectId: 'proj-1' },
  })
  assert.equal(created.status, 200)
  const taskId = (created.data.task as { taskId: string }).taskId

  const pulled = await post('/api/tasks/pull', { deviceId: device.deviceId, limit: 3 }, token)
  assert.equal(pulled.status, 200)
  assert.equal((pulled.data.items as Array<{ taskId: string }>).length, 1)
  assert.equal((pulled.data.items as Array<{ taskId: string }>)[0]?.taskId, taskId)

  // 4. 发起远程审批并由小程序批准
  const aprReq = await post(
    '/api/approvals/request',
    { deviceId: device.deviceId, taskId, title: '确认导出 1080P 成片', detail: '预计耗时 2 分钟' },
    token,
  )
  assert.equal(aprReq.status, 200)
  const approvalId = (aprReq.data.approval as { approvalId: string }).approvalId

  const midDetail = (await (await fetch(`${base}/api/tasks/detail?taskId=${taskId}`)).json()) as {
    task: { status: string; pendingApproval?: { approvalId: string } }
  }
  assert.equal(midDetail.task.status, 'waiting_approval')
  assert.equal(midDetail.task.pendingApproval?.approvalId, approvalId)

  const resolved = await post('/api/approvals/resolve', { approvalId, approved: true })
  assert.equal(resolved.status, 200)
  assert.equal((resolved.data.approval as { status: string }).status, 'approved')

  // 5. 汇报完成并附带产物
  const reported = await post(
    '/api/tasks/report',
    {
      deviceId: device.deviceId,
      taskId,
      status: 'succeeded',
      resultText: '导出完成',
      artifact: { kind: 'video', title: '雨夜短片', url: '/studio-api/asset?id=v1' },
      message: '成片已就绪',
    },
    token,
  )
  assert.equal(reported.status, 200)

  const finalDetail = (await (await fetch(`${base}/api/tasks/detail?taskId=${taskId}`)).json()) as {
    task: { status: string; artifacts: Array<{ title: string }> }
    events: Array<{ seq: number; message: string }>
  }
  assert.equal(finalDetail.task.status, 'succeeded')
  assert.equal(finalDetail.task.artifacts[0]?.title, '雨夜短片')
  assert.ok(finalDetail.events.length >= 4)
})
