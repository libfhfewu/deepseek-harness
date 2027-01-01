import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

test('免配对同账号直连：登录同一账号即可发现设备、互发消息、指挥执行且跨账号强隔离', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-relay-account-link-'))
  const { server, store } = await startRelayServer({ dbPath: join(root, 'relay.sqlite'), host: '127.0.0.1', port: 0 })
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    store.close()
    rmSync(root, { recursive: true, force: true })
  })

  // 1. 注册两个独立账号 alice / bob
  const alice = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'alice_link', password: 'password123', displayName: 'Alice' }),
  }).then((r) => r.json() as Promise<{ user: { userId: string }; accessToken: string }>)
  const bob = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'bob_link', password: 'password456', displayName: 'Bob' }),
  }).then((r) => r.json() as Promise<{ user: { userId: string }; accessToken: string }>)

  // 2. 网页端/桌面端设备注册后，静默归属给 alice（无配对码流程）
  const dev = await fetch(`${baseUrl}/api/devices/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Alice-Cloud-WS', platform: 'linux', capabilities: ['agent', 'kb'] }),
  }).then((r) => r.json() as Promise<{ device: { deviceId: string }; token: string }>)

  const bindRes = await fetch(`${baseUrl}/api/devices/bind-owner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': dev.token },
    body: JSON.stringify({ deviceId: dev.device.deviceId, userId: alice.user.userId }),
  })
  assert.equal(bindRes.status, 200)

  // 3. 小程序仅用 Bearer aliceToken（完全不传 X-Client-Token）即可发现设备并下发任务
  const aliceDevs = await fetch(`${baseUrl}/api/devices`, {
    headers: { Authorization: `Bearer ${alice.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<{ deviceId: string }> }>)
  assert.equal(aliceDevs.items.length, 1)
  assert.equal(aliceDevs.items[0].deviceId, dev.device.deviceId)

  const created = await fetch(`${baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.accessToken}` },
    body: JSON.stringify({ kind: 'agent', prompt: '帮我整理今天的待办' }),
  })
  assert.equal(created.status, 200)
  const taskData = (await created.json()) as { task: { taskId: string; deviceId: string } }
  assert.equal(taskData.task.deviceId, dev.device.deviceId)

  // 4. 设备完成任务并汇报，消息自动进入 alice 的跨端聊天记录
  await fetch(`${baseUrl}/api/tasks/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': dev.token },
    body: JSON.stringify({
      deviceId: dev.device.deviceId,
      taskId: taskData.task.taskId,
      status: 'succeeded',
      resultText: '已整理 3 条待办事项',
      message: '完成',
    }),
  })

  // 5. 网页端通过 X-Device-Token 发送一条聊天消息，小程序立即可见；双方看到同一份消息流
  await fetch(`${baseUrl}/api/chat/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': dev.token },
    body: JSON.stringify({ deviceId: dev.device.deviceId, source: 'web', role: 'user', content: '网页端发来的同步测试消息' }),
  })

  const mobileChat = await fetch(`${baseUrl}/api/chat/messages`, {
    headers: { Authorization: `Bearer ${alice.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<{ source: string; role: string; content: string }> }>)
  assert.equal(mobileChat.items.length, 3)
  assert.equal(mobileChat.items[0].source, 'mobile')
  assert.equal(mobileChat.items[0].content, '帮我整理今天的待办')
  assert.equal(mobileChat.items[1].source, 'task')
  assert.equal(mobileChat.items[1].content, '已整理 3 条待办事项')
  assert.equal(mobileChat.items[2].source, 'web')
  assert.equal(mobileChat.items[2].content, '网页端发来的同步测试消息')

  const webChat = await fetch(`${baseUrl}/api/chat/messages?deviceId=${dev.device.deviceId}`, {
    headers: { 'X-Device-Token': dev.token },
  }).then((r) => r.json() as Promise<{ items: Array<{ content: string }> }>)
  assert.equal(webChat.items.length, 3)

  // 6. 跨账号强隔离：bob 无法看到 alice 的设备、任务或聊天记录，也不能向 alice 的设备发任务
  const bobDevs = await fetch(`${baseUrl}/api/devices`, {
    headers: { Authorization: `Bearer ${bob.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<unknown> }>)
  assert.equal(bobDevs.items.length, 0)

  const bobTasks = await fetch(`${baseUrl}/api/tasks`, {
    headers: { Authorization: `Bearer ${bob.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<unknown> }>)
  assert.equal(bobTasks.items.length, 0)

  const bobHijack = await fetch(`${baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.accessToken}` },
    body: JSON.stringify({ deviceId: dev.device.deviceId, kind: 'agent', prompt: '越权测试' }),
  })
  assert.equal(bobHijack.status, 403)

  const bobChat = await fetch(`${baseUrl}/api/chat/messages`, {
    headers: { Authorization: `Bearer ${bob.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<unknown> }>)
  assert.equal(bobChat.items.length, 0)
})

test('Relay v3：模型元数据脱敏、多话题隔离、取消生成、HMAC 签名文件 Range 分段、改密吊销与每日简报', async (t) => {
  process.env.RELAY_MASTER_KEY = 'unit-test-v3-master-key'
  const root = mkdtempSync(join(tmpdir(), 'wuli-relay-v3-'))
  const { server, store } = await startRelayServer({ dbPath: join(root, 'relay.sqlite'), host: '127.0.0.1', port: 0 })
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    store.close()
    rmSync(root, { recursive: true, force: true })
  })

  // 1. 注册用户与设备，并验证上报模型时过滤 apiKey / baseUrl 等敏感字段
  const user = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'v3_user', password: 'oldPassword1' }),
  }).then((r) => r.json() as Promise<{ user: { userId: string }; accessToken: string }>)

  const reg = await fetch(`${baseUrl}/api/devices/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'PC-V3',
      platform: 'windows',
      capabilities: ['agent'],
      models: [{ provider: 'deepseek', model: 'deepseek-chat', label: 'DeepSeek Chat', apiKey: 'sk-should-drop' }],
      defaultModel: { provider: 'deepseek', model: 'deepseek-chat', label: 'DeepSeek Chat', secret: 'nope' },
    }),
  }).then((r) => r.json() as Promise<{ device: { deviceId: string; models?: Array<Record<string, unknown>> }; token: string }>)

  assert.equal(reg.device.models?.length, 1)
  assert.equal('apiKey' in (reg.device.models?.[0] || {}), false)
  assert.deepEqual(Object.keys(reg.device.models?.[0] || {}).sort(), ['label', 'model', 'provider'])

  await fetch(`${baseUrl}/api/devices/bind-owner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': reg.token },
    body: JSON.stringify({ deviceId: reg.device.deviceId, userId: user.user.userId }),
  })

  // 2. 多话题隔离与管理
  const convA = await fetch(`${baseUrl}/api/conversations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ title: '周报话题' }),
  }).then((r) => r.json() as Promise<{ item: { conversationId: string; title: string } }>)
  assert.equal(convA.item.title, '周报话题')

  await fetch(`${baseUrl}/api/conversations/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ conversationId: convA.item.conversationId, pinned: true }),
  })

  await fetch(`${baseUrl}/api/chat/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ conversationId: convA.item.conversationId, content: '只属于周报话题', role: 'user', source: 'mobile' }),
  })
  const defaultMsgs = await fetch(`${baseUrl}/api/chat/messages?conversationId=default`, {
    headers: { Authorization: `Bearer ${user.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<{ content: string }> }>)
  assert.equal(defaultMsgs.items.length, 0)
  const convAMsgs = await fetch(`${baseUrl}/api/chat/messages?conversationId=${convA.item.conversationId}`, {
    headers: { Authorization: `Bearer ${user.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<{ content: string }> }>)
  assert.equal(convAMsgs.items.length, 1)

  // 3. 任务取消信号回传给 Bridge（并校验 video_gen 任务类型）
  const vidTask = await fetch(`${baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ kind: 'video_gen', prompt: '航拍日出云海', payload: { duration: 6, resolution: '768P', ratio: '16:9' } }),
  }).then((r) => r.json() as Promise<{ task: { kind: string } }>)
  assert.equal(vidTask.task.kind, 'video_gen')

  const tsk = await fetch(`${baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ kind: 'agent', conversationId: convA.item.conversationId, prompt: '生成长文' }),
  }).then((r) => r.json() as Promise<{ task: { taskId: string } }>)

  const canceled = await fetch(`${baseUrl}/api/tasks/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ taskId: tsk.task.taskId }),
  }).then((r) => r.json() as Promise<{ task: { status: string } }>)
  assert.equal(canceled.task.status, 'canceled')

  const ack = await fetch(`${baseUrl}/api/tasks/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': reg.token },
    body: JSON.stringify({ deviceId: reg.device.deviceId, taskId: tsk.task.taskId, status: 'running', resultText: '半截内容' }),
  }).then((r) => r.json() as Promise<{ canceled: boolean }>)
  assert.equal(ack.canceled, true)

  // 4. 文件上传、HMAC 短时签名校验、篡改拒绝 403 与 Range 206 分段
  const content = 'HelloWuLiRelayFile0123456789'
  const uploaded = await fetch(`${baseUrl}/api/files/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({
      filename: 'note.txt',
      mime: 'text/plain; charset=utf-8',
      base64: Buffer.from(content, 'utf8').toString('base64'),
    }),
  }).then((r) => r.json() as Promise<{ fileId: string; signedPath: string }>)
  assert.ok(uploaded.signedPath.startsWith('/api/files/raw?'))

  const badSigRes = await fetch(`${baseUrl}${uploaded.signedPath}tampered`)
  assert.equal(badSigRes.status, 403)

  const rangeRes = await fetch(`${baseUrl}${uploaded.signedPath}`, { headers: { Range: 'bytes=0-4' } })
  assert.equal(rangeRes.status, 206)
  assert.equal(await rangeRes.text(), 'Hello')

  // 5. 每日简报聚合
  const briefRes = await fetch(`${baseUrl}/api/user/briefing`, {
    headers: { Authorization: `Bearer ${user.accessToken}` },
  }).then((r) => r.json() as Promise<{ briefing: { tasksToday: number; tasksWeek: number; devicesOnline: number; conversationsCount: number } }>)
  assert.ok(briefRes.briefing.tasksToday >= 1)
  assert.ok(briefRes.briefing.tasksWeek >= 1)
  assert.equal(briefRes.briefing.devicesOnline, 1)
  assert.ok(briefRes.briefing.conversationsCount >= 2)

  // 6. 删除话题成功且默认话题不可删
  assert.equal((await fetch(`${baseUrl}/api/conversations/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ conversationId: 'default' }),
  })).status, 400)
  assert.equal((await fetch(`${baseUrl}/api/conversations/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ conversationId: convA.item.conversationId }),
  })).status, 200)

  // 7. 修改密码自动吊销旧会话
  const badPwd = await fetch(`${baseUrl}/api/auth/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ oldPassword: 'wrong', newPassword: 'newPassword9' }),
  })
  assert.equal(badPwd.status, 400)

  const goodPwd = await fetch(`${baseUrl}/api/auth/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
    body: JSON.stringify({ oldPassword: 'oldPassword1', newPassword: 'newPassword9' }),
  })
  assert.equal(goodPwd.status, 200)

  assert.equal((await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${user.accessToken}` },
  })).status, 401)
})

