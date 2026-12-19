import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 成片默认输出帧率，所有镜头先统一到这一规格再拼接。 */
const RENDER_FPS = 30

/** 按画幅比例映射成片分辨率（均为偶数，满足 yuv420p/libx264 要求）。 */
export function resolveRenderSize(ratio?: string): { width: number; height: number } {
  const key = (ratio ?? '').trim()
  if (key === '9:16') return { width: 720, height: 1280 }
  if (key === '1:1') return { width: 1080, height: 1080 }
  if (key === '4:3') return { width: 960, height: 720 }
  if (key === '3:4') return { width: 720, height: 960 }
  return { width: 1280, height: 720 }
}

/** 渲染可选参数。 */
export interface RenderOptions {
  /** 目标画幅比例，如 16:9 / 9:16 / 1:1 / 4:3 / 3:4。 */
  ratio?: string
  /** 每完成一个片段时的进度回调。 */
  onProgress?: (done: number, total: number) => void
  /** 取消信号，中止后会终止正在运行的 ffmpeg 子进程。 */
  signal?: AbortSignal
}

/** 图片镜头转静帧片段时的最短时长（秒）。 */
export const MIN_STILL_SECONDS = 1

/** 参与成片筛选所需的最小镜头字段。 */
export interface RenderShotInput {
  id: string
  type: string
  seq: number
  duration: number
  assetIds: string[]
  /** 音频节点用连线指向它配音的镜头。 */
  refShotId?: string
}

/** 一个进入成片的片段：素材文件已经定位到磁盘路径。 */
export interface RenderSegment {
  shotId: string
  kind: 'image' | 'video'
  /** 素材文件绝对路径。 */
  path: string
  /** 镜头时长（秒）；图片按此时长生成静帧片段。 */
  duration: number
  /** 连到该镜头的配音文件绝对路径；没有配音时补静音轨。 */
  audioPath?: string
}

/** 拼接结果：成片字节数与实际纳入的镜头数。 */
export interface RenderResult {
  bytes: Uint8Array
  segments: number
}

/**
 * 按镜头序号挑出可进入成片的镜头。
 *
 * 只收图片与视频镜头，文本、便签、表格、主体与尚未产出的镜头都跳过；
 * 一个镜头的多张候选素材取最后一张，即最近一次生成的结果。
 * 音频节点用连线指向它配音的镜头，同镜头有多段配音时取序号最靠前的一段。
 * @param shots - 当前画布上的全部镜头。
 * @returns 按 seq 升序排列的镜头、素材标识与配音素材标识。
 */
export function collectRenderShots(
  shots: RenderShotInput[],
): Array<{ shot: RenderShotInput; assetId: string; audioAssetId: string }> {
  const audio = shots
    .filter((shot) => shot.type === 'audio' && shot.assetIds.length > 0 && shot.refShotId)
    .slice()
    .sort((left, right) => left.seq - right.seq)
  return shots
    .filter((shot) => (shot.type === 'image' || shot.type === 'video') && shot.assetIds.length > 0)
    .slice()
    .sort((left, right) => left.seq - right.seq)
    .map((shot) => ({
      shot,
      assetId: shot.assetIds[shot.assetIds.length - 1] ?? '',
      audioAssetId: audio.find((row) => row.refShotId === shot.id)?.assetIds.slice(-1)[0] ?? '',
    }))
}

/**
 * 定位可用的 ffmpeg 可执行文件。
 *
 * 依次尝试配置值、PATH 上的 `ffmpeg`，以及 Windows 上 winget 安装的包目录；
 * 都不可用时抛出带安装提示的错误，避免上层把它误当成素材问题。
 * @param preferred - 配置里指定的 ffmpeg 路径，可为空。
 * @returns 可执行的 ffmpeg 路径或命令名。
 */
