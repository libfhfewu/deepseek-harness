/**
 * 语音合成的请求构造与响应解码。
 *
 * 系统设置里的「语音合成」模型有两类协议：MiniMax 的 `t2a_v2` 返回十六进制编码的
 * 音频，OpenAI 兼容服务直接返回二进制。这里只处理协议差异，不持有密钥。
 */

/** MiniMax 默认音色，用户没有单独选择音色时使用。 */
export const DEFAULT_MINIMAX_VOICE = 'male-qn-qingse'

/** MiniMax 返回体里音频的编码方式。 */
interface SpeechResponse {
  /** 服务商返回体是否为十六进制音频。 */
  encoding: 'hex' | 'binary'
}

/** 一次语音合成请求：地址、请求参数与响应编码。 */
export interface SpeechRequest extends SpeechResponse {
  url: string
  init: { method: 'POST'; headers: Record<string, string>; body: string }
}

/** 判断服务地址是否为 MiniMax 的语音合成协议。 */
export function isMiniMaxHost(baseUrl: string): boolean {
  return /minimax/i.test(baseUrl)
}

/** 语音合成可选参数。 */
export interface SpeechOptions {
  voice?: string
  speed?: number
}

/** 夹紧语速到安全区间 [0.5, 2.0]，非法值回退为 1。 */
function clampSpeechSpeed(speed?: number): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed)) return 1
  return Math.min(2, Math.max(0.5, Math.round(speed * 100) / 100))
}

/**
 * 构造语音合成请求。
 * @param baseUrl - 模型配置里的服务地址，末尾斜杠会被去掉。
 * @param model - 模型名。
 * @param apiKey - 服务密钥，只放进请求头。
 * @param text - 要合成的台词。
 * @param voice - 可选音色标识。
 * @param speed - 可选语速（0.5–2.0，默认 1）。
 * @returns 请求地址、初始化参数与响应编码。
 */
export function buildSpeechRequest(
  baseUrl: string,
  model: string,
  apiKey: string,
  text: string,
  voice?: string,
  speed?: number,
): SpeechRequest {
  const base = baseUrl.trim().replace(/\/+$/, '')
  const normalizedSpeed = clampSpeechSpeed(speed)
  const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }
  if (isMiniMaxHost(base)) {
    const root = base.replace(/\/t2a_v2$/i, '')
    return {
      url: `${root}/t2a_v2`,
      encoding: 'hex',
      init: {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          text,
          stream: false,
          voice_setting: { voice_id: voice?.trim() || DEFAULT_MINIMAX_VOICE, speed: normalizedSpeed, vol: 1, pitch: 0 },
          audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
        }),
      },
    }
  }
  const root = base.replace(/\/audio\/speech$/i, '')
  return {
    url: `${root}/audio/speech`,
    encoding: 'binary',
    init: {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        input: text,
        voice: voice?.trim() || 'alloy',
        speed: normalizedSpeed,
        response_format: 'mp3',
      }),
    },
  }
}

/**
 * 从 MiniMax 返回体里取出音频字节。
 * @param payload - 解析后的 JSON 返回体。
 * @returns 音频字节；服务商没有返回音频时给出原因。
 */
export function decodeMiniMaxSpeech(payload: unknown): { bytes: Uint8Array } | { error: string } {
  const body = (payload ?? {}) as Record<string, unknown>
  const data = body.data as Record<string, unknown> | undefined
  const hex = typeof data?.audio === 'string' ? data.audio : ''
  if (!hex) {
    const base = body.base_resp as Record<string, unknown> | undefined
    return { error: String(base?.status_msg ?? '服务商没有返回音频') }
  }
  return { bytes: new Uint8Array(Buffer.from(hex, 'hex')) }
}
