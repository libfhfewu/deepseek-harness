import {
  normalizeUpstreamUrl,
  RelayStore,
  type RelayUserRole,
  type RelayUserView,
} from '../../relay/src/store.ts'

/** 网关用户角色（与 Relay / 小程序共用）。 */
export type GatewayRole = RelayUserRole

/** 对外安全用户视图（不含密码哈希）。 */
export type GatewayUser = RelayUserView

export { normalizeUpstreamUrl }

/**
 * 网页端/桌面端认证网关存储适配器：直接复用 `RelayStore`（共享同一份 `relay.sqlite`），
 * 确保网页版、桌面端与微信小程序共用唯一一套账号、会话、禁用状态与审计日志。
 */
export class AuthGatewayStore {
  private readonly relay: RelayStore

  constructor(dbPath: string) {
    this.relay = new RelayStore(dbPath)
  }

  /** 当前已注册用户总数。 */
  userCount(): number {
    return this.relay.userCount()
  }

  /** 列出全部用户（按注册时间升序）。 */
  listUsers(): GatewayUser[] {
    return this.relay.listUsers()
  }

  /** 按 ID 获取单个用户。 */
  getUser(userId: string): GatewayUser | undefined {
    return this.relay.getUser(userId)
  }

  /** 创建新用户；首位用户自动赋予 `admin` 角色（不额外签发无用会话）。 */
  createUser(input: {
    username: string
    password: string
    displayName?: string
    role?: GatewayRole
    upstreamUrl?: string
  }): GatewayUser {
    return this.relay.registerUser(input.username, input.password, input.displayName, {
      role: input.role,
      upstreamUrl: input.upstreamUrl,
      createSession: false,
    }).user
  }

  /** 更新用户信息（禁用或改密时自动吊销该用户在网页/桌面/小程序的全部活跃会话）。 */
  updateUser(
    userId: string,
    patch: { displayName?: string; disabled?: boolean; upstreamUrl?: string; password?: string; role?: GatewayRole },
  ): GatewayUser | undefined {
    return this.relay.updateUser(userId, patch)
  }

  /** 校验账号密码并创建会话令牌（默认有效期 7 天）。 */
  login(
    username: string,
    password: string,
    ttlMs = 7 * 24 * 3600 * 1000,
  ): { user: GatewayUser; token: string; expiresAt: number } | undefined {
    const result = this.relay.loginUser(username, password, ttlMs)
    if (!result) return undefined
    return { user: result.user, token: result.accessToken, expiresAt: result.expiresAt }
  }

  /** 根据明文会话令牌解析未过期且未禁用的用户。 */
  resolveSession(token: string | undefined): GatewayUser | undefined {
    return token ? this.relay.resolveUserByToken(token) : undefined
  }

  /** 销毁单个会话。 */
  revokeSession(token: string | undefined): void {
    if (token) this.relay.revokeUserSession(token)
  }

  /** 销毁指定用户在全端的全部会话。 */
  revokeAllSessions(userId: string): void {
    this.relay.revokeAllUserSessions(userId)
  }

  /** 记录关键认证与管理审计日志（写入统一的 `relay_audit_logs`）。 */
  audit(actorId: string, action: string, target = '', detail = ''): void {
    this.relay.logAudit({ actorType: 'user', actorId, action, target, detail })
  }

  /** 关闭数据库连接。 */
  close(): void {
    this.relay.close()
  }
}
