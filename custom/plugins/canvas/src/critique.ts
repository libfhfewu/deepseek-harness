/** 镜头评审：系统提示词与把模型输出整理成评审结果的纯函数。 */

/** 一次镜头评审的结果。 */
export interface CritiqueResult {
  /** 1–10 分。 */
  score: number
  /** 一句话结论。 */
  summary: string
  /** 值得保留的地方。 */
  strengths: string[]
  /** 建议调整的地方。 */
  issues: string[]
  /** 改写后的提示词；为空表示不需要改写。 */
  suggestion: string
  /** 本次评审是否附带了画面。 */
  withImage?: boolean
}

/** 要求模型只返回 JSON 的评审提示词。 */
export const CRITIQUE_SYSTEM_PROMPT = [
  '你是短视频分镜指导。根据镜头的提示词、类型、时长与参考关系给出评审。',
  '如果消息里带了画面，请结合画面评审：主体是否清楚、构图与景别是否成立、',
  '光线与色调是否符合描述、画面与提示词是否一致、与参考镜头是否连贯；',
  '没有画面时只评价文字与参数：画面描述是否具体、运镜与光线是否可执行。',
  '只返回 JSON，不要解释，不要 Markdown 围栏。格式：',
  '{"score":8,"summary":"一句话结论","strengths":["..."],"issues":["..."],"suggestion":"改写后的提示词"}',
  '规则：score 为 1 到 10 的整数；strengths 与 issues 各 0 到 3 条，每条一句话；',
  'suggestion 在保留原意的前提下补全画面信息，控制在 120 字以内；原提示词已经足够好时 suggestion 返回空字符串。',
].join('\n')

/**
 * 把模型输出整理成评审结果。
 *
 * 容许 Markdown 围栏与前后废话；分数收敛到 1–10，其余字段按字符串数组清洗。
 * @param text - 模型返回的原始文本。
 * @returns 整理后的评审结果。
 * @throws 文本里没有可解析的 JSON。
 */
export function parseCritique(text: string): CritiqueResult {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('模型没有返回评审 JSON，请重试')
  let raw: unknown
  try {
    raw = JSON.parse(text.slice(start, end + 1))
  } catch {
    throw new Error('模型返回的评审 JSON 无法解析，请重试')
  }
  if (!raw || typeof raw !== 'object') throw new Error('模型返回的评审格式不正确，请重试')
  const record = raw as Record<string, unknown>
  const scoreValue = Number(record.score)
  const score = Number.isFinite(scoreValue) ? Math.min(10, Math.max(1, Math.round(scoreValue))) : 6
  const summary = typeof record.summary === 'string' && record.summary.trim() ? record.summary.trim() : '没有给出结论'
  return {
    score,
    summary,
    strengths: textList(record.strengths),
    issues: textList(record.issues),
    suggestion: typeof record.suggestion === 'string' ? record.suggestion.trim() : '',
  }
}

/** 只保留非空字符串，最多三条。 */
function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 3)
}