export function locateFfmpeg(preferred?: string): string {
  const candidates: string[] = []
  if (preferred && preferred.trim()) candidates.push(preferred.trim())
  candidates.push('ffmpeg')
  candidates.push(...wingetFfmpegCandidates())
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-version'], { stdio: 'ignore' })
    if (!probe.error && probe.status === 0) return candidate
  }
  throw new Error('未找到 ffmpeg。请先安装（Windows 可运行 `winget install Gyan.FFmpeg`），或在画布插件配置里指定 ffmpegPath。')
}

/** 列出 winget 安装目录下的 ffmpeg 可执行文件；非 Windows 或目录不存在时返回空数组。 */
function wingetFfmpegCandidates(): string[] {
  if (process.platform !== 'win32') return []
  const local = process.env.LOCALAPPDATA
  if (!local) return []
  const packages = join(local, 'Microsoft', 'WinGet', 'Packages')
  if (!existsSync(packages)) return []
  const found: string[] = []
  for (const entry of safeReadDir(packages)) {
    if (!entry.toLowerCase().startsWith('gyan.ffmpeg')) continue
    const root = join(packages, entry)
    for (const build of safeReadDir(root)) {
      const candidate = join(root, build, 'bin', 'ffmpeg.exe')
      if (existsSync(candidate)) found.push(candidate)
    }
  }
  return found
}

function safeReadDir(path: string): string[] {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

/** 用 ffmpeg -i 轻量探测媒体时长（秒）与是否含音轨，避免强依赖 ffprobe。 */
export function probeMedia(bin: string, filePath: string): { duration?: number; hasAudio: boolean } {
  const probe = spawnSync(bin, ['-hide_banner', '-i', filePath], {
    stdio: ['ignore', 'ignore', 'pipe'],
    encoding: 'utf8',
    timeout: 10_000,
  })
  const stderr = typeof probe.stderr === 'string' ? probe.stderr : ''
  const durMatch = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr)
  let duration: number | undefined
  if (durMatch) {
    const seconds = Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
    if (Number.isFinite(seconds) && seconds > 0) duration = seconds
  }
  const hasAudio = /Stream\s+#\d+:\d+(?:\[[^\]]*\])?(?:\([^)]*\))?:\s*Audio:/i.test(stderr)
  return { duration, hasAudio }
}

/**
 * 逐个镜头转码后按顺序拼成一条 mp4。
 *
 * 每段先统一到相同分辨率、帧率、像素格式与音轨规格，再用 concat 分离器无损拼接；
 * 图片镜头配音时长超过设定时长时自动延长静帧，避免配音被截断；
 * 视频镜头自带原声时默认保留（叠加配音时自动压低原声音量至 0.25）；
 * 无音轨的镜头补静音，保证每段都带音轨、拼接后音画同步。
 * 中间文件放在系统临时目录，结束后无论成败都清理。
 * @param bin - ffmpeg 可执行文件路径或命令名。
 * @param segments - 已按播放顺序排列的片段。
 * @param options - 可选画幅、进度回调与取消信号。
 * @returns 成片字节与实际拼接的片段数。
 */
