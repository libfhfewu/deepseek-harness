/**
 * 跨端联动（小程序/App ↔ 云端 Relay ↔ 本地 DSH Bridge）共享信令协议。
 *
 * 所有状态流转均基于明确的 JSON 结构：
 * - device: 本机桌面端/网页版 Bridge 注册与能力声明
 * - pairing: 6 位短码配对绑定
 * - task: 小程序下发任务，Relay 路由给在线设备（离线暂存队列），设备回传进度、审批与产物
 */

/** 支持的跨端任务类型。 */
export type RelayTaskKind = 'agent' | 'kb_search' | 'canvas_create' | 'canvas_render' | 'speech'

/** 任务生命周期状态。 */
export type RelayTaskStatus =
  | 'queued'
  | 'dispatched'
  | 'running'
  | 'waiting_approval'
  | 'succeeded'
  | 'failed'
  | 'canceled'

/** 设备在线信息与能力声明。 */
export interface RelayDevice {
  deviceId: string
  name: string
  platform: 'windows' | 'macos' | 'linux' | 'web'
  capabilities: string[]
  online: boolean
  lastSeenAt: number
  createdAt: number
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
}

/** 一条完整的跨端任务记录。 */
export interface RelayTask {
  taskId: string
  deviceId: string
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
    value === 'canvas_create' ||
    value === 'canvas_render' ||
    value === 'speech'
  )
}

/** 生成 6 位纯数字配对码（不含前导歧义字符，便于移动端手输或扫码）。 */
export function generatePairCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000))
}
