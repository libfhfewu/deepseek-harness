import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  generatePairCode,
  type RelayApproval,
  type RelayArtifact,
  type RelayDevice,
  type RelayTask,
  type RelayTaskEvent,
  type RelayTaskKind,
  type RelayTaskStatus,
} from './protocol.ts'

/** 判定设备在线的默认心跳超时（毫秒）。 */
export const DEVICE_ONLINE_TTL_MS = 35_000

/** 配对码有效期（10 分钟）。 */
const PAIR_CODE_TTL_MS = 10 * 60_000

function safeJsonObject(value: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(value ?? '{}')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function safeJsonArray<T>(value: unknown): T[] {
  try {
    const parsed = JSON.parse(String(value ?? '[]')) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

/**
 * 云端中继网关存储层：单文件 SQLite 持久化设备绑定、配对码、任务队列、事件流与审批状态。
 */
export class RelayStore {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS relay_devices (
        device_id TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        name TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'windows',
        capabilities TEXT NOT NULL DEFAULT '[]',
        last_seen_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS relay_pair_codes (
        code TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES relay_devices(device_id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS relay_tasks (
        task_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES relay_devices(device_id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'queued',
        result_text TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        artifacts TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_relay_tasks_device ON relay_tasks(device_id, status, created_at);
      CREATE TABLE IF NOT EXISTS relay_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES relay_tasks(task_id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        message TEXT NOT NULL,
        data TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_relay_events_task ON relay_events(task_id, seq);
      CREATE TABLE IF NOT EXISTS relay_approvals (
        approval_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES relay_tasks(task_id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS relay_client_tokens (
        client_token TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES relay_devices(device_id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_relay_client_device ON relay_client_tokens(device_id);
    `)
  }

  /** 注册或刷新桌面端设备，返回设备信息与专属令牌（仅在首次注册时签发）。 */
  registerDevice(input: {
    deviceId?: string
    name: string
    platform?: RelayDevice['platform']
    capabilities?: string[]
  }): { device: RelayDevice; token: string } {
    const now = Date.now()
    const deviceId = input.deviceId?.trim() || `dev-${randomUUID().slice(0, 8)}`
    const existing = this.db
      .prepare('SELECT token, created_at FROM relay_devices WHERE device_id = ?')
      .get(deviceId) as { token: string; created_at: number } | undefined
    const token = existing?.token ?? randomBytes(18).toString('hex')
    const createdAt = existing?.created_at ?? now
    const platform = input.platform ?? 'windows'
    const capabilities = Array.isArray(input.capabilities) ? input.capabilities.slice(0, 32) : []
    this.db
      .prepare(`
        INSERT INTO relay_devices (device_id, token, name, platform, capabilities, last_seen_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          name = excluded.name,
          platform = excluded.platform,
          capabilities = excluded.capabilities,
          last_seen_at = excluded.last_seen_at
      `)
      .run(deviceId, token, input.name.trim() || '我的电脑', platform, JSON.stringify(capabilities), now, createdAt)
    return {
      device: {
        deviceId,
        name: input.name.trim() || '我的电脑',
        platform,
        capabilities,
        online: true,
        lastSeenAt: now,
        createdAt,
      },
      token,
    }
  }

  /** 校验设备令牌并刷新心跳时间戳。 */
  heartbeat(deviceId: string, token: string): RelayDevice | undefined {
    const row = this.db
      .prepare('SELECT * FROM relay_devices WHERE device_id = ? AND token = ?')
      .get(deviceId, token) as Record<string, unknown> | undefined
    if (!row) return undefined
    const now = Date.now()
    this.db.prepare('UPDATE relay_devices SET last_seen_at = ? WHERE device_id = ?').run(now, deviceId)
    return this.toDevice({ ...row, last_seen_at: now })
  }

  /** 列出所有已注册设备及实时在线状态。 */
  listDevices(): RelayDevice[] {
    const rows = this.db
      .prepare('SELECT * FROM relay_devices ORDER BY last_seen_at DESC')
      .all() as Array<Record<string, unknown>>
    return rows.map((row) => this.toDevice(row))
  }

  /** 读取单台设备。 */
  getDevice(deviceId: string): RelayDevice | undefined {
    const row = this.db
      .prepare('SELECT * FROM relay_devices WHERE device_id = ?')
      .get(deviceId) as Record<string, unknown> | undefined
    return row ? this.toDevice(row) : undefined
  }

  /** 校验设备令牌是否匹配。 */
  verifyDeviceToken(deviceId: string, token: string): boolean {
    const row = this.db
      .prepare('SELECT 1 FROM relay_devices WHERE device_id = ? AND token = ?')
      .get(deviceId, token)
    return Boolean(row)
  }

  /** 为指定设备生成一次性 6 位配对码。 */
  createPairCode(deviceId: string, token: string): { code: string; expiresAt: number } | undefined {
    if (!this.verifyDeviceToken(deviceId, token)) return undefined
    const code = generatePairCode()
    const expiresAt = Date.now() + PAIR_CODE_TTL_MS
    this.db
      .prepare('INSERT OR REPLACE INTO relay_pair_codes (code, device_id, expires_at, used) VALUES (?, ?, ?, 0)')
      .run(code, deviceId, expiresAt)
    return { code, expiresAt }
  }

  /** 小程序端凭 6 位配对码绑定设备，并签发专属的 clientToken（仅能访问该设备）。 */
  claimPairCode(code: string): { device: RelayDevice; clientToken: string } | undefined {
    const row = this.db
      .prepare('SELECT * FROM relay_pair_codes WHERE code = ? AND used = 0')
      .get(code.trim()) as { code: string; device_id: string; expires_at: number } | undefined
    if (!row || row.expires_at < Date.now()) return undefined
    const device = this.getDevice(row.device_id)
    if (!device) return undefined
    const clientToken = `cli-${randomBytes(18).toString('hex')}`
    this.db.prepare('UPDATE relay_pair_codes SET used = 1 WHERE code = ?').run(row.code)
    this.db
      .prepare('INSERT INTO relay_client_tokens (client_token, device_id, created_at) VALUES (?, ?, ?)')
      .run(clientToken, device.deviceId, Date.now())
    return { device, clientToken }
  }

  /** 按客户端凭证查询其绑定的唯一设备 ID；无效时返回 undefined。 */
  resolveClientDeviceId(clientToken: string): string | undefined {
    const token = clientToken.trim()
    if (!token) return undefined
    const row = this.db
      .prepare('SELECT device_id FROM relay_client_tokens WHERE client_token = ?')
      .get(token) as { device_id: string } | undefined
    return row?.device_id
  }

  /** 吊销客户端绑定凭证（解绑时调用）。 */
  revokeClientToken(clientToken: string): boolean {
    const token = clientToken.trim()
    if (!token) return false
    const result = this.db.prepare('DELETE FROM relay_client_tokens WHERE client_token = ?').run(token)
    return Number(result.changes) > 0
  }

  /** 根据审批 ID 反查其所属任务 ID。 */
  getApprovalTaskId(approvalId: string): string | undefined {
    const row = this.db
      .prepare('SELECT task_id FROM relay_approvals WHERE approval_id = ?')
      .get(approvalId.trim()) as { task_id: string } | undefined
    return row?.task_id
  }

  /** 小程序下发新任务到指定设备。 */
  createTask(input: {
    deviceId: string
    kind: RelayTaskKind
    title?: string
    prompt: string
    payload?: Record<string, unknown>
  }): RelayTask {
    const now = Date.now()
    const taskId = `task-${randomUUID().slice(0, 12)}`
    const title = input.title?.trim() || input.prompt.trim().slice(0, 24) || input.kind
    this.db
      .prepare(`
        INSERT INTO relay_tasks (task_id, device_id, kind, title, prompt, payload, status, result_text, error, artifacts, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'queued', '', '', '[]', ?, ?)
      `)
      .run(taskId, input.deviceId, input.kind, title, input.prompt.trim(), JSON.stringify(input.payload ?? {}), now, now)
    this.appendEvent(taskId, 'status', '任务已进入队列，等待本机设备领取')
    return this.getTask(taskId)!
  }

  /** 设备拉取待执行的任务并标记为 dispatched。 */
  pullPendingTasks(deviceId: string, token: string, limit = 5): RelayTask[] {
    if (!this.verifyDeviceToken(deviceId, token)) return []
    const rows = this.db
      .prepare("SELECT * FROM relay_tasks WHERE device_id = ? AND status = 'queued' ORDER BY created_at ASC LIMIT ?")
      .all(deviceId, Math.min(Math.max(Math.trunc(limit), 1), 20)) as Array<Record<string, unknown>>
    const now = Date.now()
    const update = this.db.prepare("UPDATE relay_tasks SET status = 'dispatched', updated_at = ? WHERE task_id = ?")
    const tasks: RelayTask[] = []
    for (const row of rows) {
      const taskId = String(row.task_id)
      update.run(now, taskId)
      this.appendEvent(taskId, 'status', '本机设备已领取任务')
      tasks.push(this.getTask(taskId)!)
    }
    return tasks
  }

  /** 追加任务事件并同步更新任务状态。 */
  appendEvent(
    taskId: string,
    type: RelayTaskEvent['type'],
    message: string,
    data?: Record<string, unknown>,
  ): RelayTaskEvent {
    const seqRow = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM relay_events WHERE task_id = ?')
      .get(taskId) as { seq: number }
    const seq = Number(seqRow.seq) + 1
    const createdAt = Date.now()
    this.db
      .prepare('INSERT INTO relay_events (task_id, seq, type, message, data, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(taskId, seq, type, message, JSON.stringify(data ?? {}), createdAt)
    return { seq, type, message, data, createdAt }
  }

  /** 更新任务状态、结果、错误或产物列表。 */
  updateTask(
    taskId: string,
    patch: {
      status?: RelayTaskStatus
      resultText?: string
      error?: string
      artifact?: RelayArtifact
    },
  ): RelayTask | undefined {
    const current = this.getTask(taskId)
    if (!current) return undefined
    const artifacts = patch.artifact ? [...current.artifacts, patch.artifact] : current.artifacts
    this.db
      .prepare(`
        UPDATE relay_tasks
        SET status = ?, result_text = ?, error = ?, artifacts = ?, updated_at = ?
        WHERE task_id = ?
      `)
      .run(
        patch.status ?? current.status,
        patch.resultText ?? current.resultText,
        patch.error ?? current.error,
        JSON.stringify(artifacts),
        Date.now(),
        taskId,
      )
    return this.getTask(taskId)
  }

  /** 设备为敏感操作发起远程审批请求。 */
  requestApproval(taskId: string, title: string, detail: string): RelayApproval {
    const approval: RelayApproval = {
      approvalId: `apr-${randomUUID().slice(0, 10)}`,
      taskId,
      title: title.trim() || '请确认操作',
      detail: detail.trim(),
      status: 'pending',
      createdAt: Date.now(),
    }
    this.db
      .prepare('INSERT INTO relay_approvals (approval_id, task_id, title, detail, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(approval.approvalId, approval.taskId, approval.title, approval.detail, approval.status, approval.createdAt)
    this.updateTask(taskId, { status: 'waiting_approval' })
    this.appendEvent(taskId, 'approval_request', `等待远程审批：${approval.title}`, {
      approvalId: approval.approvalId,
      detail: approval.detail,
    })
    return approval
  }

  /** 小程序用户提交远程审批决策（允许 / 拒绝）。 */
  resolveApproval(approvalId: string, approved: boolean): RelayApproval | undefined {
    const row = this.db
      .prepare('SELECT * FROM relay_approvals WHERE approval_id = ?')
      .get(approvalId) as Record<string, unknown> | undefined
    if (!row || row.status !== 'pending') return undefined
    const status = approved ? 'approved' : 'rejected'
    const resolvedAt = Date.now()
    this.db
      .prepare('UPDATE relay_approvals SET status = ?, resolved_at = ? WHERE approval_id = ?')
      .run(status, resolvedAt, approvalId)
    const taskId = String(row.task_id)
    this.updateTask(taskId, { status: approved ? 'running' : 'canceled', error: approved ? '' : '用户拒绝了审批请求' })
    this.appendEvent(taskId, 'approval_response', approved ? '用户已批准继续执行' : '用户已拒绝该操作', {
      approvalId,
      approved,
    })
    return {
      approvalId,
      taskId,
      title: String(row.title),
      detail: String(row.detail),
      status,
      createdAt: Number(row.created_at),
      resolvedAt,
    }
  }

  /** 查询某条任务的所有审批记录。 */
  listApprovals(taskId: string): RelayApproval[] {
    const rows = this.db
      .prepare('SELECT * FROM relay_approvals WHERE task_id = ? ORDER BY created_at DESC')
      .all(taskId) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      approvalId: String(row.approval_id),
      taskId: String(row.task_id),
      title: String(row.title),
      detail: String(row.detail),
      status: String(row.status) as RelayApproval['status'],
      createdAt: Number(row.created_at),
      resolvedAt: row.resolved_at === null ? undefined : Number(row.resolved_at),
    }))
  }

  /** 读取单条任务（附带当前待处理审批）。 */
  getTask(taskId: string): RelayTask | undefined {
    const row = this.db
      .prepare('SELECT * FROM relay_tasks WHERE task_id = ?')
      .get(taskId) as Record<string, unknown> | undefined
    if (!row) return undefined
    const approvals = this.listApprovals(taskId)
    const pendingApproval = approvals.find((item) => item.status === 'pending')
    return {
      taskId: String(row.task_id),
      deviceId: String(row.device_id),
      kind: String(row.kind) as RelayTaskKind,
      title: String(row.title),
      prompt: String(row.prompt),
      payload: safeJsonObject(row.payload),
      status: String(row.status) as RelayTaskStatus,
      resultText: String(row.result_text),
      error: String(row.error),
      artifacts: safeJsonArray<RelayArtifact>(row.artifacts),
      pendingApproval,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }
  }

  /** 按更新时间倒序列出任务。 */
  listTasks(deviceId?: string, limit = 30): RelayTask[] {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
    const rows = deviceId
      ? (this.db
          .prepare('SELECT task_id FROM relay_tasks WHERE device_id = ? ORDER BY updated_at DESC LIMIT ?')
          .all(deviceId, safeLimit) as Array<{ task_id: string }>)
      : (this.db
          .prepare('SELECT task_id FROM relay_tasks ORDER BY updated_at DESC LIMIT ?')
          .all(safeLimit) as Array<{ task_id: string }>)
    return rows.map((row) => this.getTask(row.task_id)).filter((task): task is RelayTask => Boolean(task))
  }

  /** 查询任务的流式事件列表。 */
  listEvents(taskId: string, afterSeq = 0): RelayTaskEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM relay_events WHERE task_id = ? AND seq > ? ORDER BY seq ASC')
      .all(taskId, afterSeq) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      seq: Number(row.seq),
      type: String(row.type) as RelayTaskEvent['type'],
      message: String(row.message),
      data: safeJsonObject(row.data),
      createdAt: Number(row.created_at),
    }))
  }

  private toDevice(row: Record<string, unknown>): RelayDevice {
    const lastSeenAt = Number(row.last_seen_at)
    return {
      deviceId: String(row.device_id),
      name: String(row.name),
      platform: (String(row.platform) || 'windows') as RelayDevice['platform'],
      capabilities: safeJsonArray<string>(row.capabilities),
      online: Date.now() - lastSeenAt < DEVICE_ONLINE_TTL_MS,
      lastSeenAt,
      createdAt: Number(row.created_at),
    }
  }

  close(): void {
    this.db.close()
  }
}
