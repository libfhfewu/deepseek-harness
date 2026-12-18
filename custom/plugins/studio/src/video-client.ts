import {
  ImageProviderError,
  isMiniMaxUrl,
  normalizeMiniMaxV1Base,
  type ReferenceImage,
} from './image-client.ts'

/** 一次视频生成请求。 */
export interface VideoRequest {
  baseUrl: string
  apiKey: string
  model: string
  prompt: string
  /** 视频时长（秒），MiniMax V2/H3 常用 5/6/10，Hailuo 常用 6/10。 */
  duration: number
  /** 分辨率标识，例如 768P / 1080P / 2K。 */
  resolution: string
  /** 可选画面比例（V2 使用，默认 16:9）。 */
  ratio?: string
  /** 可选首帧参考图（图生视频）。 */
  firstFrame?: ReferenceImage
  /** 整体超时毫秒数，默认 600 秒（10 分钟）。 */
  timeoutMs: number
  /** 轮询间隔毫秒数，默认 3000ms（测试可注入更短值）。 */
  pollIntervalMs?: number
  /** 轮询阶段允许的连续瞬时失败重试次数，默认 5 次。 */
  maxPollRetries?: number
  /** 已存在的远端任务 ID；传入时跳过提交直接进入轮询（用于重启后断点续查）。 */
  existingTaskId?: string
  /** 远端任务创建成功后立即回调，便于持久化 taskId。 */
  onTaskCreated?: (taskId: string) => void
  signal?: AbortSignal
}

/** 单个视频生成结果。 */
export interface VideoResult {
  bytes: Uint8Array
  mime: string
  taskId: string
  fileId: string
}

/** 归一化 MiniMax V2 根地址，容忍填根域名、/v2 或完整 /v2/video_generation。 */
export function normalizeMiniMaxV2Base(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  const stripped = clean
    .replace(/\/video_generation$/i, '')
    .replace(/\/query\/video_generation$/i, '')
  if (/\/v2$/i.test(stripped)) return stripped
  if (/\/v1$/i.test(stripped)) return stripped.replace(/\/v1$/i, '/v2')
  return `${stripped}/v2`
}

/** 判断本次视频请求应使用 MiniMax V2（MiniMax-H3 等）还是 V1（Hailuo 等）。 */
export function isMiniMaxVideoV2(baseUrl: string, model: string): boolean {
  return /\/v2(\/|$)/i.test(baseUrl) || /h3/i.test(model)
}

/** 可中断的延时等待。 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** 判断轮询/下载阶段捕获的错误是否属于可重试的瞬时故障。 */
function isRetryableTransientError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return false
  if (!(error instanceof ImageProviderError)) return false
  if (error.code === 'offline' || error.code === 'rate-limit') return true
  if (error.code === 'provider' && /\b5\d\d\b/.test(error.message)) return true
  return false
}

/** 截断错误响应体。 */
function brief(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 300 ? `${flat.slice(0, 300)}…` : flat
}

/** 将 MiniMax base_resp 错误码映射为可读错误。 */
function miniMaxVideoError(statusCode: number, statusMsg: string): ImageProviderError {
  const suffix = statusMsg ? `（${statusCode}：${brief(statusMsg)}）` : `（错误码 ${statusCode}）`
  if (statusCode === 1004 || statusCode === 2049) return new ImageProviderError(`MiniMax 鉴权失败，请检查视频模型 API Key${suffix}`, 'auth')
  if (statusCode === 1008) return new ImageProviderError(`MiniMax 账户余额不足${suffix}`, 'quota')
  if (statusCode === 1002 || statusCode === 1039) return new ImageProviderError(`MiniMax 视频接口触发限流，请稍后重试${suffix}`, 'rate-limit')
  if (statusCode === 2013 || statusCode === 1026 || statusCode === 1027) {
    return new ImageProviderError(`MiniMax 拒绝了本次视频请求，请检查模型参数或提示词${suffix}`, 'invalid-request')
  }
  return new ImageProviderError(`MiniMax 视频生成失败${suffix}`, 'provider')
}

