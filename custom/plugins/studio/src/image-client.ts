import type { ImagePreset } from './types.ts'

/** 参考图输入。 */
export interface ReferenceImage {
  bytes: Uint8Array
  mime: string
  filename: string
}

/** 一次图片生成请求。 */
export interface ImageRequest {
  baseUrl: string
  apiKey: string
  model: string
  preset: ImagePreset
  prompt: string
  negativePrompt: string
  size: string
  count: number
  reference?: ReferenceImage
  timeoutMs: number
  signal?: AbortSignal
  /** 瞬时错误（429/502/503/504 与网络抖动）最大重试次数，默认 2。 */
  maxRetries?: number
  /** 重试退避基准毫秒数，默认 400ms。 */
  retryBaseMs?: number
}

/** 可重试的瞬时 HTTP 状态码（排除 400/401/403/404 等业务/鉴权错误）。 */
const RETRYABLE_HTTP_STATUS = new Set([429, 502, 503, 504])

/** 在可取消的前提下等待指定毫秒数。 */
function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('已取消'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new Error('已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** 解析 Retry-After 响应头（仅处理秒数，钳制在 0–5000ms）。 */
function retryAfterMs(response: Response): number | undefined {
  const raw = response.headers?.get?.('retry-after')
  if (!raw) return undefined
  const seconds = Number(raw)
  if (!Number.isFinite(seconds) || seconds < 0) return undefined
  return Math.min(5000, Math.round(seconds * 1000))
}

/**
 * 带指数退避的轻量重试 fetch：仅对 429/502/503/504 与瞬时网络异常重试。
 * @param url - 请求地址。
 * @param init - fetch 初始化选项。
 * @param options - 重试次数、基准退避与取消信号。
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: { maxRetries?: number; retryBaseMs?: number; signal?: AbortSignal } = {},
): Promise<Response> {
  const maxRetries = Math.max(0, Math.min(4, Math.trunc(options.maxRetries ?? 2)))
  const baseMs = Math.max(0, options.retryBaseMs ?? 400)
  const signal = options.signal ?? (init.signal ?? undefined)
  let lastError: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetch(url, init)
      if (!RETRYABLE_HTTP_STATUS.has(response.status) || attempt >= maxRetries) {
        return response
      }
      const waitMs = retryAfterMs(response) ?? baseMs * Math.pow(2, attempt)
      await response.body?.cancel?.().catch(() => {})
      await sleepWithSignal(waitMs, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw error
      lastError = error
      if (attempt >= maxRetries) throw error
      await sleepWithSignal(baseMs * Math.pow(2, attempt), signal)
    }
  }
  throw lastError ?? new Error('请求重试失败')
}

/** 单张生成结果。 */
export interface ImageResult {
  bytes: Uint8Array
  mime: string
  /** 部分服务会改写提示词，用于回显实际生效的版本。 */
  revisedPrompt: string
}

/** 图片服务失败；code 供界面给出可执行的下一步。 */
export class ImageProviderError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'auth'
      | 'quota'
      | 'rate-limit'
      | 'invalid-request'
      | 'unsupported'
      | 'timeout'
      | 'offline'
      | 'provider',
  ) {
    super(message)
    this.name = 'ImageProviderError'
  }
}

/** 把反向提示词拼进正向提示词；模型原生支持反向提示词时原样保留。 */
export function mergeNegativePrompt(preset: ImagePreset, prompt: string, negativePrompt: string): string {
  const negative = negativePrompt.trim()
  if (preset.negativePrompt !== 'merged' || !negative) return prompt
  return `${prompt}\n\nNegative prompt: ${negative}`
}

/** 拼接接口地址，容忍配置里结尾的斜杠。 */
function endpoint(baseUrl: string, name: 'generations' | 'edits'): string {
  return `${baseUrl.replace(/\/+$/, '')}/images/${name}`
}

/** 截断服务端返回的细节，避免把整段 HTML 错误页塞进界面。 */
function detail(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length > 300 ? `${normalized.slice(0, 300)}…` : normalized
}

/** 按响应状态分类失败原因。 */
function statusError(status: number, body: string): ImageProviderError {
  const suffix = body ? `：${detail(body)}` : ''
  if (status === 401 || status === 403) return new ImageProviderError(`鉴权失败，请检查图片模型配置的 API Key${suffix}`, 'auth')
  if (status === 402 || status === 429) return new ImageProviderError(`请求被限流或额度不足，请稍后重试${suffix}`, status === 402 ? 'quota' : 'rate-limit')
  if (status === 404) return new ImageProviderError(`服务没有该生成接口，可能不支持参考图或该模型${suffix}`, 'unsupported')
  if (status === 400 || status === 422) return new ImageProviderError(`请求被服务拒绝，请检查尺寸、张数与提示词${suffix}`, 'invalid-request')
  return new ImageProviderError(`图片服务返回 ${status}${suffix}`, 'provider')
}

