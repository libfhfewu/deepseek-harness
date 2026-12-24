/** 记忆条目类型：双时序事实/规则 或 情景反思教训。 */
export type MemoryKind = 'fact' | 'reflection'

/**
 * 双时序事实/规则记录（借鉴 Graphiti 四时间戳模型）。
 * - createdAt: 系统首次写入时间
 * - validAt: 现实世界开始生效的时间
 * - invalidAt: 现实世界失效的时间（null 表示仍有效）
 * - expiredAt: 系统检测到冲突并被新规则覆盖的时间（null 表示未被覆盖）
 */
export interface TemporalFactRecord {
  readonly id: string
  readonly domain: string
  /** 同主题唯一键，用于非破坏性冲突覆盖与演化链追踪。 */
  readonly topicKey: string
  readonly content: string
  readonly confidence: number
  readonly hitCount: number
  readonly helpedCount: number
  readonly createdAt: number
  readonly validAt: number
  readonly invalidAt: number | null
  readonly expiredAt: number | null
  readonly supersededBy: string | null
  readonly source: string
}

/** 情景反思记忆记录（借鉴 Reflexion）。 */
export interface EpisodicReflectionRecord {
  readonly id: string
  readonly domain: string
  /** 错误模式指纹，如 ambiguous_column / null_guard / tool_loop。 */
  readonly failureSignature: string
  readonly rootCause: string
  readonly lessonRule: string
  readonly confidence: number
  readonly hitCount: number
  readonly helpedCount: number
  readonly createdAt: number
  readonly lastUsedAt: number
}

/** 检索召回的统一结果项，附带可解释的打分分解。 */
export interface MemorySearchHit {
  readonly kind: MemoryKind
  readonly id: string
  readonly domain: string
  readonly text: string
  readonly failureSignature?: string
  readonly topicKey?: string
  readonly relevance: number
  readonly decayFactor: number
  readonly confidenceWeight: number
  readonly finalScore: number
}

/** 混合检索与注入选项。 */
export interface MemorySearchOptions {
  readonly domain?: string
  readonly topK?: number
  /** 查询基准时间戳（毫秒），默认当前时间。 */
  readonly nowMs?: number
  /** 指数时间衰减系数 λ（单位：1/天），默认 0.02（半衰期约 34.7 天）。 */
  readonly decayLambda?: number
  /** 最低最终得分阈值，默认 0.05。 */
  readonly minScore?: number
}
