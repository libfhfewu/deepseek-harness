/** 移动端（uni-app）与云端 Relay 中继网关的统一请求层。 */

import { clearAuthAndRedirect } from '../utils/auth-guard'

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

export interface RelayModelOption {
  provider: string
  model: string
  label: string
}

export interface RelayConversation {
  conversationId: string
  userId: string
  title: string
  pinned: boolean
  createdAt: number
  updatedAt: number
}

export interface UserBriefing {
  devicesTotal: number
  devicesOnline: number
  conversationsCount: number
  tasksToday: number
  tasksWeek: number
  succeededWeek: number
  failedWeek: number
  memoriesCount: number
  byKind: Record<string, number>
}

export interface MobileDevice {
  deviceId: string
  name: string
  platform: string
  capabilities: string[]
  models?: RelayModelOption[]
  defaultModel?: RelayModelOption
  shared?: boolean
  online: boolean
  lastSeenAt: number
}

export interface MobileTaskEvent {
  seq: number
  type: string
  message: string
  createdAt: number
}

export interface MobileApproval {
  approvalId: string
  taskId: string
  title: string
  detail: string
  status: 'pending' | 'approved' | 'rejected'
}

export interface MobileArtifact {
  kind: 'video' | 'image' | 'audio' | 'document'
  title: string
  url: string
  assetId?: string
  fileId?: string
  mime?: string
  bytes?: number
}

export interface MobileTask {
  taskId: string
  deviceId: string
  conversationId?: string
  kind: RelayTaskKind
  title: string
  prompt: string
  status: string
  resultText: string
  error: string
  artifacts: MobileArtifact[]
  pendingApproval?: MobileApproval
  createdAt: number
  updatedAt: number
}

const KEY_RELAY_URL = 'wuli_relay_url'
const KEY_DEVICE = 'wuli_bound_device'
const KEY_CLIENT_TOKEN = 'wuli_client_token'
const KEY_USER_TOKEN = 'wuli_user_token'
/** 默认云端 Relay 地址，用户打开小程序即可直接登录，无需先手工配置地址。 */
export const DEFAULT_RELAY_URL = 'http://106.53.82.58:3090'

export function getRelayUrl(): string {
  const saved = String(uni.getStorageSync(KEY_RELAY_URL) || '').trim().replace(/\/+$/, '')
  return saved || DEFAULT_RELAY_URL
}

export function setRelayUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '')
  if (!cleaned) uni.removeStorageSync(KEY_RELAY_URL)
  else uni.setStorageSync(KEY_RELAY_URL, cleaned)
}

/** 将 Relay 返回的相对签名路径拼接为完整可访问 URL。 */
export function resolveFileUrl(url?: string): string {
  const raw = String(url || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return raw
  const base = getRelayUrl()
  return raw.startsWith('/') ? `${base}${raw}` : `${base}/${raw}`
}

export function getClientToken(): string {
  return String(uni.getStorageSync(KEY_CLIENT_TOKEN) || '').trim()
}

export function setClientToken(token: string): void {
  if (!token) uni.removeStorageSync(KEY_CLIENT_TOKEN)
  else uni.setStorageSync(KEY_CLIENT_TOKEN, token.trim())
}

export function getBoundDevice(): MobileDevice | null {
  const raw = uni.getStorageSync(KEY_DEVICE)
  return raw && raw.deviceId ? (raw as MobileDevice) : null
}

export function setBoundDevice(device: MobileDevice | null): void {
  if (!device) uni.removeStorageSync(KEY_DEVICE)
  else uni.setStorageSync(KEY_DEVICE, device)
}

export function getUserToken(): string {
  return String(uni.getStorageSync(KEY_USER_TOKEN) || '').trim()
}

export function setUserToken(token: string): void {
  if (!token) uni.removeStorageSync(KEY_USER_TOKEN)
  else uni.setStorageSync(KEY_USER_TOKEN, token.trim())
}

function request<T>(
  path: string,
  method: 'GET' | 'POST',
  data?: Record<string, unknown>,
  timeout = 15_000,
): Promise<T> {
  const baseUrl = getRelayUrl()
  if (!baseUrl) return Promise.reject(new Error('请先在「我的」页填写云端服务地址'))
  const userToken = getUserToken()
  const clientToken = getClientToken()
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${baseUrl}${path}`,
      method,
      timeout,
      ...(method === 'POST' && data ? { data } : {}),
      header: {
        'Content-Type': 'application/json',
        // 优先使用账号令牌（同账号自动直连名下全部设备，免手输配对码）；旧配对码凭证作兼容兜底。
        ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
        ...(clientToken ? { 'X-Client-Token': clientToken } : {}),
      },
      success: (res) => {
        const body = (res.data || {}) as Record<string, unknown>
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body as T)
        } else {
          if (res.statusCode === 401 && path !== '/api/pair/claim') {
            clearAuthAndRedirect()
          }
          reject(new Error(String(body.error || `请求失败（${res.statusCode}）`)))
        }
      },
      fail: (err) => reject(new Error(err.errMsg || '网络请求失败，请检查服务地址和网络')),
    })
  })
}

function authRequest<T>(path: string, method: 'GET' | 'POST' | 'DELETE', data?: Record<string, unknown>): Promise<T> {
  const baseUrl = getRelayUrl()
  if (!baseUrl) return Promise.reject(new Error('请先填写云端中继地址'))
  const token = getUserToken()
  const isLoginOrReg = path === '/api/auth/login' || path === '/api/auth/register'
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${baseUrl}${path}`,
      method,
      timeout: 15_000,
      ...(method === 'POST' && data ? { data } : {}),
      header: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      success: (res) => {
        const body = (res.data || {}) as Record<string, unknown>
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body as T)
        } else {
          if (res.statusCode === 401 && !isLoginOrReg && path !== '/api/auth/logout') {
            clearAuthAndRedirect()
          }
          reject(new Error(String(body.error || `请求失败（${res.statusCode}）`)))
        }
      },
      fail: (err) => reject(new Error(err.errMsg || '网络请求失败，请检查服务地址和网络')),
    })
  })
}

