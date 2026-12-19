/** 一句话分镜：模型返回的镜头草稿与把模型输出整理成草稿的纯函数。 */

/** 单个镜头草稿。 */
export interface PlanShot {
  type: 'image' | 'video'
  prompt: string
  /** 镜头时长（秒）：图片固定 3，视频收敛到 6 或 10。 */
  duration: number
  /** 参考前面第几个镜头（从 1 起）；0 表示不参考。 */
  ref: number
  /** 可选旁白或台词；有值时创建镜头会顺带在下方建好连线的音频节点。 */
  narration?: string
}

/** 一份分镜草稿。 */
export interface PlanResult {
  title: string
  shots: PlanShot[]
}

/** 分镜镜头数上限，避免一次建出过多节点。 */
export const MAX_PLAN_SHOTS = 10

/** 要求模型只返回 JSON 的系统提示词。 */
export const PLAN_SYSTEM_PROMPT = [
  '你是短视频分镜师。把用户的一句话想法拆成可以直接生成的镜头序列。',
  '只返回 JSON，不要解释，不要 Markdown 围栏。格式：',
  '{"title":"片名","shots":[{"type":"image","prompt":"画面描述","duration":3,"ref":0,"narration":"可选简短旁白"}]}',
  '规则：',
  '- 先用 image 镜头建立画面，再用 video 镜头表现运动与转场，video 不超过一半',
  '- prompt 用中文，写清主体、环境、光线与镜头运动，不要出现「第一镜」这类序号',
  '- type 只能是 image 或 video；图片 duration 写 3，视频 duration 写 6 或 10',
  '- ref 表示要参考前面第几个镜头的画面，没有参考就写 0',
  '- narration 为该镜头的简短中文旁白/台词（约 8–30 字），不需要配音时留空字符串',
].join('\n')

/**
 * 把模型输出整理成可用的分镜草稿。
 *
 * 容许 Markdown 围栏与前后废话；逐条校验类型、提示词与时长，
 * 引用序号越界的一律清成 0，提示词为空的镜头直接丢弃。
 * @param text - 模型返回的原始文本。
 * @param limit - 最多保留的镜头数。
 * @returns 整理后的分镜草稿。
 * @throws 文本里没有可解析的 JSON，或整理后没有任何镜头。
 */
export function parsePlan(text: string, limit: number): PlanResult {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('模型没有返回分镜 JSON，请重试')
  let raw: unknown
  try {
    raw = JSON.parse(text.slice(start, end + 1))
  } catch {
    throw new Error('模型返回的分镜 JSON 无法解析，请重试')
  }
  if (!raw || typeof raw !== 'object') throw new Error('模型返回的分镜格式不正确，请重试')
  const record = raw as Record<string, unknown>
  const rows = Array.isArray(record.shots) ? record.shots : []
  const max = Math.min(Math.max(Math.trunc(limit) || 5, 1), MAX_PLAN_SHOTS)
  const shots: PlanShot[] = []
  for (const row of rows) {
    if (shots.length >= max) break
    if (!row || typeof row !== 'object') continue
    const entry = row as Record<string, unknown>
    const prompt = typeof entry.prompt === 'string' ? entry.prompt.trim() : ''
    if (!prompt) continue
    const type = entry.type === 'video' ? 'video' : 'image'
    const refValue = Number(entry.ref)
    const ref = Number.isInteger(refValue) && refValue >= 1 && refValue <= shots.length ? refValue : 0
    const rawNarration = typeof entry.narration === 'string' ? entry.narration.trim().slice(0, 200) : ''
    const item: PlanShot = { type, prompt, duration: type === 'video' ? nearestVideoDuration(entry.duration) : 3, ref }
    if (rawNarration) item.narration = rawNarration
    shots.push(item)
  }
  if (shots.length === 0) throw new Error('模型没有给出可用的镜头，请换个说法再试')
  const title = typeof record.title === 'string' && record.title.trim() ? record.title.trim() : '未命名分镜'
  return { title, shots }
}

/** 视频时长收敛到 6 秒或 10 秒两档。 */
function nearestVideoDuration(value: unknown): number {
  const seconds = Number(value)
  if (!Number.isFinite(seconds)) return 6
  return seconds >= 8 ? 10 : 6
}
