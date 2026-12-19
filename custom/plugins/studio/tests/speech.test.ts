import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSpeechRequest, decodeMiniMaxSpeech, isMiniMaxHost } from '../src/speech.ts'

test('MiniMax 走 t2a_v2 并声明十六进制音频', () => {
  const request = buildSpeechRequest('https://api.minimaxi.com/v1/', 'speech-2.6-hd', 'sk-1', '你好')
  assert.equal(request.url, 'https://api.minimaxi.com/v1/t2a_v2')
  assert.equal(request.encoding, 'hex')
  assert.equal(request.init.headers.Authorization, 'Bearer sk-1')
  const body = JSON.parse(request.init.body) as Record<string, Record<string, unknown>>
  assert.equal(body.model, 'speech-2.6-hd')
  assert.equal(body.text, '你好')
  assert.equal(body.audio_setting.format, 'mp3')
})

test('OpenAI 兼容语音服务走 /audio/speech 并返回二进制', () => {
  const request = buildSpeechRequest('https://api.example.com/v1', 'tts-1', 'sk-2', 'hi')
  assert.equal(request.url, 'https://api.example.com/v1/audio/speech')
  assert.equal(request.encoding, 'binary')
  const body = JSON.parse(request.init.body) as Record<string, unknown>
  assert.equal(body.voice, 'alloy')
  assert.equal(body.response_format, 'mp3')
})

test('MiniMax 返回体解码为音频字节，缺音频时给出原因', () => {
  const decoded = decodeMiniMaxSpeech({ data: { audio: '494433' } })
  assert.ok('bytes' in decoded)
  assert.deepEqual(Array.from(decoded.bytes), [0x49, 0x44, 0x33])
  const failure = decodeMiniMaxSpeech({ base_resp: { status_msg: '余额不足' } })
  assert.deepEqual(failure, { error: '余额不足' })
})

test('只把 minimax 域名当作 MiniMax 协议', () => {
  assert.equal(isMiniMaxHost('https://api.minimax.chat/v1'), true)
  assert.equal(isMiniMaxHost('https://api.openai.com/v1'), false)
})

test('填入完整语音接口路径时不重复拼接，并支持自定义音色', () => {
  const mm = buildSpeechRequest('https://api.minimaxi.com/v1/t2a_v2/', 'speech-2.6-hd', 'sk-1', '你好', 'female-yujie')
  assert.equal(mm.url, 'https://api.minimaxi.com/v1/t2a_v2')
  const mmBody = JSON.parse(mm.init.body) as { voice_setting: { voice_id: string } }
  assert.equal(mmBody.voice_setting.voice_id, 'female-yujie')

  const oa = buildSpeechRequest('https://api.example.com/v1/audio/speech', 'tts-1', 'sk-2', 'hi', 'nova', 1.25)
  assert.equal(oa.url, 'https://api.example.com/v1/audio/speech')
  const oaBody = JSON.parse(oa.init.body) as { voice: string; speed: number }
  assert.equal(oaBody.voice, 'nova')
  assert.equal(oaBody.speed, 1.25)
})

test('语速参数自动夹紧到 [0.5, 2.0]，非法值回退为 1', () => {
  const slow = buildSpeechRequest('https://api.minimaxi.com/v1', 'speech-2.6-hd', 'sk-1', '慢', undefined, 0.1)
  assert.equal((JSON.parse(slow.init.body) as { voice_setting: { speed: number } }).voice_setting.speed, 0.5)

  const fast = buildSpeechRequest('https://api.example.com/v1', 'tts-1', 'sk-2', '快', undefined, 5)
  assert.equal((JSON.parse(fast.init.body) as { speed: number }).speed, 2)

  const bad = buildSpeechRequest('https://api.example.com/v1', 'tts-1', 'sk-2', '正常', undefined, Number.NaN)
  assert.equal((JSON.parse(bad.init.body) as { speed: number }).speed, 1)
})