/** 是否已连接到工作区（登录了统一账号，或兼容绑定了旧配对码设备）。 */
export function isWorkspaceConnected(): boolean {
  return Boolean(getUserToken() || getClientToken())
}

export interface CrossChatMessage {
  id: number
  userId: string
  deviceId: string
  conversationId?: string
  source: 'mobile' | 'web' | 'desktop' | 'task'
  role: 'user' | 'assistant' | 'system'
  content: string
  externalId?: string
  createdAt: number
}

export function fetchChatMessages(limit = 60, afterId = 0, conversationId?: string): Promise<{ items: CrossChatMessage[] }> {
  const conv = conversationId ? `&conversationId=${encodeURIComponent(conversationId)}` : ''
  return request(`/api/chat/messages?limit=${limit}&afterId=${afterId}${conv}`, 'GET')
}

export function postChatMessage(input: {
  content: string
  role?: 'user' | 'assistant'
  source?: 'mobile'
  deviceId?: string
  conversationId?: string
}): Promise<{ item: CrossChatMessage }> {
  return request('/api/chat/messages', 'POST', input)
}

export function fetchConversations(): Promise<{ items: RelayConversation[] }> {
  return authRequest('/api/conversations', 'GET')
}

export function createConversation(title?: string): Promise<{ item: RelayConversation }> {
  return authRequest('/api/conversations', 'POST', title ? { title } : {})
}

export function updateConversation(
  conversationId: string,
  patch: { title?: string; pinned?: boolean },
): Promise<{ item: RelayConversation }> {
  return authRequest('/api/conversations/update', 'POST', { conversationId, ...patch })
}

export function deleteConversation(conversationId: string): Promise<{ ok: boolean }> {
  return authRequest('/api/conversations/delete', 'POST', { conversationId })
}

export function uploadFileBase64(input: {
  filename: string
  mime: string
  base64: string
}): Promise<{ fileId: string; filename: string; mime: string; bytes: number; signedPath: string; exp: number }> {
  return request('/api/files/upload', 'POST', input, 45_000)
}

export function signFileUrl(fileId: string): Promise<{ signedPath: string; exp: number }> {
  return request(`/api/files/sign?fileId=${encodeURIComponent(fileId)}`, 'GET')
}

export function claimPairCode(code: string): Promise<{ device: MobileDevice; clientToken: string }> {
  return request('/api/pair/claim', 'POST', { code })
}

export interface RemoteMemoryItem {
  deviceId: string
  topicKey: string
  category: string
  content: string
  deleted: boolean
  updatedAt: number
}

