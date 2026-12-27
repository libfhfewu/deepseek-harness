import { Service, type Context } from '@deepseek-ai/cordis'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type ContextFormed, type UserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { TemporalMemoryStore } from './store.ts'
import { DEFAULT_CONTEXT_BUDGETS, trimContextText } from '../../wuli/context-budget.ts'

export * from './types.ts'
export * from './scoring.ts'
export * from './store.ts'
export * from './conflict.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'custom-temporal-memory': { kind: 'custom-temporal-memory' } & ContextFormed
  }
}

/** 双时序记忆插件配置。 */
export interface TemporalMemoryConfig {
  /** SQLite 文件路径（默认 custom/.dsh-dev/rsi/temporal-memory.sqlite）。 */
  dbPath: string
  /** 是否在每轮对话第一步自动按当前提问注入高置信度有效记忆。 */
  autoInject?: boolean
  /** 自动注入时默认检索的领域（留空检索全部领域）。 */
  defaultDomain?: string
  /** 自动注入最大条数。 */
  injectTopK?: number
  /** 自动注入的 Token 预算上限，默认 600。 */
  maxContextTokens?: number
}

/** 从消息列表中提取最近一条用户纯文本输入。 */
function extractLatestHumanText(messages: readonly UserMessage[] | readonly { role?: string; content?: unknown }[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    if (!msg || msg.role !== 'user') continue
    const content = msg.content
    if (typeof content === 'string' && content.trim()) return content.trim()
    if (Array.isArray(content)) {
      const text = content
        .map((part) => {
          if (part && typeof part === 'object' && 'type' in part && (part as { type?: string }).type === 'text') {
            return String((part as { text?: unknown }).text ?? '')
          }
          return ''
        })
        .join('\n')
        .trim()
      if (text) return text
    }
  }
  return ''
}

/**
 * 双时序与情景记忆 Cordis 服务（`ctx.temporalMemory`）。
 * 向模型暴露 4 个管理工具：`mem_add` / `mem_search` / `mem_timeline` / `mem_invalidate`，
 * 并支持在 `agent/pre-step` 自动注入高置信度有效记忆。
 */
export class TemporalMemoryService extends Service<TemporalMemoryConfig> {
  static readonly inject = ['tools']
  readonly store: TemporalMemoryStore
  private readonly autoInject: boolean
  private readonly defaultDomain?: string
  private readonly injectTopK: number
  private readonly maxContextTokens: number

  constructor(ctx: Context, config: TemporalMemoryConfig) {
    super(ctx, 'temporalMemory')
    if (!config?.dbPath?.trim()) {
      throw new Error('[temporal-memory] 配置缺少必填项 dbPath')
    }
    this.store = new TemporalMemoryStore(config.dbPath)
    this.autoInject = config.autoInject !== false
    this.defaultDomain = config.defaultDomain?.trim() || undefined
    this.injectTopK = Math.max(1, Math.min(10, Math.trunc(config.injectTopK ?? 4)))
    this.maxContextTokens = Math.max(120, Math.trunc(config.maxContextTokens ?? DEFAULT_CONTEXT_BUDGETS.memoryMaxTokens))

    this.registerTools(ctx)
    if (this.autoInject) {
      this.registerAutoInjection(ctx)
    }

    ctx.effect(() => {
      console.log(`[temporal-memory] 双时序与情景记忆已就绪 | ${config.dbPath}`)
      return () => {
        this.store.close()
      }
    })
  }

  private registerTools(ctx: Context): void {
    ctx.tools.register(
      defineTool({
        name: 'mem_add',
        description: '写入一条带双时序时间戳的长期规则或事实记忆；相同 domain + topicKey 会自动将旧规则标为 expired 并保留演化链。',
        parameters: {
          domain: { type: 'string', description: '任务域，如 personal / text2sql / code-repair，默认 personal。' },
          topicKey: { type: 'string', required: true, description: '稳定主题键，如 coding_style 或 net_revenue_formula。' },
          content: { type: 'string', required: true, description: '需要长期记住的规则或事实内容。' },
          confidence: { type: 'number', description: '置信度（0.1–1.0，默认 0.8）。' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ok: { type: 'boolean', required: true },
              id: { type: 'string', required: true },
              domain: { type: 'string', required: true },
              topicKey: { type: 'string', required: true },
              supersededCount: { type: 'number', required: true },
            },
          },
          render: (_args, value) => [
            {
              type: 'text',
              text: `已写入记忆 [${value.domain}/${value.topicKey}]（id=${value.id}，覆盖旧规则 ${value.supersededCount} 条）。`,
            },
          ],
        },
        execute: async (args) => {
          const domain = (args.domain?.trim()) || 'personal'
          const topicKey = args.topicKey.trim()
          const content = args.content.trim()
          const confidence = typeof args.confidence === 'number' ? args.confidence : 0.8
          const saved = this.store.addFact({ domain, topicKey, content, confidence, source: 'agent-tool' })
          return {
            ok: true,
            id: saved.record.id,
            domain,
            topicKey,
            supersededCount: saved.supersededIds.length,
          }
        },
      }),
    )

