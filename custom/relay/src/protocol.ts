/**
 * 跨端联动（小程序/App ↔ 云端 Relay ↔ 本地 DSH Bridge）共享信令协议。
 *
 * 所有状态流转均基于明确的 JSON 结构：
 * - device: 本机桌面端/网页版 Bridge 注册、能力声明与可用模型清单（绝不包含 API Key）
 * - conversation: 账号级多话题会话
 * - task: 小程序下发任务，Relay 路由给在线设备（离线暂存队列），设备回传流式进度、审批、Diff 与签名产物
 */

/** 支持的跨端任务类型。 */
export type RelayTaskKind =
  | 'agent'
  | 'kb_search'
  | 'kb_upload'
  | 'canvas_create'
  | 'canvas_render'
  | 'image_gen'
  | 'video_gen'
  | 'speech'
  | 'briefing'

/** 任务生命周期状态。 */
export type RelayTaskStatus =
  | 'queued'
  | 'dispatched'
  | 'running'
  | 'waiting_approval'
  | 'succeeded'
  | 'failed'
  | 'canceled'

/** 设备上报的可用模型元数据（严格不含任何密钥字段）。 */
export interface RelayModelOption {
  provider: string
  model: string
  label?: string
}

/** 设备在线信息与能力声明。 */
export interface RelayDevice {
  deviceId: string
  name: string
  platform: 'windows' | 'macos' | 'linux' | 'web'
  capabilities: string[]
  models?: RelayModelOption[]
  defaultModel?: RelayModelOption
  /** 是否为同集群默认自动对接的云端工作站（登录后无需任何配对操作即可使用）。 */
  shared?: boolean
  online: boolean
  lastSeenAt: number
  createdAt: number
}

/** 账号级多话题会话。 */
export interface RelayConversation {
  conversationId: string
  userId: string
  title: string
  pinned: boolean
  createdAt: number
  updatedAt: number
}

/** 任务执行过程中的一条流式事件。 */
export interface RelayTaskEvent {
  seq: number
  type: 'status' | 'log' | 'progress' | 'approval_request' | 'approval_response' | 'artifact' | 'error'
  message: string
  data?: Record<string, unknown>
  createdAt: number
}

/** 远程审批请求（例如高危命令、文件删除或付费生成确认）。 */
export interface RelayApproval {
  approvalId: string
  taskId: string
  title: string
  detail: string
  status: 'pending' | 'approved' | 'rejected'
  createdAt: number
  resolvedAt?: number
}

/** 任务回传的产物元数据。 */
export interface RelayArtifact {
  kind: 'video' | 'image' | 'audio' | 'document'
  title: string
  url: string
  assetId?: string
  fileId?: string
  mime?: string
  bytes?: number
}

/** 一条完整的跨端任务记录。 */
export interface RelayTask {
  taskId: string
  deviceId: string
  /** 发起任务的账号 ID（用于共享云端工作站上的多账号任务强隔离）。 */
  ownerUserId?: string
  conversationId: string
  kind: RelayTaskKind
  title: string
  prompt: string
  payload: Record<string, unknown>
  status: RelayTaskStatus
  resultText: string
  error: string
  artifacts: RelayArtifact[]
  pendingApproval?: RelayApproval
  createdAt: number
  updatedAt: number
}

/** 校验任务类型是否受支持。 */
export function isRelayTaskKind(value: unknown): value is RelayTaskKind {
  return (
    value === 'agent' ||
    value === 'kb_search' ||
    value === 'kb_upload' ||
    value === 'canvas_create' ||
    value === 'canvas_render' ||
    value === 'image_gen' ||
    value === 'video_gen' ||
    value === 'speech' ||
    value === 'briefing'
  )
}

/** 清洗设备上报的模型列表，仅保留白名单字段且剔除任何可能的敏感键。 */
export function sanitizeModelOptions(raw: unknown): RelayModelOption[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: RelayModelOption[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const provider = typeof obj.provider === 'string' ? obj.provider.trim().slice(0, 64) : ''
    const model = typeof obj.model === 'string' ? obj.model.trim().slice(0, 128) : ''
    if (!provider || !model) continue
    const key = `${provider}::${model}`
    if (seen.has(key)) continue
    seen.add(key)
    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 96) : `${model}`
    out.push({ provider, model, label })
    if (out.length >= 60) break
  }
  return out
}

/** 生成 6 位纯数字配对码（不含前导歧义字符，便于移动端手输或扫码）。 */
export function generatePairCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000))
}