export function listRemoteMemories(): Promise<{ items: RemoteMemoryItem[] }> {
  return request('/api/memory/list', 'GET')
}

export function upsertRemoteMemory(input: {
  topicKey: string
  category?: string
  content: string
}): Promise<{ item: RemoteMemoryItem }> {
  return request('/api/memory/upsert', 'POST', input)
}

export function deleteRemoteMemory(topicKey: string): Promise<{ ok: boolean }> {
  return request('/api/memory/delete', 'POST', { topicKey })
}

export interface MobileUser {
  userId: string
  username: string
  displayName: string
  createdAt: number
}

export interface MobileByokItem {
  provider: string
  masked: string
  updatedAt: number
}

export function registerAccount(input: { username: string; password: string; displayName?: string }): Promise<{ user: MobileUser; accessToken: string }> {
  return authRequest('/api/auth/register', 'POST', input)
}

export function loginAccount(input: { username: string; password: string }): Promise<{ user: MobileUser; accessToken: string }> {
  return authRequest('/api/auth/login', 'POST', input)
}

export function logoutAccount(): Promise<{ ok: boolean }> {
  return authRequest('/api/auth/logout', 'POST', {})
}

export function fetchCurrentUser(): Promise<{ user: MobileUser }> {
  return authRequest('/api/auth/me', 'GET')
}

export function changePassword(oldPassword: string, newPassword: string): Promise<{ ok: boolean }> {
  return authRequest('/api/auth/password', 'POST', { oldPassword, newPassword })
}

export interface AuditLogItem {
  id: number
  actorType: string
  actorId: string
  action: string
  target: string
  detail: string
  createdAt: number
}

export function fetchAuditLogs(limit = 40): Promise<{ items: AuditLogItem[] }> {
  return authRequest(`/api/audit?limit=${limit}`, 'GET')
}

export function fetchUserBriefing(): Promise<{ briefing: UserBriefing }> {
  return authRequest('/api/user/briefing', 'GET')
}

export function listUserKeys(): Promise<{ items: MobileByokItem[] }> {
  return authRequest('/api/user/keys', 'GET')
}

export function saveUserKey(provider: string, apiKey: string): Promise<{ item: MobileByokItem }> {
  return authRequest('/api/user/keys', 'POST', { provider, apiKey })
}

export function deleteUserKey(provider: string): Promise<{ ok: boolean }> {
  return authRequest(`/api/user/keys?provider=${encodeURIComponent(provider)}`, 'DELETE')
}

export function unbindClient(): Promise<{ ok: boolean }> {
  return request('/api/client/unbind', 'POST', {})
}

export function fetchDevices(): Promise<{ items: MobileDevice[] }> {
  return request('/api/devices', 'GET')
}

export function renameDevice(deviceId: string, name: string): Promise<{ device: MobileDevice }> {
  return authRequest('/api/devices/rename', 'POST', { deviceId, name })
}

export function removeDevice(deviceId: string): Promise<{ ok: boolean }> {
  return authRequest('/api/devices/remove', 'POST', { deviceId })
}

export function createTask(input: {
  deviceId?: string
  conversationId?: string
  kind: RelayTaskKind
  title?: string
  prompt: string
  payload?: Record<string, unknown>
}): Promise<{ task: MobileTask }> {
  return request('/api/tasks', 'POST', input)
}

export function cancelTask(taskId: string): Promise<{ task: MobileTask }> {
  return request('/api/tasks/cancel', 'POST', { taskId })
}

export function fetchTasks(deviceId?: string, conversationId?: string): Promise<{ items: MobileTask[] }> {
  const parts: string[] = []
  if (deviceId) parts.push(`deviceId=${encodeURIComponent(deviceId)}`)
  if (conversationId) parts.push(`conversationId=${encodeURIComponent(conversationId)}`)
  const query = parts.length ? `?${parts.join('&')}` : ''
  return request(`/api/tasks${query}`, 'GET')
}

export function fetchTaskDetail(taskId: string): Promise<{
  task: MobileTask
  events: MobileTaskEvent[]
  approvals: MobileApproval[]
}> {
  return request(`/api/tasks/detail?taskId=${encodeURIComponent(taskId)}`, 'GET')
}

export function resolveApproval(approvalId: string, approved: boolean): Promise<{ approval: MobileApproval }> {
  return request('/api/approvals/resolve', 'POST', { approvalId, approved })
}
