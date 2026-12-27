/** 熔断器单个配置项的实时健康状态（不包含任何密钥）。 */
export interface CircuitStateSnapshot {
  readonly id: string
  readonly state: 'closed' | 'open' | 'half-open'
  readonly consecutiveFailures: number
  readonly openUntil: number
  readonly lastError: string
}

/** 熔断器参数。 */
export interface CircuitBreakerOptions {
  /** 连续失败多少次后打开熔断器，默认 3。 */
  readonly failureThreshold?: number
  /** 熔断冷却毫秒数，默认 60 秒。 */
  readonly cooldownMs?: number
}

interface CircuitEntry {
  consecutiveFailures: number
  openUntil: number
  probing: boolean
  lastError: string
}

/**
 * 轻量级内存熔断器（Circuit Breaker）：
 * 连续遇到可恢复故障时对主模型短暂熔断，自动将流量切换至备用配置，冷却后半开探测恢复。
 */
export class ProfileCircuitBreaker {
  private readonly threshold: number
  private readonly cooldownMs: number
  private readonly entries = new Map<string, CircuitEntry>()

  constructor(options: CircuitBreakerOptions = {}) {
    this.threshold = Math.max(1, Math.trunc(options.failureThreshold ?? 3))
    this.cooldownMs = Math.max(1000, Math.trunc(options.cooldownMs ?? 60_000))
  }

  /** 判断当前配置是否允许尝试调用；冷却期满时自动进入 half-open 放行单次探测。 */
  canAttempt(id: string, now = Date.now()): boolean {
    const entry = this.entries.get(id)
    if (!entry || entry.consecutiveFailures < this.threshold) return true
    if (now >= entry.openUntil && !entry.probing) {
      entry.probing = true
      return true
    }
    return false
  }

  /** 获取单个配置的熔断状态。 */
  stateOf(id: string, now = Date.now()): 'closed' | 'open' | 'half-open' {
    const entry = this.entries.get(id)
    if (!entry || entry.consecutiveFailures < this.threshold) return 'closed'
    return now >= entry.openUntil ? 'half-open' : 'open'
  }

  /** 记录调用成功，立即重置该配置为健康状态。 */
  recordSuccess(id: string): void {
    this.entries.delete(id)
  }

  /** 记录一次故障；达到阈值时打开熔断并记录冷却结束时间。 */
  recordFailure(id: string, errorMessage: string, now = Date.now()): void {
    const current = this.entries.get(id) ?? { consecutiveFailures: 0, openUntil: 0, probing: false, lastError: '' }
    const nextFailures = current.consecutiveFailures + 1
    current.consecutiveFailures = nextFailures
    current.probing = false
    current.lastError = String(errorMessage ?? '').slice(0, 200)
    if (nextFailures >= this.threshold) {
      current.openUntil = now + this.cooldownMs
    }
    this.entries.set(id, current)
  }

  /**
   * 按优先级返回本次调用的候选配置列表：
   * 首选配置未熔断时排在最前，其余健康备用配置紧随其后；若全部熔断则仍保留首选以触发探测或报错。
   */
  pickCandidates<T extends { id: string }>(profiles: readonly T[], preferredId?: string, now = Date.now()): T[] {
    if (profiles.length === 0) return []
    const ordered = preferredId
      ? [
          ...profiles.filter((row) => row.id === preferredId),
          ...profiles.filter((row) => row.id !== preferredId),
        ]
      : [...profiles]
    const healthy = ordered.filter((row) => this.canAttempt(row.id, now))
    if (healthy.length > 0) return healthy
    return [ordered[0] as T]
  }

  /** 导出当前存在异常或熔断记录的配置快照。 */
  snapshot(now = Date.now()): CircuitStateSnapshot[] {
    const rows: CircuitStateSnapshot[] = []
    for (const [id, entry] of this.entries.entries()) {
      rows.push({
        id,
        state: this.stateOf(id, now),
        consecutiveFailures: entry.consecutiveFailures,
        openUntil: entry.openUntil,
        lastError: entry.lastError,
      })
    }
    return rows
  }
}

/** 根据错误码判断是否属于适合跨配置故障转移的瞬时/额度/限流故障。 */
export function isFallbackEligibleError(error: unknown): boolean {
  const code = (error as { code?: string })?.code
  if (code === 'rate-limit' || code === 'quota' || code === 'timeout' || code === 'offline' || code === 'provider') {
    return true
  }
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /429|502|503|504|限流|超时|余额不足|无法连接|rate.?limit/i.test(message)
}