    ctx.tools.register(
      defineTool({
        name: 'mem_search',
        description: '按相关性 × 指数时间衰减 × 置信度检索双时序有效规则与情景反思教训。',
        parameters: {
          query: { type: 'string', required: true, description: '检索关键词或当前任务描述。' },
          domain: { type: 'string', description: '可选领域过滤。' },
          topK: { type: 'number', description: '返回条数上限，默认 5。' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              total: { type: 'number', required: true },
              summary: { type: 'string', required: true },
            },
          },
          render: (_args, value) => [{ type: 'text', text: value.summary }],
        },
        execute: async (args) => {
          const hits = this.store.searchMemories(args.query, {
            domain: args.domain?.trim() || undefined,
            topK: typeof args.topK === 'number' ? args.topK : 5,
          })
          const summary = hits.length
            ? hits.map((h, i) => `${i + 1}. [${h.kind}:${h.topicKey ?? h.failureSignature}] ${h.text} (score=${h.finalScore.toFixed(2)})`).join('\n')
            : '未命中相关有效记忆。'
          return { total: hits.length, summary }
        },
      }),
    )

    ctx.tools.register(
      defineTool({
        name: 'mem_timeline',
        description: '查看某个主题键的完整冲突覆盖与演化历史（含已过期与已失效记录）。',
        parameters: {
          domain: { type: 'string', description: '任务域，默认 personal。' },
          topicKey: { type: 'string', required: true, description: '要追溯的主题键。' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              total: { type: 'number', required: true },
              summary: { type: 'string', required: true },
            },
          },
          render: (_args, value) => [{ type: 'text', text: value.summary }],
        },
        execute: async (args) => {
          const domain = args.domain?.trim() || 'personal'
          const topicKey = args.topicKey.trim()
          const list = this.store.getTopicTimeline(domain, topicKey)
          const summary = list.length
            ? list
                .map((item, i) => {
                  const status = item.invalidAt ? '已失效' : item.expiredAt ? `已被覆盖(${item.supersededBy})` : '生效中'
                  return `${i + 1}. [${status}] ${item.id} | ${item.content}`
                })
                .join('\n')
            : `主题 [${domain}/${topicKey}] 暂无记录。`
          return { total: list.length, summary }
        },
      }),
    )

    ctx.tools.register(
      defineTool({
        name: 'mem_invalidate',
        description: '将一条已过时的双时序记忆标为失效（保留历史记录，不物理删除）。',
        parameters: {
          id: { type: 'string', required: true, description: '记忆记录 ID（fact-...）。' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ok: { type: 'boolean', required: true },
              id: { type: 'string', required: true },
            },
          },
          render: (_args, value) => [
            {
              type: 'text',
              text: value.ok ? `已将记忆 ${value.id} 标为失效（保留历史审计链）。` : `未找到有效记忆 ${value.id}。`,
            },
          ],
        },
        execute: async (args) => {
          const id = args.id.trim()
          return { ok: this.store.invalidateFact(id), id }
        },
      }),
    )
  }

  private registerAutoInjection(ctx: Context): void {
    ctx.inject(['agents'], (agentCtx) => {
      agentCtx.on(
        'agent/pre-step',
        async ({ messages, step, signal }, next): Promise<PreStepDecision> => {
          const decision = await next()
          if (decision.kind === 'reject' || signal.aborted || step !== 1) return decision
          const query = extractLatestHumanText(messages)
          if (!query || query.length < 2) return decision
          const rawContextText = this.store.buildPreStepContext(query, {
            domain: this.defaultDomain,
            topK: this.injectTopK,
            minScore: 0.12,
          })
          if (!rawContextText) return decision
          const contextText = trimContextText(rawContextText, this.maxContextTokens).text
          if (!contextText) return decision
          return {
            ...decision,
            messages: [
              ...decision.messages,
              createUserMessage({
                content: [{ type: 'text', text: `<system-reminder>\n${contextText}\n</system-reminder>` }],
                source: { kind: 'custom-temporal-memory', form: 'snapshot', sections: [{ name: 'custom-temporal-memory', text: contextText }] },
              }),
            ],
          }
        },
      )
    })
  }
}

export const name = 'dsh-custom-temporal-memory'
export default TemporalMemoryService
