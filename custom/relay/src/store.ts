import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { encryptSecret, hashPassword, hashToken, maskSecret, verifyPassword } from './crypto.ts'
import {
  generatePairCode,
  sanitizeModelOptions,
  type RelayApproval,
  type RelayArtifact,
  type RelayConversation,
  type RelayDevice,
  type RelayModelOption,
  type RelayTask,
  type RelayTaskEvent,
  type RelayTaskKind,
  type RelayTaskStatus,
} from './protocol.ts'

/** 判定设备在线的默认心跳超时（毫秒）。 */
export const DEVICE_ONLINE_TTL_MS = 35_000

/** 统一账号角色（网页端 / 桌面端 / 小程序共用）。 */
export type RelayUserRole = 'admin' | 'user'

/** 对外安全用户视图（不含密码哈希）。 */
export interface RelayUserView {
  readonly userId: string
  readonly username: string
  readonly displayName: string
  readonly role: RelayUserRole
  readonly disabled: boolean
  /** 该用户独占的后端工作区地址；为空时由网关回退到默认上游。 */
  readonly upstreamUrl: string
  readonly createdAt: number
  readonly updatedAt: number
}

/** 校验用户绑定的上游地址（仅允许 http/https，禁止内嵌凭据）。 */
export function normalizeUpstreamUrl(raw?: string): string {
  const value = (raw ?? '').trim().replace(/\/+$/, '')
  if (!value) return ''
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('上游地址不是合法 URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('上游地址仅支持 http:// 或 https://')
  }
  if (parsed.username || parsed.password) {
    throw new Error('上游地址不允许包含用户名或密码')
  }
  return value
}

/** 配对码有效期（10 分钟）。 */
const PAIR_CODE_TTL_MS = 10 * 60_000

/** 跨端统一聊天消息记录（网页版 / 桌面端 / 小程序共享）。 */
export interface RelayChatMessage {
  readonly id: number
  readonly userId: string
  readonly deviceId: string
  readonly conversationId: string
  readonly source: 'mobile' | 'web' | 'desktop' | 'task'
  readonly role: 'user' | 'assistant' | 'system'
  readonly content: string
  readonly sessionId: string
  readonly externalId: string
  readonly createdAt: number
}