export async function renderSegments(
  bin: string,
  segments: RenderSegment[],
  options: RenderOptions = {},
): Promise<RenderResult> {
  const { width, height } = resolveRenderSize(options.ratio)
  const dir = mkdtempSync(join(tmpdir(), 'dsh-canvas-render-'))
  try {
    const parts: string[] = []
    const total = segments.length
    options.onProgress?.(0, total)
    for (let index = 0; index < total; index += 1) {
      if (options.signal?.aborted) throw new Error('已取消成片导出')
      const segment = segments[index]
      if (!segment) continue
      const output = join(dir, `part-${String(index + 1).padStart(3, '0')}.mp4`)
      const args: string[] = ['-y']
      const audioInfo = segment.audioPath ? probeMedia(bin, segment.audioPath) : undefined
      const videoInfo = segment.kind === 'video' ? probeMedia(bin, segment.path) : undefined

      let targetDuration = segment.duration
      if (segment.kind === 'image') {
        if (audioInfo?.duration && audioInfo.duration > targetDuration) {
          targetDuration = audioInfo.duration + 0.1
        }
        args.push('-loop', '1', '-t', stillSeconds(targetDuration))
      }
      args.push('-i', segment.path)

      const videoFilter =
        `[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${RENDER_FPS},format=yuv420p[v]`
      let audioFilter: string

      if (segment.audioPath) {
        args.push('-i', segment.audioPath)
        if (videoInfo?.hasAudio) {
          audioFilter =
            '[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.25[orig];' +
            '[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad[vo];' +
            '[orig][vo]amix=inputs=2:duration=first:dropout_transition=2,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad[a]'
        } else {
          audioFilter = '[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad[a]'
        }
      } else if (videoInfo?.hasAudio) {
        audioFilter = '[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad[a]'
      } else {
        args.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo')
        audioFilter = '[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad[a]'
      }

      args.push(
        '-filter_complex',
        `${videoFilter};${audioFilter}`,
        '-map',
        '[v]',
        '-map',
        '[a]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-shortest',
        '-movflags',
        '+faststart',
        output,
      )
      await runFfmpeg(bin, args, options.signal)
      parts.push(output)
      options.onProgress?.(index + 1, total)
    }

    if (options.signal?.aborted) throw new Error('已取消成片导出')
    const listPath = join(dir, 'list.txt')
    writeFileSync(listPath, parts.map((part) => `file '${escapeConcatPath(part)}'`).join('\n'), 'utf8')
    const filmPath = join(dir, 'film.mp4')
    await runFfmpeg(
      bin,
      ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', filmPath],
      options.signal,
    )
    return { bytes: new Uint8Array(readFileSync(filmPath)), segments: parts.length }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** concat 列表里的路径用正斜杠，并转义单引号。 */
function escapeConcatPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/'/g, "'\\''")
}

/**
 * 从视频里抽一帧做 PNG，供看图评审使用。
 * @param bin - ffmpeg 可执行文件路径或命令名。
 * @param input - 视频文件路径。
 * @param atSeconds - 抽帧位置（秒）。
 * @returns PNG 字节；视频过短或解码失败时为 undefined。
 */
export async function extractVideoFrame(bin: string, input: string, atSeconds = 0.5): Promise<Uint8Array | undefined> {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-canvas-frame-'))
  try {
    const output = join(dir, 'frame.png')
    await runFfmpeg(bin, [
      '-y',
      '-i',
      input,
      '-ss',
      atSeconds.toFixed(2),
      '-frames:v',
      '1',
      '-vf',
      'scale=960:-2',
      output,
    ])
    return new Uint8Array(readFileSync(output))
  } catch {
    // 视频太短、没有可解码画面或 ffmpeg 拒绝输入时抽帧失败，评审退回纯文本。
    return undefined
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 静帧时长至少一秒，避免零秒片段让 ffmpeg 报错。 */
function stillSeconds(value: number): string {
  const seconds = Number.isFinite(value) && value > 0 ? value : MIN_STILL_SECONDS
  return Math.max(MIN_STILL_SECONDS, seconds).toFixed(2)
}

/** 跑一次 ffmpeg；非零退出时把 stderr 末尾带到错误里，支持 AbortSignal 终止。 */
function runFfmpeg(bin: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('已取消成片导出'))
      return
    }
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    const onAbort = () => {
      try {
        child.kill('SIGTERM')
      } catch {
        // 子进程已退出时忽略终止失败。
      }
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 8000) stderr = stderr.slice(-8000)
    })
    child.on('error', (error) => {
      signal?.removeEventListener('abort', onAbort)
      reject(new Error(`无法运行 ffmpeg：${error.message}`))
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) {
        reject(new Error('已取消成片导出'))
        return
      }
      if (code === 0) {
        resolve()
        return
      }
      const detail = stderr.trim().split('\n').filter(Boolean).slice(-3).join(' | ')
      reject(new Error(`ffmpeg 退出码 ${code}：${detail || '没有输出错误信息'}`))
    })
  })
}
