import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 成片默认输出帧率，所有镜头先统一到这一规格再拼接。 */
const RENDER_FPS = 30

/** 按画幅比例与清晰度映射成片分辨率（均为偶数，满足 yuv420p/libx264 要求）。 */
export function resolveRenderSize(ratio?: string, resolution?: string): { width: number; height: number } {
  const key = (ratio ?? '').trim()
  const hd = (resolution ?? '').trim().toUpperCase() === '1080P'
  if (key === '9:16') return hd ? { width: 1080, height: 1920 } : { width: 720, height: 1280 }
  if (key === '1:1') return hd ? { width: 1080, height: 1080 } : { width: 720, height: 720 }
  if (key === '4:3') return hd ? { width: 1440, height: 1080 } : { width: 960, height: 720 }
  if (key === '3:4') return hd ? { width: 1080, height: 1440 } : { width: 720, height: 960 }
  return hd ? { width: 1920, height: 1080 } : { width: 1280, height: 720 }
}

/** 烧录字幕的 ASS 动效样式预设。 */
export type SubtitleStylePreset = 'clean' | 'box' | 'highlight' | 'vertical'

/** 渲染可选参数。 */
export interface RenderOptions {
  /** 目标画幅比例，如 16:9 / 9:16 / 1:1 / 4:3 / 3:4。 */
  ratio?: string
  /** 输出清晰度：720P 或 1080P。 */
  resolution?: string
  /** 镜头转场：none（硬切）、fade（首尾黑场淡入淡出）或 xfade（真实交叉叠化）。 */
  transition?: 'none' | 'fade' | 'xfade'
  /** 静态图片动态运镜：none（定格）或 kenburns（缓慢推拉/横移，零视频额度）。 */
  imageMotion?: 'none' | 'kenburns'
  /** 是否对含真实音频的音轨启用 loudnorm 响度均衡（默认 true）。 */
  normalizeAudio?: boolean
  /** 是否在添加 BGM 时启用侧链人声闪避（sidechaincompress，默认 true）。 */
  duckBgm?: boolean
  /** 片段级渲染缓存目录；传入后相同参数分片直接复用，跳过重复转码。 */
  cacheDir?: string
  /** 是否把连线音频节点的台词生成动效 ASS 字幕并烧录进画面（同时归档 SRT）。 */
  burnSubtitles?: boolean
  /** ASS 动效字幕样式预设，默认 clean。 */
  subtitleStyle?: SubtitleStylePreset
  /** 全局背景音乐（BGM）文件绝对路径。 */
  bgmPath?: string
  /** BGM 音量（0–1，默认 0.2）。 */
  bgmVolume?: number
  /** 每完成一个片段时的进度回调。 */
  onProgress?: (done: number, total: number) => void
  /** 取消信号，中止后会终止正在运行的 ffmpeg 子进程。 */
  signal?: AbortSignal
}

/** 一条 SRT 字幕条目。 */
export interface SrtEntry {
  startSec: number
  endSec: number
  text: string
}

/** 把秒数格式化为 SRT 时间戳 `HH:MM:SS,mmm`。 */
export function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const totalMs = Math.round(safe * 1000)
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const sec = totalSec % 60
  const totalMin = Math.floor(totalSec / 60)
  const min = totalMin % 60
  const hour = Math.floor(totalMin / 60)
  return (
    `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:` +
    `${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`
  )
}