/** 把网络层异常映射为可读失败原因。 */
function transportError(error: unknown): ImageProviderError {
  if (error instanceof ImageProviderError) return error
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return new ImageProviderError('生成超时，请缩短提示词或稍后重试', 'timeout')
  }
  const code = (error as { cause?: { code?: string } })?.cause?.code
  const detail = error instanceof Error ? error.message : String(error)
  return new ImageProviderError(`无法连接图片服务${code ? `（${code}）` : ''}：${detail}`, 'offline')
}

/** 解析响应中的单张图片；兼容 base64 内联与外链两种返回。 */
async function readResult(
  entry: Record<string, unknown>,
  signal: AbortSignal,
  retryOpts?: { maxRetries?: number; retryBaseMs?: number },
): Promise<ImageResult> {
  const revisedPrompt = typeof entry.revised_prompt === 'string' ? entry.revised_prompt : ''
  if (typeof entry.b64_json === 'string' && entry.b64_json) {
    return { bytes: new Uint8Array(Buffer.from(entry.b64_json, 'base64')), mime: 'image/png', revisedPrompt }
  }
  if (typeof entry.url === 'string' && entry.url) {
    const response = await fetchWithRetry(entry.url, { signal, redirect: 'follow' }, { ...retryOpts, signal })
    if (!response.ok) throw new ImageProviderError(`下载生成结果失败（${response.status}）`, 'provider')
    const mime = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/png'
    return { bytes: new Uint8Array(await response.arrayBuffer()), mime, revisedPrompt }
  }
  throw new ImageProviderError('服务返回的结果缺少图片数据', 'provider')
}

/** 判断是否为 MiniMax 官方接口域名（兼容国内 api.minimaxi.com / api.minimax.cn 与国际 api.minimax.io / minimax.chat）。 */
export function isMiniMaxUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase()
    return (
      host === 'api.minimaxi.com'
      || host.endsWith('.minimaxi.com')
      || host === 'api.minimax.cn'
      || host.endsWith('.minimax.cn')
      || host === 'api.minimax.io'
      || host.endsWith('.minimax.io')
      || host === 'api.minimax.chat'
      || host.endsWith('.minimax.chat')
    )
  } catch {
    return false
  }
}

/** 归一化 MiniMax v1 根地址，容忍填了根域名、/v1 或完整路径。 */
export function normalizeMiniMaxV1Base(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  const stripped = clean
    .replace(/\/image_generation$/i, '')
    .replace(/\/video_generation$/i, '')
    .replace(/\/images\/generations$/i, '')
  return /\/v1$/i.test(stripped) ? stripped : `${stripped}/v1`
}

/** 将 MiniMax 的 base_resp 错误码映射为可读错误。 */
function miniMaxStatusError(statusCode: number, statusMsg: string): ImageProviderError {
  const msg = statusMsg ? `（${statusCode}：${detail(statusMsg)}）` : `（错误码 ${statusCode}）`
  if (statusCode === 1004 || statusCode === 2049) return new ImageProviderError(`MiniMax 鉴权失败，请检查 API Key${msg}`, 'auth')
  if (statusCode === 1008) return new ImageProviderError(`MiniMax 账户余额不足${msg}`, 'quota')
  if (statusCode === 1002 || statusCode === 1039) return new ImageProviderError(`MiniMax 请求触发限流，请稍后重试${msg}`, 'rate-limit')
  if (statusCode === 2013 || statusCode === 1026 || statusCode === 1027) {
    return new ImageProviderError(`MiniMax 拒绝了本次请求，请检查参数或提示词内容${msg}`, 'invalid-request')
  }
  return new ImageProviderError(`MiniMax 图片生成失败${msg}`, 'provider')
}

/** 根据预设里的 size 查找对应 aspect_ratio；未命中时回退 1:1。 */
function resolveMiniMaxAspectRatio(preset: ImagePreset, size: string): string {
  const matched = preset.sizes.find((row) => row.size === size)
  if (matched?.ratio) return matched.ratio
  const parts = size.split('x').map(Number)
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    if (parts[0] === parts[1]) return '1:1'
    return parts[0] > parts[1] ? '16:9' : '9:16'
  }
  return '1:1'
}

/** 下载外链图片为二进制结果。 */
async function downloadImageUrl(
  url: string,
  revisedPrompt: string,
  signal: AbortSignal,
  retryOpts?: { maxRetries?: number; retryBaseMs?: number },
): Promise<ImageResult> {
  const response = await fetchWithRetry(url, { signal, redirect: 'follow' }, { ...retryOpts, signal })
  if (!response.ok) throw new ImageProviderError(`下载生成结果失败（${response.status}）`, 'provider')
  const mime = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg'
  return { bytes: new Uint8Array(await response.arrayBuffer()), mime, revisedPrompt }
}

