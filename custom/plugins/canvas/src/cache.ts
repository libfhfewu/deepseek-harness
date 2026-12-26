import { createHash } from 'node:crypto'
import type { Shot } from './types.ts'

/**
 * 为一次生成请求计算确定性参数指纹。
 *
 * 将节点类型、提示词、反向词、正文、时长、画幅/清晰度/模型/音色/语速与参考素材全部纳入摘要；
 * 任一参数变化都会生成不同指纹，避免错误复用旧结果。
 * @param shot - 目标节点。
 * @param modelKey - 实际解析到的模型或配置标识（如 profileId / model）。
 * @returns 64 位十六进制 sha256 摘要。
 */
export function buildGenerationFingerprint(shot: Shot, modelKey = ''): string {
  const payload = {
    type: shot.type,
    prompt: shot.prompt.trim(),
    negativePrompt: (shot.negativePrompt || '').trim(),
    text: shot.text.trim(),
    duration: Number(shot.duration || 0),
    size: shot.size || '',
    ratio: shot.params.ratio || '',
    resolution: shot.params.resolution || '',
    modelKey: modelKey.trim(),
    voice: shot.params.voice || '',
    speed: Number(shot.params.speed || 1),
    refShotId: shot.refShotId || '',
    refAssetId: shot.refAssetId || '',
    refAssetIds: Array.isArray(shot.refAssetIds) ? [...shot.refAssetIds].sort() : [],
  }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

/** 命中缓存后返回的可复用素材信息。 */
export interface ReusableCacheHit {
  sourceShotId: string
  assetIds: string[]
  fingerprint: string
}

/**
 * 在同项目镜头中查找参数指纹完全一致、已就绪且素材仍存在的结果。
 *
 * 仅在非强制重抽场景下调用，用来防止重复点击或批量生成重复消耗 API 额度。
 * @param shots - 同项目全部镜头。
 * @param target - 即将生成的镜头。
 * @param modelKey - 实际解析到的模型标识。
 * @param hasAsset - 判断素材文件是否真实存在的回调。
 * @returns 命中信息；未命中时返回 undefined。
 */
export function findReusableAsset(
  shots: Shot[],
  target: Shot,
  modelKey: string,
  hasAsset: (assetId: string) => boolean,
): ReusableCacheHit | undefined {
  const fingerprint = buildGenerationFingerprint(target, modelKey)
  for (const candidate of shots) {
    if (candidate.type !== target.type) continue
    if (candidate.status !== 'ready' || candidate.assetIds.length === 0) continue
    const validAssets = candidate.assetIds.filter((assetId) => hasAsset(assetId))
    if (validAssets.length === 0) continue
    if (buildGenerationFingerprint(candidate, modelKey) === fingerprint) {
      return {
        sourceShotId: candidate.id,
        assetIds: [validAssets[validAssets.length - 1]],
        fingerprint,
      }
    }
  }
  return undefined
}