/** 把秒数格式化为 ASS 时间戳 `H:MM:SS.cc`（厘秒精度）。 */
export function formatAssTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const totalCs = Math.round(safe * 100)
  const cs = totalCs % 100
  const totalSec = Math.floor(totalCs / 100)
  const sec = totalSec % 60
  const totalMin = Math.floor(totalSec / 60)
  const min = totalMin % 60
  const hour = Math.floor(totalMin / 60)
  return `${hour}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

/**
 * 将字幕条目构建为带淡入淡出与安全区排版的标准 ASS 字幕文件。
 * @param entries - 字幕条目列表。
 * @param width - 成片宽度。
 * @param height - 成片高度。
 * @param preset - 样式预设：clean / box / highlight / vertical。
 */
export function buildAssContent(
  entries: SrtEntry[],
  width: number,
  height: number,
  preset: SubtitleStylePreset = 'clean',
): string {
  if (entries.length === 0) return ''
  const isVertical = preset === 'vertical' || height > width
  const fontSize = Math.round(Math.min(width, height) * (isVertical ? 0.056 : 0.048))
  const marginV = Math.round(height * (isVertical ? 0.16 : 0.065))
  const primary = preset === 'highlight' ? '&H005AC8FF' : '&H00FFFFFF'
  const backColour = preset === 'box' ? '&H80000000' : '&H64000000'
  const borderStyle = preset === 'box' ? 3 : 1
  const outline = preset === 'box' ? 10 : preset === 'highlight' ? 3 : 2
  const shadow = preset === 'box' ? 0 : 1
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,Noto Sans CJK SC,${fontSize},${primary},&H00FFFFFF,&H00141413,${backColour},1,0,0,0,100,100,1,0,${borderStyle},${outline},${shadow},2,36,36,${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  const events = entries.map((entry) => {
    const safeText = entry.text.replace(/[{}]/g, '').replace(/\r?\n/g, '\\N')
    return `Dialogue: 0,${formatAssTimestamp(entry.startSec)},${formatAssTimestamp(entry.endSec)},Default,,0,0,0,,{\\fad(160,160)}${safeText}`
  })
  return `${header.join('\n')}\n${events.join('\n')}\n`
}

/** 按标点与换行将长台词拆分为适合单屏展示的短字幕分句。 */
export function splitSubtitleClauses(text: string, maxChars = 24): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim()
  if (!cleaned) return []
  const rawParts = cleaned
    .split(/(?:\n+|(?<=[。！？；!?;]))/)
    .map((part) => part.trim())
    .filter(Boolean)
  const clauses: string[] = []
  for (const part of rawParts) {
    if (part.length <= maxChars) {
      clauses.push(part)
      continue
    }
    const subs = part
      .split(/(?<=[，,、])/)
      .map((item) => item.trim())
      .filter(Boolean)
    let buffer = ''
    for (const sub of subs) {
      if (!buffer) {
        buffer = sub
      } else if (buffer.length + sub.length <= maxChars) {
        buffer += sub
      } else {
        clauses.push(buffer)
        buffer = sub
      }
    }
    if (buffer) clauses.push(buffer)
  }
  return clauses
}

/** 将一段镜头的台词按有效字数比例切分为多条带起止时间的 SRT 条目。 */
export function buildTimedSubtitleEntries(startSec: number, durationSec: number, text: string): SrtEntry[] {
  const clauses = splitSubtitleClauses(text)
  if (clauses.length === 0 || durationSec <= 0) return []
  const safeDur = Math.max(0.5, durationSec)
  if (clauses.length === 1) {
    return [{ startSec, endSec: startSec + safeDur, text: clauses[0] ?? '' }]
  }
  const weights = clauses.map((c) => Math.max(1, c.replace(/[\s，,。！？；、!?;]/g, '').length))
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)
  const entries: SrtEntry[] = []
  let cursor = startSec
  for (let i = 0; i < clauses.length; i += 1) {
    const isLast = i === clauses.length - 1
    const span = isLast ? Math.max(0.1, startSec + safeDur - cursor) : (safeDur * (weights[i] ?? 1)) / totalWeight
    entries.push({ startSec: cursor, endSec: cursor + span, text: clauses[i] ?? '' })
    cursor += span
  }
  return entries
}

/** 根据字幕条目生成标准 SRT 文本。 */
export function buildSrtContent(entries: SrtEntry[]): string {
  return entries
    .filter((entry) => entry.text.trim().length > 0 && entry.endSec > entry.startSec)
    .map(
      (entry, index) =>
        `${index + 1}\n${formatSrtTimestamp(entry.startSec)} --> ${formatSrtTimestamp(entry.endSec)}\n${entry.text.trim()}\n`,
    )
    .join('\n')
}

/** 转义 ffmpeg `subtitles` 滤镜中的文件路径（兼容 Windows 盘符冒号与反斜杠）。 */
export function escapeSubtitlesFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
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
  /** 音频节点的台词正文，用于生成 SRT 字幕。 */
  text?: string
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
  /** 该镜头对应的字幕台词（来自连线的音频节点正文）。 */
  subtitleText?: string
}

/** 拼接结果：成片字节数、实际纳入的镜头数、命中缓存分片数与可选 SRT 字幕内容。 */
export interface RenderResult {
  bytes: Uint8Array
  segments: number
  cachedSegments?: number
  srt?: string
}

/** 构造 BGM 混音滤镜；启用 duckBgm 时使用 sidechaincompress 在有人声处自动压低背景音乐。 */
export function buildBgmMixFilter(volume: number, duckBgm = true): string {
  const safeVol = Number.isFinite(volume) ? Math.min(1, Math.max(0.01, volume)) : 0.2
  if (duckBgm) {
    return (
      `[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${safeVol.toFixed(2)}[bgm];` +
      '[0:a]asplit=2[main][sc];' +
      '[bgm][sc]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=400[ducked];' +
      '[main][ducked]amix=inputs=2:duration=first:dropout_transition=2,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a]'
    )
  }
  return (
    `[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${safeVol.toFixed(2)}[bgm];` +
    '[0:a][bgm]amix=inputs=2:duration=first:dropout_transition=2,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a]'
  )
}

/**
 * 清理指定缓存目录中超过保留时长或超出总容量上限的旧文件（按 mtimeMs LRU 淘汰）。
 * @param dir - 缓存目录路径。
 * @param options - 扩展名过滤、最大保留字节数（默认 500 MiB）与最大保留时长（默认 7 天）。
 * @returns 删除的文件数与释放的字节数。
 */
export function pruneCacheDir(
  dir: string,
  options: { ext?: string; maxBytes?: number; maxAgeMs?: number; now?: number } = {},
): { removedFiles: number; freedBytes: number } {
  if (!dir || !existsSync(dir)) return { removedFiles: 0, freedBytes: 0 }
  const ext = options.ext ?? '.mp4'
  const maxBytes = options.maxBytes ?? 500 * 1024 * 1024
  const maxAgeMs = options.maxAgeMs ?? 7 * 24 * 3600 * 1000
  const now = options.now ?? Date.now()
  const files: Array<{ path: string; size: number; mtimeMs: number }> = []
  for (const name of safeReadDir(dir)) {
    if (ext && !name.endsWith(ext)) continue
    const full = join(dir, name)
    try {
      const st = statSync(full)
      if (!st.isFile()) continue
      files.push({ path: full, size: st.size, mtimeMs: st.mtimeMs })
    } catch {
      // 文件可能已被并发清理，跳过。
    }
  }
  let removedFiles = 0
  let freedBytes = 0
  const alive: Array<{ path: string; size: number; mtimeMs: number }> = []
  for (const file of files) {
    if (maxAgeMs > 0 && now - file.mtimeMs > maxAgeMs) {
      try {
        rmSync(file.path, { force: true })
        removedFiles += 1
        freedBytes += file.size
      } catch {
        // 删除失败不阻断主流程。
      }
    } else {
      alive.push(file)
    }
  }
  let totalBytes = alive.reduce((sum, f) => sum + f.size, 0)
  if (maxBytes >= 0 && totalBytes > maxBytes) {
    alive.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const file of alive) {
      if (totalBytes <= maxBytes) break
      try {
        rmSync(file.path, { force: true })
        removedFiles += 1
        freedBytes += file.size
        totalBytes -= file.size
      } catch {
        // 删除失败不阻断主流程。
      }
    }
  }
  return { removedFiles, freedBytes }
}

/** 计算单个渲染分片的缓存键；任一素材或渲染参数变化都会失效。 */
export function buildSegmentCacheKey(
  segment: RenderSegment,
  spec: {
    width: number
    height: number
    targetDuration: number
    imageMotion: 'none' | 'kenburns'
    transition: 'none' | 'fade'
    normalizeAudio: boolean
    variant: number
  },
): string {
  const sig = (path?: string): string => {
    if (!path || !existsSync(path)) return ''
    const stat = statSync(path)
    return `${path}:${stat.size}:${Math.round(stat.mtimeMs)}`
  }
  const payload = {
    v: 1,
    kind: segment.kind,
    media: sig(segment.path),
    audio: sig(segment.audioPath),
    width: spec.width,
    height: spec.height,
    duration: Number(spec.targetDuration.toFixed(2)),
    imageMotion: spec.imageMotion,
    transition: spec.transition,
    normalizeAudio: spec.normalizeAudio,
    variant: segment.kind === 'image' && spec.imageMotion === 'kenburns' ? Math.abs(Math.trunc(spec.variant)) % 3 : 0,
  }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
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
): Array<{ shot: RenderShotInput; assetId: string; audioAssetId: string; subtitleText: string }> {
  const audio = shots
    .filter((shot) => shot.type === 'audio' && shot.refShotId)
    .slice()
    .sort((left, right) => left.seq - right.seq)
  return shots
    .filter((shot) => (shot.type === 'image' || shot.type === 'video') && shot.assetIds.length > 0)
    .slice()
    .sort((left, right) => left.seq - right.seq)
    .map((shot) => {
      const matchedAudio = audio.filter((row) => row.refShotId === shot.id)
      const withAsset = matchedAudio.find((row) => row.assetIds.length > 0)
      const subtitleText = (withAsset?.text ?? matchedAudio[0]?.text ?? '').trim()
      return {
        shot,
        assetId: shot.assetIds[shot.assetIds.length - 1] ?? '',
        audioAssetId: withAsset?.assetIds.slice(-1)[0] ?? '',
        subtitleText,
      }
    })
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
 * 为静态图片构造 FFmpeg Ken Burns 动态运镜滤镜链（推近 / 拉远 / 横移交替）。
 *
 * 先按目标画幅 2 倍尺寸缩放填充再做 `zoompan`，避免单像素舍入抖动。
 * @param width - 成片输出宽度（偶数）。
 * @param height - 成片输出高度（偶数）。
 * @param durationSec - 镜头持续秒数。
 * @param variant - 镜头序号，用于交替变换运镜方向。
 * @returns 可直接拼入 `-filter_complex` 的视频滤镜表达式数组。
 */
export function buildKenBurnsFilters(
  width: number,
  height: number,
  durationSec: number,
  variant: number,
): string[] {
  const frames = Math.max(2, Math.round(durationSec * RENDER_FPS))
  const preW = width * 2
  const preH = height * 2
  const mode = Math.abs(Math.trunc(variant)) % 3
  let zoomExpr: string
  let xExpr: string
  let yExpr: string
  if (mode === 0) {
    // 缓慢推近
    zoomExpr = `min(1.0+0.12*on/${frames},1.14)`
    xExpr = 'iw/2-(iw/zoom/2)'
    yExpr = 'ih/2-(ih/zoom/2)'
  } else if (mode === 1) {
    // 缓慢拉远
    zoomExpr = `max(1.12-0.12*on/${frames},1.0)`
    xExpr = 'iw/2-(iw/zoom/2)'
    yExpr = 'ih/2-(ih/zoom/2)'
  } else {
    // 轻微横向平移
    zoomExpr = '1.10'
    xExpr = `(iw-iw/zoom)*on/${frames}`
    yExpr = 'ih/2-(ih/zoom/2)'
  }
  return [
    `scale=${preW}:${preH}:force_original_aspect_ratio=increase`,
    `crop=${preW}:${preH}`,
    `zoompan=z='${zoomExpr}':x='${xExpr}':y='${yExpr}':d=${frames}:s=${width}x${height}:fps=${RENDER_FPS}`,
    'setsar=1',
    `fps=${RENDER_FPS}`,
    'format=yuv420p',
  ]
}

/** 构造可选的 FFmpeg 响度均衡滤镜片段；纯静音轨不做处理以免触发 NaN。 */
export function buildAudioNormalizeSuffix(enabled: boolean, hasRealAudio: boolean): string {
  return enabled && hasRealAudio ? ',loudnorm=I=-16:TP=-1.5:LRA=11' : ''
}

/** 按上限并发执行异步任务，并严格保持结果数组顺序。 */
export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const poolSize = Math.max(1, Math.min(Math.trunc(limit), items.length || 1))
  const runners = Array.from({ length: poolSize }, async () => {
    while (next < items.length) {
      const current = next
      next += 1
      results[current] = await worker(items[current], current)
    }
  })
  await Promise.all(runners)
  return results
}

/**
 * 构造多片段真实交叉叠化（`xfade` + `acrossfade`）的 FFmpeg `-filter_complex` 图。
 * 自动钳制叠化时长不超过最短镜头的一半，避免偏移为负导致渲染失败。
 * @param durations - 各片段实际时长（秒），至少需要 2 段。
 * @param desiredFadeSec - 期望的叠化秒数，默认 0.4。
 * @returns 滤镜图与输出标签；片段不足 2 段时返回 undefined。
 */
export function buildXfadeFilterGraph(
  durations: number[],
  desiredFadeSec = 0.4,
): { filterComplex: string; videoLabel: string; audioLabel: string; fadeSec: number } | undefined {
  if (durations.length < 2) return undefined
  const minDur = Math.min(...durations.map((d) => (Number.isFinite(d) && d > 0 ? d : MIN_STILL_SECONDS)))
  const fadeSec = Number(Math.max(0.1, Math.min(desiredFadeSec, minDur * 0.45)).toFixed(2))
  const vSteps: string[] = []
  const aSteps: string[] = []
  let acc = durations[0]
  let prevV = '[0:v]'
  let prevA = '[0:a]'
  for (let i = 1; i < durations.length; i += 1) {
    const outV = i === durations.length - 1 ? '[xv]' : `[xv${i}]`
    const outA = i === durations.length - 1 ? '[xa]' : `[xa${i}]`
    const offset = Math.max(0, acc - fadeSec).toFixed(2)
    vSteps.push(`${prevV}[${i}:v]xfade=transition=fade:duration=${fadeSec}:offset=${offset}${outV}`)
    aSteps.push(`${prevA}[${i}:a]acrossfade=d=${fadeSec}:c1=tri:c2=tri${outA}`)
    acc = Math.max(0, acc + durations[i] - fadeSec)
    prevV = outV
    prevA = outA
  }
  return {
    filterComplex: `${vSteps.join(';')};${aSteps.join(';')}`,
    videoLabel: '[xv]',
    audioLabel: '[xa]',
    fadeSec,
  }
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
  const { width, height } = resolveRenderSize(options.ratio, options.resolution)
  const transitionMode = options.transition === 'xfade' ? 'xfade' : options.transition === 'fade' ? 'fade' : 'none'
  const useFade = transitionMode === 'fade'
  const useKenBurns = options.imageMotion === 'kenburns'
  const normalizeAudio = options.normalizeAudio !== false
  const fadeDur = 0.35
  const dir = mkdtempSync(join(tmpdir(), 'dsh-canvas-render-'))
  try {
    const srtEntries: SrtEntry[] = []
    let cursorSec = 0
    let cachedSegments = 0
    let completed = 0
    const cacheDir = options.cacheDir?.trim()
    if (cacheDir) mkdirSync(cacheDir, { recursive: true })
    const total = segments.length
    options.onProgress?.(0, total)

    const encoded = await runWithConcurrency(segments, 2, async (segment, index) => {
      if (options.signal?.aborted) throw new Error('已取消成片导出')
      const output = join(dir, `part-${String(index + 1).padStart(3, '0')}.mp4`)
      const args: string[] = ['-y']
      const audioInfo = segment.audioPath ? probeMedia(bin, segment.audioPath) : undefined
      const videoInfo = segment.kind === 'video' ? probeMedia(bin, segment.path) : undefined

      let targetDuration = Math.max(
        MIN_STILL_SECONDS,
        Number.isFinite(segment.duration) && segment.duration > 0 ? segment.duration : MIN_STILL_SECONDS,
      )
      if (segment.kind === 'image') {
        if (audioInfo?.duration && audioInfo.duration > targetDuration) {
          targetDuration = audioInfo.duration + 0.1
        }
        if (!useKenBurns) args.push('-loop', '1', '-t', stillSeconds(targetDuration))
      } else if (videoInfo?.duration && videoInfo.duration > 0) {
        targetDuration = videoInfo.duration
      }
      const cacheKey = cacheDir
        ? buildSegmentCacheKey(segment, {
            width,
            height,
            targetDuration,
            imageMotion: useKenBurns ? 'kenburns' : 'none',
            transition: transitionMode === 'fade' ? 'fade' : 'none',
            normalizeAudio,
            variant: index,
          })
        : ''
      const cachedPart = cacheDir && cacheKey ? join(cacheDir, `${cacheKey}.mp4`) : ''
      if (cachedPart && existsSync(cachedPart)) {
        copyFileSync(cachedPart, output)
        cachedSegments += 1
        completed += 1
        options.onProgress?.(completed, total)
        return { output, duration: targetDuration, subtitleText: segment.subtitleText }
      }
      args.push('-i', segment.path)

      const vChain: string[] = segment.kind === 'image' && useKenBurns
        ? buildKenBurnsFilters(width, height, targetDuration, index)
        : [
            `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
            `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`,
            'setsar=1',
            `fps=${RENDER_FPS}`,
            'format=yuv420p',
          ]
      if (useFade && targetDuration > fadeDur * 2.2) {
        const outStart = Math.max(0, targetDuration - fadeDur).toFixed(2)
        vChain.push(`fade=t=in:st=0:d=${fadeDur}`, `fade=t=out:st=${outStart}:d=${fadeDur}`)
      }
      const videoFilter = `[0:v]${vChain.join(',')}[v]`
      let audioFilter: string

      if (segment.audioPath) {
        args.push('-i', segment.audioPath)
        const norm = buildAudioNormalizeSuffix(normalizeAudio, true)
        if (videoInfo?.hasAudio) {
          audioFilter =
            '[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.25[orig];' +
            '[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad[vo];' +
            `[orig][vo]amix=inputs=2:duration=first:dropout_transition=2,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo${norm},apad[a]`
        } else {
          audioFilter = `[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo${norm},apad[a]`
        }
      } else if (videoInfo?.hasAudio) {
        const norm = buildAudioNormalizeSuffix(normalizeAudio, true)
        audioFilter = `[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo${norm},apad[a]`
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
      if (cachedPart) {
        try {
          copyFileSync(output, cachedPart)
          if (cacheDir) pruneCacheDir(cacheDir, { ext: '.mp4' })
        } catch {
          // 缓存写入或清理失败不阻断本次成片导出。
        }
      }
      completed += 1
      options.onProgress?.(completed, total)
      return { output, duration: targetDuration, subtitleText: segment.subtitleText }
    })

    const parts = encoded.map((row) => row.output)
    const durations = encoded.map((row) => row.duration)
    const xfadeGraph = transitionMode === 'xfade' ? buildXfadeFilterGraph(durations, 0.4) : undefined
    encoded.forEach((row, idx) => {
      if (row.subtitleText && row.subtitleText.trim()) {
        srtEntries.push(...buildTimedSubtitleEntries(cursorSec, Math.max(0.5, row.duration - 0.1), row.subtitleText))
      }
      cursorSec += idx > 0 && xfadeGraph ? Math.max(0, row.duration - xfadeGraph.fadeSec) : row.duration
    })

    if (options.signal?.aborted) throw new Error('已取消成片导出')
    let currentFilm = join(dir, 'film-concat.mp4')
    if (xfadeGraph) {
      const xfadeArgs = ['-y']
      for (const part of parts) xfadeArgs.push('-i', part)
      xfadeArgs.push(
        '-filter_complex',
        xfadeGraph.filterComplex,
        '-map',
        xfadeGraph.videoLabel,
        '-map',
        xfadeGraph.audioLabel,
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
        '-movflags',
        '+faststart',
        currentFilm,
      )
      await runFfmpeg(bin, xfadeArgs, options.signal)
    } else {
      const listPath = join(dir, 'list.txt')
      writeFileSync(listPath, parts.map((part) => `file '${escapeConcatPath(part)}'`).join('\n'), 'utf8')
      await runFfmpeg(
        bin,
        ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', currentFilm],
        options.signal,
      )
    }

    const srt = buildSrtContent(srtEntries)
    if (options.burnSubtitles && srt) {
      const ass = buildAssContent(srtEntries, width, height, options.subtitleStyle ?? 'clean')
      const assPath = join(dir, 'subs.ass')
      writeFileSync(assPath, ass, 'utf8')
      const subbedFilm = join(dir, 'film-subbed.mp4')
      const escaped = escapeSubtitlesFilterPath(assPath)
      await runFfmpeg(
        bin,
        [
          '-y',
          '-i',
          currentFilm,
          '-vf',
          `ass='${escaped}'`,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '22',
          '-c:a',
          'copy',
          '-movflags',
          '+faststart',
          subbedFilm,
        ],
        options.signal,
      )
      currentFilm = subbedFilm
    }

    if (options.bgmPath && existsSync(options.bgmPath)) {
      const vol = typeof options.bgmVolume === 'number' && Number.isFinite(options.bgmVolume)
        ? Math.min(1, Math.max(0.01, options.bgmVolume))
        : 0.2
      const bgmFilm = join(dir, 'film-bgm.mp4')
      await runFfmpeg(
        bin,
        [
          '-y',
          '-i',
          currentFilm,
          '-stream_loop',
          '-1',
          '-i',
          options.bgmPath,
          '-filter_complex',
          buildBgmMixFilter(vol, options.duckBgm !== false),
          '-map',
          '0:v',
          '-map',
          '[a]',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-shortest',
          '-movflags',
          '+faststart',
          bgmFilm,
        ],
        options.signal,
      )
      currentFilm = bgmFilm
    }

    return {
      bytes: new Uint8Array(readFileSync(currentFilm)),
      segments: parts.length,
      cachedSegments,
      srt: srt || undefined,
    }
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