/** 中转文件元数据（用于拍照识图、微信文件上传与签名产物访问）。 */
export interface RelayFileRecord {
  readonly fileId: string
  readonly ownerUserId: string
  readonly deviceId: string
  readonly filename: string
  readonly mime: string
  readonly bytes: number
  readonly sha256: string
  readonly storagePath: string
  readonly createdAt: number
}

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
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS relay_devices (
        device_id TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        name TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'windows',
        capabilities TEXT NOT NULL DEFAULT '[]',
        models_json TEXT NOT NULL DEFAULT '[]',
        default_model_json TEXT NOT NULL DEFAULT '',
        last_seen_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS relay_users (
        user_id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        disabled INTEGER NOT NULL DEFAULT 0,
        upstream_url TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS relay_user_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES relay_users(user_id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS relay_user_secrets (
        user_id TEXT NOT NULL REFERENCES relay_users(user_id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        masked TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, provider)
      );

      CREATE TABLE IF NOT EXISTS relay_memories (
        device_id TEXT NOT NULL,
        topic_key TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'personal',
        content TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (device_id, topic_key)
      );

      CREATE TABLE IF NOT EXISTS relay_user_devices (
        user_id TEXT NOT NULL REFERENCES relay_users(user_id) ON DELETE CASCADE,
        device_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, device_id)
      );

      CREATE TABLE IF NOT EXISTS relay_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_type TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_relay_audit_actor ON relay_audit_logs(actor_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS relay_pair_codes (
        code TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES relay_devices(device_id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS relay_tasks (
        task_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES relay_devices(device_id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL DEFAULT 'default',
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
      CREATE TABLE IF NOT EXISTS relay_chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL DEFAULT '',
        device_id TEXT NOT NULL DEFAULT '',
        conversation_id TEXT NOT NULL DEFAULT 'default',
        source TEXT NOT NULL DEFAULT 'mobile',
        role TEXT NOT NULL DEFAULT 'user',
        content TEXT NOT NULL,
        session_id TEXT NOT NULL DEFAULT '',
        external_id TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_relay_chat_user ON relay_chat_messages(user_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_relay_chat_device ON relay_chat_messages(device_id, id DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_relay_chat_dedup ON relay_chat_messages(user_id, external_id) WHERE user_id != '' AND external_id != '';
      CREATE TABLE IF NOT EXISTS relay_conversations (
        conversation_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_relay_conv_user ON relay_conversations(user_id, pinned DESC, updated_at DESC);
      CREATE TABLE IF NOT EXISTS relay_files (
        file_id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL DEFAULT '',
        device_id TEXT NOT NULL DEFAULT '',
        filename TEXT NOT NULL,
        mime TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_relay_files_owner ON relay_files(owner_user_id, created_at DESC);
    `)
    this.migrateUsers()
    this.migrateExtensions()
  }

  /** 为旧版 relay.sqlite 平滑补齐模型清单、多话题字段。 */
  private migrateExtensions(): void {
    const addCol = (table: string, col: string, ddl: string) => {
      const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
      if (!cols.some((c) => c.name === col)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`)
      }
    }
    addCol('relay_devices', 'models_json', "models_json TEXT NOT NULL DEFAULT '[]'")
    addCol('relay_devices', 'default_model_json', "default_model_json TEXT NOT NULL DEFAULT ''")
    addCol('relay_devices', 'is_shared', 'is_shared INTEGER NOT NULL DEFAULT 0')
    addCol('relay_tasks', 'conversation_id', "conversation_id TEXT NOT NULL DEFAULT 'default'")
    addCol('relay_tasks', 'owner_user_id', "owner_user_id TEXT NOT NULL DEFAULT ''")
    addCol('relay_chat_messages', 'conversation_id', "conversation_id TEXT NOT NULL DEFAULT 'default'")
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_relay_tasks_conv ON relay_tasks(conversation_id, updated_at DESC)')
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_relay_tasks_owner ON relay_tasks(owner_user_id, updated_at DESC)')
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_relay_chat_conv ON relay_chat_messages(user_id, conversation_id, id DESC)')
  }

  /** 为旧版 relay.sqlite 平滑补齐多端统一账号字段，并确保已有库至少有一名管理员。 */
  private migrateUsers(): void {
    const columns = this.db.prepare('PRAGMA table_info(relay_users)').all() as Array<{ name: string }>
    const names = new Set(columns.map((c) => c.name))
    if (!names.has('role')) {
      this.db.exec("ALTER TABLE relay_users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'")
    }
    if (!names.has('disabled')) {
      this.db.exec('ALTER TABLE relay_users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0')
    }
    if (!names.has('upstream_url')) {
      this.db.exec("ALTER TABLE relay_users ADD COLUMN upstream_url TEXT NOT NULL DEFAULT ''")
    }
    if (!names.has('updated_at')) {
      this.db.exec('ALTER TABLE relay_users ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0')
    }
    this.db.exec('UPDATE relay_users SET updated_at = created_at WHERE updated_at = 0')
    const adminRow = this.db.prepare("SELECT user_id FROM relay_users WHERE role = 'admin' LIMIT 1").get()
    if (!adminRow && this.userCount() > 0) {
      this.db.exec(`
        UPDATE relay_users SET role = 'admin'
        WHERE user_id = (SELECT user_id FROM relay_users ORDER BY created_at ASC, rowid ASC LIMIT 1)
      `)
    }
  }

  private toUser(row: Record<string, unknown>): RelayUserView {
    const createdAt = Number(row.created_at)
    const rawUpdated = Number(row.updated_at ?? 0)
    return {
      userId: String(row.user_id),
      username: String(row.username),
      displayName: String(row.display_name),
      role: row.role === 'admin' ? 'admin' : 'user',
      disabled: Number(row.disabled ?? 0) === 1,
      upstreamUrl: String(row.upstream_url ?? ''),
      createdAt,
      updatedAt: rawUpdated > 0 ? rawUpdated : createdAt,
    }
  }

  /** 注册或刷新桌面端/云端工作站设备，返回设备信息与专属令牌（仅在首次注册时签发）。 */
  registerDevice(input: {
    deviceId?: string
    name: string
    platform?: RelayDevice['platform']
    capabilities?: string[]
    models?: RelayModelOption[]
    defaultModel?: RelayModelOption
    shared?: boolean
  }): { device: RelayDevice; token: string } {
    const now = Date.now()
    const deviceId = input.deviceId?.trim() || `dev-${randomUUID().slice(0, 8)}`
    const existing = this.db
      .prepare('SELECT token, created_at, is_shared FROM relay_devices WHERE device_id = ?')
      .get(deviceId) as { token: string; created_at: number; is_shared?: number } | undefined
    const token = existing?.token ?? randomBytes(18).toString('hex')
    const createdAt = existing?.created_at ?? now
    const platform = input.platform ?? 'windows'
    const capabilities = Array.isArray(input.capabilities) ? input.capabilities.slice(0, 32) : []
    const models = sanitizeModelOptions(input.models)
    const defaultModel = input.defaultModel ? sanitizeModelOptions([input.defaultModel])[0] : undefined
    const isShared = input.shared === true ? 1 : (input.shared === false ? 0 : Number(existing?.is_shared ?? 0))
    this.db
      .prepare(`
        INSERT INTO relay_devices (device_id, token, name, platform, capabilities, models_json, default_model_json, is_shared, last_seen_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          name = excluded.name,
          platform = excluded.platform,
          capabilities = excluded.capabilities,
          models_json = excluded.models_json,
          default_model_json = excluded.default_model_json,
          is_shared = excluded.is_shared,
          last_seen_at = excluded.last_seen_at
      `)
      .run(
        deviceId,
        token,
        input.name.trim() || '我的电脑',
        platform,
        JSON.stringify(capabilities),
        JSON.stringify(models),
        defaultModel ? JSON.stringify(defaultModel) : '',
        isShared,
        now,
        createdAt,
      )
    return {
      device: {
        deviceId,
        name: input.name.trim() || '我的电脑',
        platform,
        capabilities,
        models,
        defaultModel,
        shared: isShared === 1,
        online: true,
        lastSeenAt: now,
        createdAt,
      },
      token,
    }
  }

  /** 校验设备令牌并刷新心跳时间戳（可选更新能力列表、可用模型清单与集群共享标记，绝不含密钥）。 */
  heartbeat(
    deviceId: string,
    token: string,
    meta?: { capabilities?: string[]; models?: RelayModelOption[]; defaultModel?: RelayModelOption; shared?: boolean },
  ): RelayDevice | undefined {
    const row = this.db
      .prepare('SELECT * FROM relay_devices WHERE device_id = ? AND token = ?')
      .get(deviceId, token) as Record<string, unknown> | undefined
    if (!row) return undefined
    const now = Date.now()
    if (meta?.models !== undefined || meta?.capabilities !== undefined || meta?.defaultModel !== undefined || meta?.shared !== undefined) {
      const nextCaps = Array.isArray(meta.capabilities) ? meta.capabilities.slice(0, 32) : safeJsonArray<string>(row.capabilities)
      const nextModels = meta.models !== undefined ? sanitizeModelOptions(meta.models) : sanitizeModelOptions(safeJsonArray(row.models_json))
      const nextDefault = meta.defaultModel !== undefined
        ? (sanitizeModelOptions([meta.defaultModel])[0] ?? undefined)
        : (row.default_model_json ? sanitizeModelOptions([safeJsonObject(row.default_model_json)])[0] : undefined)
      const nextShared = meta.shared !== undefined ? (meta.shared ? 1 : 0) : Number(row.is_shared ?? 0)
      this.db
        .prepare('UPDATE relay_devices SET last_seen_at = ?, capabilities = ?, models_json = ?, default_model_json = ?, is_shared = ? WHERE device_id = ?')
        .run(now, JSON.stringify(nextCaps), JSON.stringify(nextModels), nextDefault ? JSON.stringify(nextDefault) : '', nextShared, deviceId)
      return this.toDevice({
        ...row,
        last_seen_at: now,
        capabilities: JSON.stringify(nextCaps),
        models_json: JSON.stringify(nextModels),
        default_model_json: nextDefault ? JSON.stringify(nextDefault) : '',
        is_shared: nextShared,
      })
    }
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
    ownerUserId?: string
    conversationId?: string
    kind: RelayTaskKind
    title?: string
    prompt: string
    payload?: Record<string, unknown>
  }): RelayTask {
    const now = Date.now()
    const taskId = `task-${randomUUID().slice(0, 12)}`
    const ownerUserId = input.ownerUserId?.trim() || ''
    const conversationId = input.conversationId?.trim() || 'default'
    const title = input.title?.trim() || input.prompt.trim().slice(0, 24) || input.kind
    this.db
      .prepare(`
        INSERT INTO relay_tasks (task_id, device_id, owner_user_id, conversation_id, kind, title, prompt, payload, status, result_text, error, artifacts, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', '', '', '[]', ?, ?)
      `)
      .run(taskId, input.deviceId, ownerUserId, conversationId, input.kind, title, input.prompt.trim(), JSON.stringify(input.payload ?? {}), now, now)
    this.appendEvent(taskId, 'status', '任务已进入队列，等待工作区领取')
    return this.getTask(taskId)!
  }

  /** 取消排队或执行中的任务。 */
  cancelTask(taskId: string): RelayTask | undefined {
    const current = this.getTask(taskId)
    if (!current) return undefined
    if (['succeeded', 'failed', 'canceled'].includes(current.status)) return current
    this.updateTask(taskId, { status: 'canceled', error: current.error || '已由用户取消' })
    this.appendEvent(taskId, 'status', '用户已取消该任务')
    return this.getTask(taskId)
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
      ownerUserId: String(row.owner_user_id ?? '') || undefined,
      conversationId: String(row.conversation_id ?? 'default') || 'default',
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

  /** 按更新时间倒序列出任务（支持按 ownerUserId 隔离共享云端工作站上的多用户任务）。 */
  listTasks(deviceId?: string, limit = 30, conversationId?: string, ownerUserId?: string): RelayTask[] {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
    const conv = conversationId?.trim()
    const where: string[] = []
    const params: Array<string | number> = []
    if (deviceId) {
      where.push('t.device_id = ?')
      params.push(deviceId)
    }
    if (conv) {
      where.push('t.conversation_id = ?')
      params.push(conv)
    }
    if (ownerUserId) {
      where.push(
        "(t.owner_user_id = ? OR (t.owner_user_id = '' AND (d.is_shared = 0 OR EXISTS (SELECT 1 FROM relay_user_devices ud WHERE ud.user_id = ? AND ud.device_id = t.device_id))))",
      )
      params.push(ownerUserId, ownerUserId)
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT t.task_id FROM relay_tasks t JOIN relay_devices d ON d.device_id = t.device_id ${clause} ORDER BY t.updated_at DESC LIMIT ?`)
      .all(...params, safeLimit) as Array<{ task_id: string }>
    return rows.map((row) => this.getTask(row.task_id)).filter((task): task is RelayTask => Boolean(task))
  }

  /** 按多台设备 ID 聚合查询任务（共享云端工作站严格按 ownerUserId 隔离不同账号）。 */
  listTasksForDevices(deviceIds: readonly string[], limit = 30, conversationId?: string, ownerUserId?: string): RelayTask[] {
    if (deviceIds.length === 0) return []
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
    const placeholders = deviceIds.map(() => '?').join(',')
    const conv = conversationId?.trim()
    const where: string[] = [`t.device_id IN (${placeholders})`]
    const params: Array<string | number> = [...deviceIds]
    if (conv) {
      where.push('t.conversation_id = ?')
      params.push(conv)
    }
    if (ownerUserId) {
      where.push(
        "(t.owner_user_id = ? OR (t.owner_user_id = '' AND (d.is_shared = 0 OR EXISTS (SELECT 1 FROM relay_user_devices ud WHERE ud.user_id = ? AND ud.device_id = t.device_id))))",
      )
      params.push(ownerUserId, ownerUserId)
    }
    const rows = this.db
      .prepare(`SELECT t.task_id FROM relay_tasks t JOIN relay_devices d ON d.device_id = t.device_id WHERE ${where.join(' AND ')} ORDER BY t.updated_at DESC LIMIT ?`)
      .all(...params, safeLimit) as Array<{ task_id: string }>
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
    const models = sanitizeModelOptions(safeJsonArray(row.models_json))
    const rawDefault = String(row.default_model_json ?? '').trim()
    const defaultModel = rawDefault ? sanitizeModelOptions([safeJsonObject(rawDefault)])[0] : undefined
    return {
      deviceId: String(row.device_id),
      name: String(row.name),
      platform: (String(row.platform) || 'windows') as RelayDevice['platform'],
      capabilities: safeJsonArray<string>(row.capabilities),
      models,
      defaultModel,
      shared: Number(row.is_shared ?? 0) === 1,
      online: Date.now() - lastSeenAt < DEVICE_ONLINE_TTL_MS,
      lastSeenAt,
      createdAt: Number(row.created_at),
    }
  }

  // ========== Phase 8: 跨端长期记忆同步（按 device_id 隔离） ==========

  upsertMemory(input: {
    deviceId: string
    topicKey: string
    category?: string
    content: string
    updatedAt?: number
  }): { deviceId: string; topicKey: string; category: string; content: string; deleted: boolean; updatedAt: number } {
    const updatedAt = input.updatedAt ?? Date.now()
    const category = (input.category ?? 'personal').trim() || 'personal'
    const topicKey = input.topicKey.trim()
    const content = input.content.trim()
    this.db
      .prepare(
        `INSERT INTO relay_memories (device_id, topic_key, category, content, deleted, updated_at)
         VALUES (?, ?, ?, ?, 0, ?)
         ON CONFLICT(device_id, topic_key) DO UPDATE SET
           category = excluded.category,
           content = excluded.content,
           deleted = 0,
           updated_at = excluded.updated_at`,
      )
      .run(input.deviceId, topicKey, category, content, updatedAt)
    return { deviceId: input.deviceId, topicKey, category, content, deleted: false, updatedAt }
  }

  deleteMemory(deviceId: string, topicKey: string): boolean {
    const info = this.db
      .prepare('UPDATE relay_memories SET deleted = 1, updated_at = ? WHERE device_id = ? AND topic_key = ?')
      .run(Date.now(), deviceId, topicKey)
    return Number(info.changes) > 0
  }

  listMemories(deviceId: string, includeDeleted = false): Array<{
    deviceId: string
    topicKey: string
    category: string
    content: string
    deleted: boolean
    updatedAt: number
  }> {
    const rows = includeDeleted
      ? (this.db
          .prepare('SELECT * FROM relay_memories WHERE device_id = ? ORDER BY updated_at DESC')
          .all(deviceId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM relay_memories WHERE device_id = ? AND deleted = 0 ORDER BY updated_at DESC')
          .all(deviceId) as Array<Record<string, unknown>>)
    return rows.map((row) => ({
      deviceId: String(row.device_id),
      topicKey: String(row.topic_key),
      category: String(row.category),
      content: String(row.content),
      deleted: Number(row.deleted) === 1,
      updatedAt: Number(row.updated_at),
    }))
  }

  // ========== Phase 10: 多用户账号体系与 BYOK 加密密钥（网页/桌面/小程序统一账号源） ==========

  /** 当前已注册用户总数。 */
  userCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS total FROM relay_users').get() as { total: number }
    return Number(row.total) || 0
  }

  /** 列出全部用户（按注册时间升序）。 */
  listUsers(): RelayUserView[] {
    const rows = this.db
      .prepare(
        'SELECT user_id, username, display_name, role, disabled, upstream_url, created_at, updated_at FROM relay_users ORDER BY created_at ASC, rowid ASC',
      )
      .all() as Array<Record<string, unknown>>
    return rows.map((row) => this.toUser(row))
  }

  /** 按用户 ID 读取安全用户视图。 */
  getUser(userId: string): RelayUserView | undefined {
    const row = this.db
      .prepare(
        'SELECT user_id, username, display_name, role, disabled, upstream_url, created_at, updated_at FROM relay_users WHERE user_id = ?',
      )
      .get(userId) as Record<string, unknown> | undefined
    return row ? this.toUser(row) : undefined
  }

  /** 注册新用户；首位用户自动赋予 `admin` 角色。 */
  registerUser(
    username: string,
    password: string,
    displayName?: string,
    opts?: { role?: RelayUserRole; upstreamUrl?: string; createSession?: boolean; ttlMs?: number },
  ): {
    user: RelayUserView
    accessToken: string
  } {
    const normalized = username.trim().toLowerCase()
    if (!/^[a-z0-9_.-]{3,32}$/.test(normalized)) {
      throw new Error('用户名仅支持 3–32 位字母、数字、点、下划线或连字符')
    }
    const existing = this.db.prepare('SELECT user_id FROM relay_users WHERE username = ?').get(normalized)
    if (existing) throw new Error('用户名已被注册')
    const userId = `usr-${randomUUID().slice(0, 12)}`
    const now = Date.now()
    const name = displayName?.trim().slice(0, 40) || normalized
    const passwordHash = hashPassword(password)
    const upstreamUrl = normalizeUpstreamUrl(opts?.upstreamUrl)
    const isFirst = this.userCount() === 0
    const role: RelayUserRole = isFirst ? 'admin' : opts?.role === 'admin' ? 'admin' : 'user'
    this.db
      .prepare(
        `INSERT INTO relay_users (user_id, username, display_name, password_hash, role, disabled, upstream_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(userId, normalized, name, passwordHash, role, upstreamUrl, now, now)
    const user = this.getUser(userId)!
    const accessToken = opts?.createSession === false ? '' : this.createUserSession(userId, opts?.ttlMs)
    return { user, accessToken }
  }

  /** 更新用户信息；禁用或修改密码时会立即吊销该用户在全端的全部会话。 */
  updateUser(
    userId: string,
    patch: {
      displayName?: string
      disabled?: boolean
      upstreamUrl?: string
      password?: string
      role?: RelayUserRole
    },
  ): RelayUserView | undefined {
    const current = this.getUser(userId)
    if (!current) return undefined
    const nextDisplay = patch.displayName !== undefined ? (patch.displayName.trim().slice(0, 40) || current.username) : current.displayName
    const nextDisabled = patch.disabled !== undefined ? patch.disabled : current.disabled
    const nextUpstream = patch.upstreamUrl !== undefined ? normalizeUpstreamUrl(patch.upstreamUrl) : current.upstreamUrl
    const nextRole: RelayUserRole = patch.role ?? current.role
    const now = Date.now()
    this.db
      .prepare('UPDATE relay_users SET display_name = ?, role = ?, disabled = ?, upstream_url = ?, updated_at = ? WHERE user_id = ?')
      .run(nextDisplay, nextRole, nextDisabled ? 1 : 0, nextUpstream, now, userId)
    if (patch.password !== undefined && patch.password.length > 0) {
      const hash = hashPassword(patch.password)
      this.db.prepare('UPDATE relay_users SET password_hash = ?, updated_at = ? WHERE user_id = ?').run(hash, now, userId)
      this.revokeAllUserSessions(userId)
    }
    if (nextDisabled) this.revokeAllUserSessions(userId)
    return this.getUser(userId)
  }

  /** 校验账号密码并签发会话令牌（被禁用账号拒绝登录）。 */
  loginUser(
    username: string,
    password: string,
    ttlMs = 30 * 86_400_000,
  ): {
    user: RelayUserView
    accessToken: string
    expiresAt: number
  } | undefined {
    const normalized = username.trim().toLowerCase()
    if (!normalized || !password) return undefined
    const row = this.db
      .prepare('SELECT * FROM relay_users WHERE username = ?')
      .get(normalized) as Record<string, unknown> | undefined
    if (!row || Number(row.disabled ?? 0) === 1 || !verifyPassword(password, String(row.password_hash))) {
      return undefined
    }
    const user = this.toUser(row)
    const expiresAt = Date.now() + ttlMs
    const accessToken = this.createUserSession(user.userId, ttlMs)
    return { user, accessToken, expiresAt }
  }

  private createUserSession(userId: string, ttlMs = 30 * 86_400_000): string {
    const raw = `wlt_${randomBytes(24).toString('base64url')}`
    const now = Date.now()
    const expiresAt = now + ttlMs
    this.db
      .prepare('INSERT INTO relay_user_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(raw), userId, expiresAt, now)
    return raw
  }

  /** 根据明文令牌解析未过期且未禁用的用户（过期或禁用会自动清理会话）。 */
  resolveUserByToken(token: string): RelayUserView | undefined {
    if (!token) return undefined
    const row = this.db
      .prepare(
        `SELECT u.user_id, u.username, u.display_name, u.role, u.disabled, u.upstream_url, u.created_at, u.updated_at, s.expires_at
         FROM relay_user_sessions s
         JOIN relay_users u ON u.user_id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(hashToken(token)) as Record<string, unknown> | undefined
    if (!row) return undefined
    if (Number(row.expires_at) < Date.now() || Number(row.disabled ?? 0) === 1) {
      this.revokeUserSession(token)
      return undefined
    }
    return this.toUser(row)
  }

  /** 吊销单条会话令牌。 */
  revokeUserSession(token: string): void {
    if (!token) return
    this.db.prepare('DELETE FROM relay_user_sessions WHERE token_hash = ?').run(hashToken(token))
  }

  /** 吊销指定用户在网页端、桌面端与小程序的全部活跃会话。 */
  revokeAllUserSessions(userId: string): void {
    this.db.prepare('DELETE FROM relay_user_sessions WHERE user_id = ?').run(userId)
  }

  setUserSecret(userId: string, provider: string, secretValue: string, masterKey: string): { provider: string; masked: string; updatedAt: number } {
    const cleanProvider = provider.trim().toLowerCase()
    const cleanValue = secretValue.trim()
    if (!cleanProvider || !cleanValue) throw new Error('provider 与 apiKey 不能为空')
    const ciphertext = encryptSecret(cleanValue, masterKey)
    const masked = maskSecret(cleanValue)
    const updatedAt = Date.now()
    this.db
      .prepare(
        `INSERT INTO relay_user_secrets (user_id, provider, ciphertext, masked, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, provider) DO UPDATE SET
           ciphertext = excluded.ciphertext,
           masked = excluded.masked,
           updated_at = excluded.updated_at`,
      )
      .run(userId, cleanProvider, ciphertext, masked, updatedAt)
    return { provider: cleanProvider, masked, updatedAt }
  }

  listUserSecrets(userId: string): Array<{ provider: string; masked: string; updatedAt: number }> {
    const rows = this.db
      .prepare('SELECT provider, masked, updated_at FROM relay_user_secrets WHERE user_id = ? ORDER BY provider ASC')
      .all(userId) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      provider: String(row.provider),
      masked: String(row.masked),
      updatedAt: Number(row.updated_at),
    }))
  }

  deleteUserSecret(userId: string, provider: string): boolean {
    const info = this.db
      .prepare('DELETE FROM relay_user_secrets WHERE user_id = ? AND provider = ?')
      .run(userId, provider.trim().toLowerCase())
    return Number(info.changes) > 0
  }

  bindDeviceToUser(userId: string, deviceId: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO relay_user_devices (user_id, device_id, created_at) VALUES (?, ?, ?)')
      .run(userId, deviceId, Date.now())
  }

  /** 按用户名将设备自动归属给对应账号（不存在时返回 undefined）。 */
  bindDeviceToUsername(username: string, deviceId: string): RelayUserView | undefined {
    const normalized = username.trim().toLowerCase()
    if (!normalized) return undefined
    const row = this.db
      .prepare('SELECT user_id, username, display_name, role, disabled, upstream_url, created_at, updated_at FROM relay_users WHERE username = ?')
      .get(normalized) as Record<string, unknown> | undefined
    if (!row || Number(row.disabled ?? 0) === 1) return undefined
    const user = this.toUser(row)
    this.bindDeviceToUser(user.userId, deviceId)
    return user
  }

  /** 判定指定用户是否拥有目标设备。 */
  userOwnsDevice(userId: string, deviceId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 FROM relay_user_devices WHERE user_id = ? AND device_id = ?')
      .get(userId, deviceId)
    return Boolean(row)
  }

  /** 查询绑定了某台设备的所有用户 ID。 */
  getDeviceOwnerUserIds(deviceId: string): string[] {
    const rows = this.db
      .prepare('SELECT user_id FROM relay_user_devices WHERE device_id = ? ORDER BY created_at ASC')
      .all(deviceId) as Array<{ user_id: string }>
    return rows.map((r) => String(r.user_id))
  }

  listUserDevices(userId: string): RelayDevice[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d.* FROM relay_devices d
         LEFT JOIN relay_user_devices ud ON ud.device_id = d.device_id AND ud.user_id = ?
         WHERE ud.user_id IS NOT NULL OR d.is_shared = 1
         ORDER BY d.is_shared ASC, d.last_seen_at DESC`,
      )
      .all(userId) as Array<Record<string, unknown>>
    return rows.map((row) => this.toDevice(row))
  }

  /** 用户重命名自己名下的设备（管理员也可重命名云端共享工作站）。 */
  renameUserDevice(userId: string, deviceId: string, nextName: string): RelayDevice | undefined {
    const clean = nextName.trim().slice(0, 40)
    if (!clean) return undefined
    const dev = this.getDevice(deviceId)
    if (!dev) return undefined
    const user = this.getUser(userId)
    const canRename = this.userOwnsDevice(userId, deviceId) || (dev.shared === true && user?.role === 'admin')
    if (!canRename) return undefined
    this.db.prepare('UPDATE relay_devices SET name = ? WHERE device_id = ?').run(clean, deviceId)
    return this.getDevice(deviceId)
  }

  /** 用户解绑并移除自己名下的个人设备（同集群默认共享工作站不可删除）。 */
  removeUserDevice(userId: string, deviceId: string): { ok: boolean; error?: string } {
    const dev = this.getDevice(deviceId)
    if (!dev) return { ok: false, error: '设备不存在' }
    if (dev.shared) return { ok: false, error: '默认云端工作站不可移除' }
    if (!this.userOwnsDevice(userId, deviceId)) return { ok: false, error: '无权移除该设备' }
    this.db.prepare('DELETE FROM relay_user_devices WHERE user_id = ? AND device_id = ?').run(userId, deviceId)
    const remaining = this.getDeviceOwnerUserIds(deviceId)
    if (remaining.length === 0) {
      this.db.prepare('DELETE FROM relay_devices WHERE device_id = ? AND is_shared = 0').run(deviceId)
    }
    return { ok: true }
  }

  private toChatMessage(row: Record<string, unknown>): RelayChatMessage {
    return {
      id: Number(row.id),
      userId: String(row.user_id),
      deviceId: String(row.device_id),
      conversationId: String(row.conversation_id ?? 'default') || 'default',
      source: (String(row.source) || 'mobile') as RelayChatMessage['source'],
      role: (String(row.role) || 'user') as RelayChatMessage['role'],
      content: String(row.content),
      sessionId: String(row.session_id),
      externalId: String(row.external_id),
      createdAt: Number(row.created_at),
    }
  }

  /** 写入跨端统一聊天记录（按 userId + externalId 自动去重）。 */
  appendChatMessage(input: {
    userId?: string
    deviceId?: string
    conversationId?: string
    source: RelayChatMessage['source']
    role: RelayChatMessage['role']
    content: string
    sessionId?: string
    externalId?: string
    createdAt?: number
  }): RelayChatMessage {
    const userId = (input.userId ?? '').trim()
    const deviceId = (input.deviceId ?? '').trim()
    const conversationId = (input.conversationId ?? 'default').trim() || 'default'
    const externalId = (input.externalId ?? '').trim()
    const content = input.content.trim()
    if (!content) throw new Error('消息内容不能为空')
    if (userId && externalId) {
      const existing = this.db
        .prepare('SELECT * FROM relay_chat_messages WHERE user_id = ? AND external_id = ?')
        .get(userId, externalId) as Record<string, unknown> | undefined
      if (existing) return this.toChatMessage(existing)
    }
    const createdAt = input.createdAt ?? Date.now()
    const result = this.db
      .prepare(
        `INSERT INTO relay_chat_messages (user_id, device_id, conversation_id, source, role, content, session_id, external_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(userId, deviceId, conversationId, input.source, input.role, content.slice(0, 8000), (input.sessionId ?? '').trim(), externalId, createdAt)
    if (userId) {
      this.db
        .prepare('UPDATE relay_conversations SET updated_at = ? WHERE conversation_id = ? AND user_id = ?')
        .run(createdAt, conversationId, userId)
    }
    const row = this.db
      .prepare('SELECT * FROM relay_chat_messages WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as Record<string, unknown>
    return this.toChatMessage(row)
  }

  /** 按账号或设备查询跨端聊天记录（按时间正序返回最新 limit 条）。 */
  listChatMessages(opts: { userId?: string; deviceId?: string; conversationId?: string; limit?: number; afterId?: number }): RelayChatMessage[] {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(opts.limit ?? 60)))
    const afterId = Math.max(0, Math.trunc(opts.afterId ?? 0))
    const conv = opts.conversationId?.trim()
    if (opts.userId) {
      if (conv) {
        const rows = afterId > 0
          ? (this.db
              .prepare('SELECT * FROM relay_chat_messages WHERE user_id = ? AND conversation_id = ? AND id > ? ORDER BY id ASC LIMIT ?')
              .all(opts.userId, conv, afterId, safeLimit) as Array<Record<string, unknown>>)
          : (this.db
              .prepare('SELECT * FROM (SELECT * FROM relay_chat_messages WHERE user_id = ? AND conversation_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC')
              .all(opts.userId, conv, safeLimit) as Array<Record<string, unknown>>)
        return rows.map((r) => this.toChatMessage(r))
      }
      const rows = afterId > 0
        ? (this.db
            .prepare('SELECT * FROM relay_chat_messages WHERE user_id = ? AND id > ? ORDER BY id ASC LIMIT ?')
            .all(opts.userId, afterId, safeLimit) as Array<Record<string, unknown>>)
        : (this.db
            .prepare('SELECT * FROM (SELECT * FROM relay_chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC')
            .all(opts.userId, safeLimit) as Array<Record<string, unknown>>)
      return rows.map((r) => this.toChatMessage(r))
    }
    if (opts.deviceId) {
      if (conv) {
        const rows = afterId > 0
          ? (this.db
              .prepare('SELECT * FROM relay_chat_messages WHERE device_id = ? AND conversation_id = ? AND id > ? ORDER BY id ASC LIMIT ?')
              .all(opts.deviceId, conv, afterId, safeLimit) as Array<Record<string, unknown>>)
          : (this.db
              .prepare('SELECT * FROM (SELECT * FROM relay_chat_messages WHERE device_id = ? AND conversation_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC')
              .all(opts.deviceId, conv, safeLimit) as Array<Record<string, unknown>>)
        return rows.map((r) => this.toChatMessage(r))
      }
      const rows = afterId > 0
        ? (this.db
            .prepare('SELECT * FROM relay_chat_messages WHERE device_id = ? AND id > ? ORDER BY id ASC LIMIT ?')
            .all(opts.deviceId, afterId, safeLimit) as Array<Record<string, unknown>>)
        : (this.db
            .prepare('SELECT * FROM (SELECT * FROM relay_chat_messages WHERE device_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC')
            .all(opts.deviceId, safeLimit) as Array<Record<string, unknown>>)
      return rows.map((r) => this.toChatMessage(r))
    }
    return []
  }

  // ========== 多话题管理 ==========

  ensureDefaultConversation(userId: string): RelayConversation {
    const existing = this.db
      .prepare('SELECT * FROM relay_conversations WHERE conversation_id = ? AND user_id = ?')
      .get('default', userId) as Record<string, unknown> | undefined
    if (existing) {
      return {
        conversationId: String(existing.conversation_id),
        userId: String(existing.user_id),
        title: String(existing.title),
        pinned: Number(existing.pinned) === 1,
        createdAt: Number(existing.created_at),
        updatedAt: Number(existing.updated_at),
      }
    }
    const now = Date.now()
    // 使用用户专属默认ID或在旧记录上统一用 'default'
    this.db
      .prepare('INSERT OR IGNORE INTO relay_conversations (conversation_id, user_id, title, pinned, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)')
      .run('default', userId, '默认对话', now, now)
    return { conversationId: 'default', userId, title: '默认对话', pinned: false, createdAt: now, updatedAt: now }
  }

  listConversations(userId: string): RelayConversation[] {
    const rows = this.db
      .prepare('SELECT * FROM relay_conversations WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC')
      .all(userId) as Array<Record<string, unknown>>
    const mapped = rows.map((r) => ({
      conversationId: String(r.conversation_id),
      userId: String(r.user_id),
      title: String(r.title),
      pinned: Number(r.pinned) === 1,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }))
    if (!mapped.some((c) => c.conversationId === 'default')) {
      return [{ conversationId: 'default', userId, title: '默认对话', pinned: false, createdAt: Date.now(), updatedAt: Date.now() }, ...mapped]
    }
    return mapped
  }

  createConversation(userId: string, title?: string): RelayConversation {
    const now = Date.now()
    const conversationId = `conv-${randomUUID().slice(0, 10)}`
    const cleanTitle = (title ?? '').trim().slice(0, 40) || '新话题'
    this.db
      .prepare('INSERT INTO relay_conversations (conversation_id, user_id, title, pinned, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)')
      .run(conversationId, userId, cleanTitle, now, now)
    return { conversationId, userId, title: cleanTitle, pinned: false, createdAt: now, updatedAt: now }
  }

  updateConversation(userId: string, conversationId: string, patch: { title?: string; pinned?: boolean }): RelayConversation | undefined {
    const row = this.db
      .prepare('SELECT * FROM relay_conversations WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, userId) as Record<string, unknown> | undefined
    if (!row) return undefined
    const title = patch.title !== undefined ? (patch.title.trim().slice(0, 40) || String(row.title)) : String(row.title)
    const pinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : Number(row.pinned)
    const updatedAt = Date.now()
    this.db
      .prepare('UPDATE relay_conversations SET title = ?, pinned = ?, updated_at = ? WHERE conversation_id = ? AND user_id = ?')
      .run(title, pinned, updatedAt, conversationId, userId)
    return {
      conversationId,
      userId,
      title,
      pinned: pinned === 1,
      createdAt: Number(row.created_at),
      updatedAt,
    }
  }

  deleteConversation(userId: string, conversationId: string): boolean {
    if (conversationId === 'default') return false
    const devices = this.listUserDevices(userId).map((d) => d.deviceId)
    this.db.prepare('DELETE FROM relay_chat_messages WHERE user_id = ? AND conversation_id = ?').run(userId, conversationId)
    if (devices.length > 0) {
      const ph = devices.map(() => '?').join(',')
      this.db.prepare(`DELETE FROM relay_tasks WHERE conversation_id = ? AND device_id IN (${ph})`).run(conversationId, ...devices)
    }
    const res = this.db.prepare('DELETE FROM relay_conversations WHERE conversation_id = ? AND user_id = ?').run(conversationId, userId)
    return Number(res.changes) > 0
  }

  // ========== 账号安全：修改密码（自动吊销全端会话） ==========

  changeUserPassword(userId: string, oldPassword: string, newPassword: string): boolean {
    const row = this.db
      .prepare('SELECT password_hash, disabled FROM relay_users WHERE user_id = ?')
      .get(userId) as { password_hash: string; disabled: number } | undefined
    if (!row || Number(row.disabled) === 1) return false
    if (!verifyPassword(oldPassword, String(row.password_hash))) return false
    const nextHash = hashPassword(newPassword)
    this.db.prepare('UPDATE relay_users SET password_hash = ?, updated_at = ? WHERE user_id = ?').run(nextHash, Date.now(), userId)
    this.revokeAllUserSessions(userId)
    return true
  }

  // ========== 每日简报统计 ==========

  getUserBriefing(userId: string): {
    devicesTotal: number
    devicesOnline: number
    conversationsCount: number
    tasksToday: number
    tasksWeek: number
    succeededWeek: number
    failedWeek: number
    memoriesCount: number
    byKind: Record<string, number>
  } {
    const devices = this.listUserDevices(userId)
    const deviceIds = devices.map((d) => d.deviceId)
    const dayAgo = Date.now() - 86_400_000
    const weekAgo = Date.now() - 7 * 86_400_000
    let tasksToday = 0
    let tasksWeek = 0
    let succeededWeek = 0
    let failedWeek = 0
    let memoriesCount = 0
    const byKind: Record<string, number> = {}
    if (deviceIds.length > 0) {
      const ph = deviceIds.map(() => '?').join(',')
      const rows = this.db
        .prepare(
          `SELECT t.kind, t.status, t.created_at FROM relay_tasks t
           JOIN relay_devices d ON d.device_id = t.device_id
           WHERE t.device_id IN (${ph}) AND t.created_at >= ?
             AND (t.owner_user_id = ? OR (t.owner_user_id = '' AND (d.is_shared = 0 OR EXISTS (SELECT 1 FROM relay_user_devices ud WHERE ud.user_id = ? AND ud.device_id = t.device_id))))`,
        )
        .all(...deviceIds, weekAgo, userId, userId) as Array<{ kind: string; status: string; created_at: number }>
      for (const r of rows) {
        tasksWeek += 1
        if (Number(r.created_at) >= dayAgo) tasksToday += 1
        if (r.status === 'succeeded') succeededWeek += 1
        if (r.status === 'failed') failedWeek += 1
        byKind[r.kind] = (byKind[r.kind] ?? 0) + 1
      }
      const memRow = this.db
        .prepare(`SELECT COUNT(*) AS c FROM relay_memories WHERE device_id IN (${ph}) AND deleted = 0`)
        .get(...deviceIds) as { c: number }
      memoriesCount = Number(memRow.c) || 0
    }
    const convCount = this.listConversations(userId).length
    return {
      devicesTotal: devices.length,
      devicesOnline: devices.filter((d) => d.online).length,
      conversationsCount: convCount,
      tasksToday,
      tasksWeek,
      succeededWeek,
      failedWeek,
      memoriesCount,
      byKind,
    }
  }

  // ========== 中转文件元信息（配合 HMAC 短时签名 URL） ==========

  saveFileRecord(record: RelayFileRecord): void {
    this.db
      .prepare(
        `INSERT INTO relay_files (file_id, owner_user_id, device_id, filename, mime, bytes, sha256, storage_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.fileId,
        record.ownerUserId,
        record.deviceId,
        record.filename,
        record.mime,
        record.bytes,
        record.sha256,
        record.storagePath,
        record.createdAt,
      )
  }

  getFileRecord(fileId: string): RelayFileRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM relay_files WHERE file_id = ?')
      .get(fileId) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      fileId: String(row.file_id),
      ownerUserId: String(row.owner_user_id),
      deviceId: String(row.device_id),
      filename: String(row.filename),
      mime: String(row.mime),
      bytes: Number(row.bytes),
      sha256: String(row.sha256),
      storagePath: String(row.storage_path),
      createdAt: Number(row.created_at),
    }
  }

  /**
   * 清理超过保留期的中转文件记录，仅在磁盘文件无其他记录引用时安全删除，防止磁盘写满。
   * @param maxAgeMs 最长保留毫秒数（默认 7 天）
   * @param nowMs 可选参考当前时间（便于单元测试）
   */
  pruneExpiredFiles(maxAgeMs = 7 * 86_400_000, nowMs = Date.now()): { deletedRecords: number; deletedDiskFiles: number } {
    const cutoff = nowMs - Math.max(1000, Math.trunc(maxAgeMs))
    const expired = this.db
      .prepare('SELECT file_id, storage_path FROM relay_files WHERE created_at < ?')
      .all(cutoff) as Array<{ file_id: string; storage_path: string }>
    if (expired.length === 0) return { deletedRecords: 0, deletedDiskFiles: 0 }
    const candidatePaths = new Set<string>()
    for (const row of expired) {
      this.db.prepare('DELETE FROM relay_files WHERE file_id = ?').run(row.file_id)
      if (row.storage_path) candidatePaths.add(String(row.storage_path))
    }
    let deletedDiskFiles = 0
    for (const filePath of candidatePaths) {
      const ref = this.db
        .prepare('SELECT COUNT(*) AS c FROM relay_files WHERE storage_path = ?')
        .get(filePath) as { c: number }
      if (Number(ref.c) === 0 && existsSync(filePath)) {
        try {
          unlinkSync(filePath)
          deletedDiskFiles += 1
        } catch {
          // 忽略已被并发清理的磁盘文件
        }
      }
    }
    return { deletedRecords: expired.length, deletedDiskFiles }
  }

  logAudit(entry: { actorType: string; actorId: string; action: string; target?: string; detail?: string }): void {
    this.db
      .prepare(
        'INSERT INTO relay_audit_logs (actor_type, actor_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(entry.actorType, entry.actorId, entry.action, entry.target ?? '', (entry.detail ?? '').slice(0, 240), Date.now())
  }

  listAuditLogs(actorId: string, limit = 50): Array<{
    id: number
    actorType: string
    actorId: string
    action: string
    target: string
    detail: string
    createdAt: number
  }> {
    const safeLimit = Math.max(1, Math.min(200, limit))
    const rows = this.db
      .prepare('SELECT * FROM relay_audit_logs WHERE actor_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(actorId, safeLimit) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      id: Number(row.id),
      actorType: String(row.actor_type),
      actorId: String(row.actor_id),
      action: String(row.action),
      target: String(row.target),
      detail: String(row.detail),
      createdAt: Number(row.created_at),
    }))
  }

  close(): void {
    this.db.close()
  }
}
