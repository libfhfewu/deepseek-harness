/**
 * 移动端统一媒体交互辅助：
 * - 图片全屏预览与一键保存到手机相册
 * - 视频一键下载并保存到手机相册（自动处理小程序相册权限引导）
 * - 选择拍照/相册图片并上传至 Relay 中转获取签名直链（供图生图 / 图生视频首帧使用）
 */

import { resolveFileUrl, uploadFileBase64 } from '../api/relay'
import { copyTextWithToast } from './format'

/** 全屏预览单张或多张图片。 */
export function previewMediaImage(rawUrl: string, allUrls?: string[]): void {
  const current = resolveFileUrl(rawUrl)
  if (!current) return
  const urls = allUrls?.length ? allUrls.map(resolveFileUrl).filter(Boolean) : [current]
  uni.previewImage({ urls, current })
}

function guideAlbumPermission(): void {
  uni.showModal({
    title: '需要相册权限',
    content: '请在小程序设置中允许「保存到相册」后重试。',
    confirmText: '去设置',
    success: (m) => {
      if (m.confirm) uni.openSetting({})
    },
  })
}

/** 将远端签名图片下载并保存到手机相册（非小程序端自动降级为复制链接）。 */
export function saveMediaImageToAlbum(rawUrl: string): void {
  const url = resolveFileUrl(rawUrl)
  if (!url) return
  // #ifdef MP-WEIXIN
  uni.showLoading({ title: '正在保存…' })
  uni.downloadFile({
    url,
    success: (dl) => {
      if (dl.statusCode < 200 || dl.statusCode >= 300 || !dl.tempFilePath) {
        uni.hideLoading()
        uni.showToast({ title: '图片下载失败', icon: 'none' })
        return
      }
      uni.saveImageToPhotosAlbum({
        filePath: dl.tempFilePath,
        success: () => {
          uni.hideLoading()
          uni.showToast({ title: '已保存到相册', icon: 'success' })
        },
        fail: (err) => {
          uni.hideLoading()
          const msg = String(err.errMsg || '')
          if (msg.includes('auth') || msg.includes('deny')) guideAlbumPermission()
          else uni.showToast({ title: '保存失败，可点击预览后长按保存', icon: 'none' })
        },
      })
    },
    fail: () => {
      uni.hideLoading()
      uni.showToast({ title: '网络下载失败', icon: 'none' })
    },
  })
  // #endif
  // #ifndef MP-WEIXIN
  copyTextWithToast(url, '已复制图片链接')
  // #endif
}

/** 将远端签名视频下载并保存到手机相册（非小程序端自动降级为复制链接）。 */
export function saveMediaVideoToAlbum(rawUrl: string): void {
  const url = resolveFileUrl(rawUrl)
  if (!url) return
  // #ifdef MP-WEIXIN
  uni.showLoading({ title: '正在下载视频…' })
  uni.downloadFile({
    url,
    success: (dl) => {
      if (dl.statusCode < 200 || dl.statusCode >= 300 || !dl.tempFilePath) {
        uni.hideLoading()
        uni.showToast({ title: '视频下载失败', icon: 'none' })
        return
      }
      uni.saveVideoToPhotosAlbum({
        filePath: dl.tempFilePath,
        success: () => {
          uni.hideLoading()
          uni.showToast({ title: '视频已保存到相册', icon: 'success' })
        },
        fail: (err) => {
          uni.hideLoading()
          const msg = String(err.errMsg || '')
          if (msg.includes('auth') || msg.includes('deny')) guideAlbumPermission()
          else uni.showToast({ title: '保存失败，可复制视频链接下载', icon: 'none' })
        },
      })
    },
    fail: () => {
      uni.hideLoading()
      uni.showToast({ title: '网络下载失败', icon: 'none' })
    },
  })
  // #endif
  // #ifndef MP-WEIXIN
  copyTextWithToast(url, '已复制视频链接')
  // #endif
}

export interface UploadedReferenceImage {
  localPath: string
  filename: string
  signedPath: string
}

/** 拍照或从相册选一张图，上传至 Relay 并返回本地预览路径与签名直链（供图生图 / 图生视频首帧使用）。 */
export function pickAndUploadReferenceImage(): Promise<UploadedReferenceImage | null> {
  return new Promise((resolve, reject) => {
    uni.chooseImage({
      count: 1,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: async (res) => {
        const localPath = res.tempFilePaths?.[0]
        if (!localPath) {
          resolve(null)
          return
        }
        // #ifdef MP-WEIXIN
        uni.showLoading({ title: '上传参考图…' })
        try {
          const base64 = await new Promise<string>((ok, fail) => {
            uni.getFileSystemManager().readFile({
              filePath: localPath,
              encoding: 'base64',
              success: (r) => ok(String(r.data || '')),
              fail: (e) => fail(new Error(e.errMsg || '读取图片失败')),
            })
          })
          const ext = localPath.toLowerCase().endsWith('.png') ? 'png' : 'jpg'
          const uploaded = await uploadFileBase64({
            filename: `ref-${Date.now()}.${ext}`,
            mime: ext === 'png' ? 'image/png' : 'image/jpeg',
            base64,
          })
          uni.hideLoading()
          resolve({ localPath, filename: uploaded.filename, signedPath: uploaded.signedPath })
        } catch (err) {
          uni.hideLoading()
          reject(err)
        }
        // #endif
        // #ifndef MP-WEIXIN
        uni.showToast({ title: '请在微信小程序内上传本地参考图', icon: 'none' })
        resolve(null)
        // #endif
      },
      fail: () => resolve(null),
    })
  })
}
