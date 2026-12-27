import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { decryptSecret, encryptSecret, hashPassword, maskSecret, verifyPassword } from '../src/crypto.ts'
import { startRelayServer } from '../src/server.ts'

test('crypto 模块：scrypt 密码校验与 AES-256-GCM BYOK 加密往返及脱敏', () => {
  const hash = hashPassword('MyPass123!')
  assert.equal(verifyPassword('MyPass123!', hash), true)
  assert.equal(verifyPassword('WrongPass', hash), false)

  const master = 'test-master-key-secret'
  const plain = 'sk-1234567890abcdef'
  const cipher = encryptSecret(plain, master)
  assert.ok(!cipher.includes(plain))
  assert.equal(decryptSecret(cipher, master), plain)
  assert.throws(() => decryptSecret(cipher, 'wrong-master-key'))
  assert.equal(maskSecret(plain), 'sk-1****cdef')
})

test('Relay v2：跨端记忆同步隔离 + 多用户账号认证 + BYOK 密钥脱敏存储', async (t) => {
  process.env.RELAY_MASTER_KEY = 'unit-test-relay-master-key'
  const root = mkdtempSync(join(tmpdir(), 'wuli-relay-v2-'))
  const { server, store } = await startRelayServer({ dbPath: join(root, 'relay.sqlite'), host: '127.0.0.1', port: 0 })
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    store.close()
    rmSync(root, { recursive: true, force: true })
  })

  // 1. 注册并绑定设备 A，测试跨端长期记忆同步
  const regDev = await fetch(`${baseUrl}/api/devices/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'PC-A', platform: 'windows', capabilities: ['agent', 'memory'] }),
  }).then((r) => r.json() as Promise<{ device: { deviceId: string }; token: string }>)

  const pair = await fetch(`${baseUrl}/api/pair/create`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Token': regDev.token },
    body: JSON.stringify({ deviceId: regDev.device.deviceId }),
  }).then((r) => r.json() as Promise<{ code: string }>)

  const claimed = await fetch(`${baseUrl}/api/pair/claim`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: pair.code }),
  }).then((r) => r.json() as Promise<{ clientToken: string }>)

  // 小程序写入记忆
  const up = await fetch(`${baseUrl}/api/memory/upsert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Token': claimed.clientToken },
    body: JSON.stringify({ topicKey: 'reply_lang', content: '始终使用简体中文回复' }),
  })
  assert.equal(up.status, 200)

  // 设备端 Bridge 使用 X-Device-Token 读取
  const listDev = await fetch(`${baseUrl}/api/memory/list?deviceId=${regDev.device.deviceId}`, {
    headers: { 'X-Device-Token': regDev.token },
  }).then((r) => r.json() as Promise<{ items: Array<{ topicKey: string; content: string }> }>)
  assert.equal(listDev.items.length, 1)
  assert.equal(listDev.items[0].topicKey, 'reply_lang')

  // 未授权访问返回 401
  assert.equal((await fetch(`${baseUrl}/api/memory/list`)).status, 401)

  // 2. 多用户注册 / 登录 / BYOK 密钥隔离
  const alice = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'alice_01', password: 'password123', displayName: 'Alice' }),
  }).then((r) => r.json() as Promise<{ user: { userId: string }; accessToken: string }>)
  assert.ok(alice.accessToken)

  const bob = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'bob_02', password: 'password456' }),
  }).then((r) => r.json() as Promise<{ user: { userId: string }; accessToken: string }>)
  assert.ok(bob.accessToken)

  // 重复注册被拒
  const dup = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'alice_01', password: 'password999' }),
  })
  assert.equal(dup.status, 400)

  // Alice 写入 BYOK 密钥：返回脱敏值，不含明文
  const saveKey = await fetch(`${baseUrl}/api/user/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.accessToken}` },
    body: JSON.stringify({ provider: 'deepseek', apiKey: 'sk-alice-super-secret-9999' }),
  }).then((r) => r.json() as Promise<{ item: { provider: string; masked: string } }>)
  assert.equal(saveKey.item.provider, 'deepseek')
  assert.equal(saveKey.item.masked, 'sk-a****9999')

  // Bob 看不到 Alice 的密钥
  const bobKeys = await fetch(`${baseUrl}/api/user/keys`, {
    headers: { Authorization: `Bearer ${bob.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<{ provider: string }> }>)
  assert.equal(bobKeys.items.length, 0)

  // Alice 绑定设备 A 并查看自己的操作审计日志
  const bindRes = await fetch(`${baseUrl}/api/user/devices/bind`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${alice.accessToken}`,
      'X-Client-Token': claimed.clientToken,
    },
  })
  assert.equal(bindRes.status, 200)
  const aliceDevs = await fetch(`${baseUrl}/api/user/devices`, {
    headers: { Authorization: `Bearer ${alice.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<{ deviceId: string }> }>)
  assert.equal(aliceDevs.items.length, 1)

  const auditRes = await fetch(`${baseUrl}/api/audit`, {
    headers: { Authorization: `Bearer ${alice.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<{ action: string }> }>)
  assert.ok(auditRes.items.some((a) => a.action === 'byok.upsert'))
  assert.ok(auditRes.items.some((a) => a.action === 'device.bind'))

  // 测试任务 SSE 实时推送：创建 -> 上报完成 -> 订阅 SSE 收到 done 事件
  const createdTask = await fetch(`${baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Token': claimed.clientToken },
    body: JSON.stringify({ kind: 'agent', prompt: '测试 SSE' }),
  }).then((r) => r.json() as Promise<{ task: { taskId: string } }>)
  await fetch(`${baseUrl}/api/tasks/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': regDev.token },
    body: JSON.stringify({ deviceId: regDev.device.deviceId, taskId: createdTask.task.taskId, status: 'succeeded', resultText: '完成', message: '已结束' }),
  })
  const sseText = await fetch(`${baseUrl}/api/tasks/stream?taskId=${createdTask.task.taskId}`, {
    headers: { 'X-Client-Token': claimed.clientToken },
  }).then((r) => r.text())
  assert.match(sseText, /event: done/)
  assert.match(sseText, /succeeded/)

  // 测试长轮询：空队列挂起等待，任务入队后立即唤醒返回
  const pullPromise = fetch(`${baseUrl}/api/tasks/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': regDev.token },
    body: JSON.stringify({ deviceId: regDev.device.deviceId, limit: 3, waitMs: 3000 }),
  }).then((r) => r.json() as Promise<{ items: Array<{ prompt: string }> }>)
  await new Promise((r) => setTimeout(r, 60))
  await fetch(`${baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Token': claimed.clientToken },
    body: JSON.stringify({ kind: 'agent', prompt: '长轮询唤醒任务' }),
  })
  const pulled = await pullPromise
  assert.equal(pulled.items.length, 1)
  assert.equal(pulled.items[0].prompt, '长轮询唤醒任务')

  // 登出后 /api/auth/me 返回 401
  await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST', headers: { Authorization: `Bearer ${alice.accessToken}` },
  })
  assert.equal(
    (await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${alice.accessToken}` } })).status,
    401,
  )
})