test('Relay 中转文件过期自动清理：保留新文件、安全删除无引用旧磁盘文件', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-relay-prune-'))
  const { server, store } = await startRelayServer({ dbPath: join(root, 'relay.sqlite'), host: '127.0.0.1', port: 0 })
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    store.close()
    rmSync(root, { recursive: true, force: true })
  })

  const now = Date.now()
  const oldPath = join(root, 'old.txt')
  const sharedPath = join(root, 'shared.txt')
  writeFileSync(oldPath, 'old-bytes')
  writeFileSync(sharedPath, 'shared-bytes')

  store.saveFileRecord({
    fileId: 'fil-old',
    ownerUserId: 'u1',
    deviceId: 'd1',
    filename: 'old.txt',
    mime: 'text/plain',
    bytes: 9,
    sha256: 'sha-old',
    storagePath: oldPath,
    createdAt: now - 10 * 86_400_000,
  })
  store.saveFileRecord({
    fileId: 'fil-shared-old',
    ownerUserId: 'u1',
    deviceId: 'd1',
    filename: 'shared.txt',
    mime: 'text/plain',
    bytes: 12,
    sha256: 'sha-shared',
    storagePath: sharedPath,
    createdAt: now - 10 * 86_400_000,
  })
  store.saveFileRecord({
    fileId: 'fil-shared-new',
    ownerUserId: 'u1',
    deviceId: 'd1',
    filename: 'shared.txt',
    mime: 'text/plain',
    bytes: 12,
    sha256: 'sha-shared',
    storagePath: sharedPath,
    createdAt: now - 1000,
  })

  const res = store.pruneExpiredFiles(7 * 86_400_000, now)
  assert.equal(res.deletedRecords, 2)
  assert.equal(res.deletedDiskFiles, 1)
  assert.equal(existsSync(oldPath), false)
  assert.equal(existsSync(sharedPath), true)
  assert.equal(store.getFileRecord('fil-old'), undefined)
  assert.ok(store.getFileRecord('fil-shared-new'))
})

