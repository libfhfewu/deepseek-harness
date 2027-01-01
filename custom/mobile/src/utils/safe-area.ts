/**
 * 统一顶部安全区计算：
 * - 微信小程序按右上角胶囊按钮底部自动避让，确保自定义导航栏不与胶囊打架；
 * - H5/其他平台返回紧凑的固定上边距，避免顶部出现大块纯色空白。
 */
export function getHeaderTopPaddingPx(fallbackH5 = 18): number {
  // #ifdef MP-WEIXIN
  try {
    const getMenu = (uni as { getMenuButtonBoundingClientRect?: () => { bottom?: number } }).getMenuButtonBoundingClientRect
    const rect = typeof getMenu === 'function' ? getMenu() : undefined
    if (rect && typeof rect.bottom === 'number' && rect.bottom > 0) {
      return Math.round(rect.bottom + 8)
    }
    const sys = uni.getSystemInfoSync()
    return Math.round((sys.statusBarHeight || 24) + 12)
  } catch {
    return 44
  }
  // #endif
  // #ifndef MP-WEIXIN
  return fallbackH5
  // #endif
}