/** 调用 MiniMax 图片生成接口（自动区分 H3 系列的 /v1/images/generations 与 image-01 的 /v1/image_generation）。 */
async function generateMiniMaxImages(request: ImageRequest, signal: AbortSignal): Promise<ImageResult[]> {
  const prompt = mergeNegativePrompt(request.preset, request.prompt, request.negativePrompt)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (request.apiKey) headers.Authorization = `Bearer ${request.apiKey}`

  const isH3Model = /h3/i.test(request.model)
  const v1Base = normalizeMiniMaxV1Base(request.baseUrl)
  const url = isH3Model
    ? `${v1Base}/images/${request.reference ? 'edits' : 'generations'}`
    : `${v1Base}/image_generation`

  const body: Record<string, unknown> = {
    model: request.model,
    prompt,
    aspect_ratio: resolveMiniMaxAspectRatio(request.preset, request.size),
    n: request.count,
    response_format: request.preset.responseFormat === 'b64_json' ? (isH3Model ? 'b64_json' : 'base64') : 'url',
  }
  if (!isH3Model) {
    body.prompt_optimizer = true
  }
  if (request.reference) {
    const b64 = Buffer.from(request.reference.bytes).toString('base64')
    const dataUri = `data:${request.reference.mime || 'image/png'};base64,${b64}`
    if (isH3Model) {
      body.image_urls = [dataUri]
    } else {
      body.subject_reference = [{ type: 'character', image_file: dataUri }]
    }
  }

  const retryOpts = { maxRetries: request.maxRetries, retryBaseMs: request.retryBaseMs }
  let response: Response
  try {
    response = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      },
      { ...retryOpts, signal },
    )
  } catch (error) {
    throw transportError(error)
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw statusError(response.status, text)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ImageProviderError('MiniMax 返回的不是 JSON，请检查接口地址', 'unsupported')
  }

  const root = payload as {
    base_resp?: { status_code?: number; status_msg?: string }
    data?: {
      image_urls?: unknown
      image_base64?: unknown
    } | Array<Record<string, unknown>>
  }
  if (root.base_resp && typeof root.base_resp.status_code === 'number' && root.base_resp.status_code !== 0) {
    throw miniMaxStatusError(root.base_resp.status_code, root.base_resp.status_msg ?? '')
  }

  const results: ImageResult[] = []
  if (Array.isArray(root.data)) {
    for (const entry of root.data) {
      if (entry && typeof entry === 'object') {
        results.push(await readResult(entry, signal, retryOpts))
      }
    }
  } else if (root.data && typeof root.data === 'object') {
    if (Array.isArray(root.data.image_base64)) {
      for (const b64 of root.data.image_base64) {
        if (typeof b64 === 'string' && b64) {
          results.push({ bytes: new Uint8Array(Buffer.from(b64, 'base64')), mime: 'image/jpeg', revisedPrompt: '' })
        }
      }
    }
    if (results.length === 0 && Array.isArray(root.data.image_urls)) {
      for (const imgUrl of root.data.image_urls) {
        if (typeof imgUrl === 'string' && imgUrl) {
          results.push(await downloadImageUrl(imgUrl, '', signal, retryOpts))
        }
      }
    }
  }

  if (results.length === 0) throw new ImageProviderError('MiniMax 没有返回任何图片数据', 'provider')
  return results
}

/**
 * 调用图片生成接口（自动按地址识别 MiniMax 原生协议或 OpenAI 兼容协议）。
 * @param request - 已解析的模型配置、能力描述与生成参数。
 * @returns 逐张图片内容；张数由服务决定，可能与请求张数不同。
 */
export async function generateImages(request: ImageRequest): Promise<ImageResult[]> {
  const timeout = AbortSignal.timeout(request.timeoutMs)
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout

  if (request.preset.id === 'minimax-images' || isMiniMaxUrl(request.baseUrl)) {
    return generateMiniMaxImages(request, signal)
  }

  const prompt = mergeNegativePrompt(request.preset, request.prompt, request.negativePrompt)
  const headers: Record<string, string> = request.apiKey ? { Authorization: `Bearer ${request.apiKey}` } : {}

  const retryOpts = { maxRetries: request.maxRetries, retryBaseMs: request.retryBaseMs }
  let response: Response
  try {
    if (request.reference) {
      const form = new FormData()
      form.append('model', request.model)
      form.append('prompt', prompt)
      form.append('n', String(request.count))
      form.append('size', request.size)
      form.append('image', new Blob([request.reference.bytes], { type: request.reference.mime }), request.reference.filename)
      response = await fetchWithRetry(endpoint(request.baseUrl, 'edits'), { method: 'POST', headers, body: form, signal }, { ...retryOpts, signal })
    } else {
      response = await fetchWithRetry(
        endpoint(request.baseUrl, 'generations'),
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: request.model,
            prompt,
            n: request.count,
            size: request.size,
            response_format: request.preset.responseFormat,
          }),
          signal,
        },
        { ...retryOpts, signal },
      )
    }
  } catch (error) {
    throw transportError(error)
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw statusError(response.status, body)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ImageProviderError('服务返回的不是 JSON，请确认接口地址指向图片生成 API', 'unsupported')
  }
  const data = (payload as { data?: unknown })?.data
  if (!Array.isArray(data) || data.length === 0) throw new ImageProviderError('服务没有返回任何图片数据', 'provider')
  const results: ImageResult[] = []
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue
    results.push(await readResult(entry as Record<string, unknown>, signal, retryOpts))
  }
  if (results.length === 0) throw new ImageProviderError('服务返回的结果无法解析为图片', 'provider')
  return results
}