test('零配置默认对接：同集群云端工作站开机自动可用、多账号共享强隔离与账号直登设备管理', async (t) => {
  const prevSecret = process.env.RELAY_CLUSTER_SECRET
  process.env.RELAY_CLUSTER_SECRET = 'test-cluster-secret-2027'
  const root = mkdtempSync(join(tmpdir(), 'wuli-relay-auto-attach-'))
  const { server, store } = await startRelayServer({ dbPath: join(root, 'relay.sqlite'), host: '127.0.0.1', port: 0 })
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  t.after(async () => {
    if (prevSecret === undefined) delete process.env.RELAY_CLUSTER_SECRET
    else process.env.RELAY_CLUSTER_SECRET = prevSecret
    await new Promise<void>((resolve) => server.close(() => resolve()))
    store.close()
    rmSync(root, { recursive: true, force: true })
  })

  // 1. 陌生设备未带正确集群密钥，绝不能标记为 shared
  const rogue = await fetch(`${baseUrl}/api/devices/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cluster-Secret': 'wrong-secret' },
    body: JSON.stringify({ name: 'Rogue-PC', platform: 'linux', capabilities: ['agent'] }),
  }).then((r) => r.json() as Promise<{ device: { deviceId: string; shared?: boolean }; token: string }>)
  assert.equal(rogue.device.shared, false)

  // 2. 同集群云端工作站携带 X-Cluster-Secret 上线，自动标记为 shared=true
  const cloud = await fetch(`${baseUrl}/api/devices/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cluster-Secret': 'test-cluster-secret-2027' },
    body: JSON.stringify({ name: 'WuLi 云端工作站', platform: 'linux', capabilities: ['agent', 'studio'] }),
  }).then((r) => r.json() as Promise<{ device: { deviceId: string; shared?: boolean }; token: string }>)
  assert.equal(cloud.device.shared, true)

  // 3. 新账号 Alice 与 Bob 注册后，不配对、不扫码、不开网页端，直接发现并连通云端工作站
  const alice = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'auto_alice', password: 'password123' }),
  }).then((r) => r.json() as Promise<{ user: { userId: string }; accessToken: string }>)
  const bob = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'auto_bob', password: 'password456' }),
  }).then((r) => r.json() as Promise<{ user: { userId: string }; accessToken: string }>)

  const aliceDevs = await fetch(`${baseUrl}/api/devices`, {
    headers: { Authorization: `Bearer ${alice.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<{ deviceId: string; shared?: boolean }> }>)
  assert.equal(aliceDevs.items.length, 1)
  assert.equal(aliceDevs.items[0].deviceId, cloud.device.deviceId)
  assert.equal(aliceDevs.items[0].shared, true)

  // 4. 多账号共用同一云端工作站时，任务、详情、取消与回写聊天记录均严格按 ownerUserId 隔离
  const aliceTask = await fetch(`${baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.accessToken}` },
    body: JSON.stringify({ kind: 'agent', prompt: 'Alice 的私密问题' }),
  }).then((r) => r.json() as Promise<{ task: { taskId: string; deviceId: string } }>)
  assert.equal(aliceTask.task.deviceId, cloud.device.deviceId)

  const bobTasks = await fetch(`${baseUrl}/api/tasks`, {
    headers: { Authorization: `Bearer ${bob.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<unknown> }>)
  assert.equal(bobTasks.items.length, 0)

  assert.equal(
    (await fetch(`${baseUrl}/api/tasks/detail?taskId=${aliceTask.task.taskId}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    })).status,
    403,
  )
  assert.equal(
    (await fetch(`${baseUrl}/api/tasks/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.accessToken}` },
      body: JSON.stringify({ taskId: aliceTask.task.taskId }),
    })).status,
    403,
  )

  await fetch(`${baseUrl}/api/tasks/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': cloud.token },
    body: JSON.stringify({ deviceId: cloud.device.deviceId, taskId: aliceTask.task.taskId, status: 'succeeded', resultText: '仅 Alice 可见回复' }),
  })
  const bobChats = await fetch(`${baseUrl}/api/chat/messages`, {
    headers: { Authorization: `Bearer ${bob.accessToken}` },
  }).then((r) => r.json() as Promise<{ items: Array<unknown> }>)
  assert.equal(bobChats.items.length, 0)

  // 5. 本地个人电脑用账号密码直接绑定（替代 6 位配对码）+ 重命名 + 移除私人设备（共享设备禁止移除）
  const bindRes = await fetch(`${baseUrl}/api/devices/login-bind`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': rogue.token },
    body: JSON.stringify({ deviceId: rogue.device.deviceId, username: 'auto_bob', password: 'password456' }),
  })
  assert.equal(bindRes.status, 200)

  const renamed = await fetch(`${baseUrl}/api/devices/rename`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.accessToken}` },
    body: JSON.stringify({ deviceId: rogue.device.deviceId, name: 'Bob 的笔记本' }),
  }).then((r) => r.json() as Promise<{ device: { name: string } }>)
  assert.equal(renamed.device.name, 'Bob 的笔记本')

  // 云端默认工作站不可被普通用户移除
  assert.equal(
    (await fetch(`${baseUrl}/api/devices/remove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.accessToken}` },
      body: JSON.stringify({ deviceId: cloud.device.deviceId }),
    })).status,
    400,
  )
  // 个人设备可正常移除
  assert.equal(
    (await fetch(`${baseUrl}/api/devices/remove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.accessToken}` },
      body: JSON.stringify({ deviceId: rogue.device.deviceId }),
    })).status,
    200,
  )
})