/** 检查响应状态与 JSON 解析。 */
async function fetchJson(
  url: string,
  init: RequestInit,
  stageLabel: string,
): Promise<Record<string, unknown>> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      throw new ImageProviderError('视频生成超时或已取消', 'timeout')
    }
    const msg = error instanceof Error ? error.message : String(error)
    throw new ImageProviderError(`无法连接视频服务（${stageLabel}）：${msg}`, 'offline')
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    const suffix = text ? `：${brief(text)}` : ''
    if (response.status === 401 || response.status === 403) {
      throw new ImageProviderError(`视频服务鉴权失败，请检查 API Key${suffix}`, 'auth')
    }
    if (response.status === 402 || response.status === 429) {
      throw new ImageProviderError(`视频服务额度不足或限流${suffix}`, response.status === 402 ? 'quota' : 'rate-limit')
    }
    throw new ImageProviderError(`视频服务在${stageLabel}返回 ${response.status} [${url}]${suffix}`, 'provider')
  }

  try {
    const parsed = (await response.json()) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('non-object json')
    }
    return parsed as Record<string, unknown>
  } catch {
    throw new ImageProviderError(`视频服务在${stageLabel}返回的不是有效 JSON`, 'unsupported')
  }
}

/**
 * 调用 MiniMax 异步视频生成完整流程（自动兼容 V2 与 V1 协议）：
 * - V2（MiniMax-H3 / `/v2/video_generation`）：`POST /v2/video_generation` → `GET /v2/query/video_generation/{task_id}` → `task.content.url`
 * - V1（MiniMax-Hailuo / `/v1/video_generation`）：`POST /v1/video_generation` → `GET /v1/query/video_generation?task_id=...` → `GET /v1/files/retrieve?file_id=...`
 */