/**
 * 从视频末尾抽取最后一帧 PNG，供「尾帧接力下一镜」使用。
 * 若 `-sseof` 抽帧失败（如极短片段），则自动回退到首帧。
 * @param bin - ffmpeg 可执行文件路径或命令名。
 * @param input - 视频文件路径。
 * @returns PNG 字节；视频无法解码时返回 undefined。
 */
export async function extractVideoLastFrame(bin: string, input: string): Promise<Uint8Array | undefined> {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-canvas-lastframe-'))
  try {
    const output = join(dir, 'last-frame.png')
    await runFfmpeg(bin, [
      '-y',
      '-sseof',
      '-0.15',
      '-i',
      input,
      '-frames:v',
      '1',
      '-update',
      '1',
      output,
    ])
    return new Uint8Array(readFileSync(output))
  } catch {
    return extractVideoFrame(bin, input, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * 抽取视频 15% / 50% / 85% 三个关键帧（各 512px 宽）横向拼接成 1 张 PNG，
 * 供多模态模型一次评审开头/中段/结尾画质与一致性，较传视频流省 90%+ 视觉 Token。
 * @param bin - ffmpeg 可执行文件路径或命令名。
 * @param input - 视频文件路径。
 * @returns 拼图 PNG 字节；视频过短或失败时回退单帧抽取。
 */
export async function extractVideoKeyframesGrid(bin: string, input: string): Promise<Uint8Array | undefined> {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-canvas-kf-'))
  try {
    const info = probeMedia(bin, input)
    const dur = info.duration && info.duration > 0.6 ? info.duration : 3
    const points = [0.15, 0.5, 0.85].map((ratio) => Math.max(0.05, Math.min(dur - 0.05, dur * ratio)))
    const frames: string[] = []
    for (let i = 0; i < points.length; i += 1) {
      const out = join(dir, `f${i}.png`)
      await runFfmpeg(bin, [
        '-y',
        '-ss',
        points[i].toFixed(2),
        '-i',
        input,
        '-frames:v',
        '1',
        '-vf',
        'scale=512:288:force_original_aspect_ratio=decrease,pad=512:288:(ow-iw)/2:(oh-ih)/2:color=black',
        out,
      ])
      frames.push(out)
    }
    const gridOut = join(dir, 'grid.png')
    await runFfmpeg(bin, [
      '-y',
      '-i',
      frames[0],
      '-i',
      frames[1],
      '-i',
      frames[2],
      '-filter_complex',
      'hstack=inputs=3',
      gridOut,
    ])
    return new Uint8Array(readFileSync(gridOut))
  } catch {
    return extractVideoFrame(bin, input, 0.5)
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