export async function generateVideo(request: VideoRequest): Promise<VideoResult> {
  if (!isMiniMaxUrl(request.baseUrl)) {
    throw new ImageProviderError(
      '当前视频生成已原生适配 MiniMax（api.minimax.cn / api.minimaxi.com / api.minimax.io），请确认视频模型接口地址',
      'unsupported',
    )
  }

  const timeout = AbortSignal.timeout(Math.max(request.timeoutMs, 60_000))
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout
  const useV2 = isMiniMaxVideoV2(request.baseUrl, request.model)
  const v1Base = normalizeMiniMaxV1Base(request.baseUrl)
  const v2Base = normalizeMiniMaxV2Base(request.baseUrl)
  const authHeaders: Record<string, string> = request.apiKey
    ? { Authorization: `Bearer ${request.apiKey}` }
    : {}

  // 1. 提交视频生成任务（若已有远端 taskId 则直接续查，避免重复提交与扣费）
  let taskId = request.existingTaskId?.trim() ?? ''
  if (!taskId) {
    const createUrl = useV2 ? `${v2Base}/video_generation` : `${v1Base}/video_generation`
    let createBody: Record<string, unknown>
    if (useV2) {
      const content: Array<Record<string, unknown>> = [{ type: 'text', text: request.prompt }]
      if (request.firstFrame) {
        const b64 = Buffer.from(request.firstFrame.bytes).toString('base64')
        content.push({
          type: 'image_url',
          image_url: { url: `data:${request.firstFrame.mime || 'image/png'};base64,${b64}` },
          role: 'first_frame',
        })
      }
      createBody = {
        model: request.model,
        content,
        duration: request.duration,
        resolution: request.resolution,
        ratio: request.ratio || '16:9',
      }
    } else {
      createBody = {
        model: request.model,
        prompt: request.prompt,
        duration: request.duration,
        resolution: request.resolution,
        prompt_optimizer: true,
      }
      if (request.firstFrame) {
        const b64 = Buffer.from(request.firstFrame.bytes).toString('base64')
        createBody.first_frame_image = `data:${request.firstFrame.mime || 'image/png'};base64,${b64}`
      }
    }

    const created = await fetchJson(
      createUrl,
      {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(createBody),
        signal,
      },
      '提交任务',
    )

    const createResp = created.base_resp as { status_code?: number; status_msg?: string } | undefined
    if (createResp && typeof createResp.status_code === 'number' && createResp.status_code !== 0) {
      throw miniMaxVideoError(createResp.status_code, createResp.status_msg ?? '')
    }
    const createdTaskObj = created.task as { id?: string } | undefined
    taskId = String(created.task_id ?? created.id ?? createdTaskObj?.id ?? '').trim()
    if (!taskId) {
      throw new ImageProviderError('MiniMax 未返回有效 task_id', 'provider')
    }
    request.onTaskCreated?.(taskId)
  }

  // 2. 轮询任务状态（对偶发网络抖动、限流与 5xx 做有限次连续重试，避免丢失已提交任务）
  const pollInterval = Math.max(50, request.pollIntervalMs ?? 3_000)
  const maxPollRetries = Math.max(0, Math.trunc(request.maxPollRetries ?? 5))
  const queryUrl = useV2
    ? `${v2Base}/query/video_generation/${encodeURIComponent(taskId)}`
    : `${v1Base}/query/video_generation?task_id=${encodeURIComponent(taskId)}`

  let fileId = ''
  let directVideoUrl = ''
  let consecutivePollErrors = 0

  while (true) {
    const waitMs = consecutivePollErrors > 0
      ? Math.min(pollInterval * (2 ** (consecutivePollErrors - 1)), 15_000)
      : pollInterval
    await sleep(waitMs, signal)

    let queried: Record<string, unknown>
    try {
      queried = await fetchJson(
        queryUrl,
        {
          method: 'GET',
          headers: authHeaders,
          signal,
        },
        '查询进度',
      )
      const queryResp = queried.base_resp as { status_code?: number; status_msg?: string } | undefined
      if (queryResp && typeof queryResp.status_code === 'number' && queryResp.status_code !== 0) {
        throw miniMaxVideoError(queryResp.status_code, queryResp.status_msg ?? '')
      }
      consecutivePollErrors = 0
    } catch (error) {
      if (isRetryableTransientError(error, signal) && consecutivePollErrors < maxPollRetries) {
        consecutivePollErrors += 1
        continue
      }
      throw error
    }

    const nestedTask = queried.task as Record<string, unknown> | undefined
    const rawStatus = String(queried.status ?? nestedTask?.status ?? '').trim().toLowerCase()

    if (rawStatus === 'success' || rawStatus === 'succeeded' || rawStatus === 'completed') {
      fileId = typeof queried.file_id === 'string' ? queried.file_id.trim() : ''
      const nestedContent = nestedTask?.content as { url?: string } | undefined
      directVideoUrl =
        (typeof queried.video_url === 'string' && queried.video_url.trim())
        || (typeof nestedContent?.url === 'string' && nestedContent.url.trim())
        || ''
      break
    }

    if (rawStatus === 'fail' || rawStatus === 'failed') {
      const queryResp = queried.base_resp as { status_code?: number; status_msg?: string } | undefined
      const reason = String(
        queried.error_message
          ?? nestedTask?.error_message
          ?? queryResp?.status_msg
          ?? '任务执行失败',
      )
      throw new ImageProviderError(`MiniMax 视频生成失败：${brief(reason)}`, 'provider')
    }
  }

  // 3. 解析最终 MP4 下载地址
  let downloadUrl = directVideoUrl
  if (!downloadUrl) {
    if (!fileId) {
      throw new ImageProviderError('MiniMax 任务已完成，但未返回 file_id 或视频链接', 'provider')
    }
    const retrieved = await fetchJson(
      `${v1Base}/files/retrieve?file_id=${encodeURIComponent(fileId)}`,
      {
        method: 'GET',
        headers: authHeaders,
        signal,
      },
      '获取视频下载链接',
    )
    const retrieveResp = retrieved.base_resp as { status_code?: number; status_msg?: string } | undefined
    if (retrieveResp && typeof retrieveResp.status_code === 'number' && retrieveResp.status_code !== 0) {
      throw miniMaxVideoError(retrieveResp.status_code, retrieveResp.status_msg ?? '')
    }
    const fileObj = retrieved.file as { download_url?: string } | undefined
    downloadUrl = typeof fileObj?.download_url === 'string' ? fileObj.download_url.trim() : ''
    if (!downloadUrl) {
      throw new ImageProviderError('MiniMax 未返回视频下载地址（download_url）', 'provider')
    }
  }

  // 4. 下载 MP4 二进制
  let videoResponse: Response
  try {
    videoResponse = await fetch(downloadUrl, { signal, redirect: 'follow' })
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      throw new ImageProviderError('下载视频超时或已取消', 'timeout')
    }
    throw new ImageProviderError(`下载生成视频失败：${error instanceof Error ? error.message : String(error)}`, 'offline')
  }
  if (!videoResponse.ok) {
    throw new ImageProviderError(`下载生成视频失败（${videoResponse.status}）`, 'provider')
  }
  const mime = videoResponse.headers.get('content-type')?.split(';')[0]?.trim() || 'video/mp4'
  return {
    bytes: new Uint8Array(await videoResponse.arrayBuffer()),
    mime: mime.startsWith('video/') ? mime : 'video/mp4',
    taskId,
    fileId,
  }
}
