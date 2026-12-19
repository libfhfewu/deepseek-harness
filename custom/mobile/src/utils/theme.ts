/** 移动端双主题（曜石深色 / 温润浅色）持久化工具。 */

const KEY_THEME = 'wuli_theme'

export type MobileTheme = 'dark' | 'light'

export function getTheme(): MobileTheme {
  return uni.getStorageSync(KEY_THEME) === 'light' ? 'light' : 'dark'
}

export function setTheme(theme: MobileTheme): void {
  uni.setStorageSync(KEY_THEME, theme)
  try {
    uni.setNavigationBarColor({
      frontColor: theme === 'light' ? '#000000' : '#ffffff',
      backgroundColor: theme === 'light' ? '#f6f7fb' : '#080a0f',
    })
    uni.setTabBarStyle({
      color: theme === 'light' ? '#64748b' : '#7f8ba1',
      selectedColor: theme === 'light' ? '#0d9488' : '#34d399',
      backgroundColor: theme === 'light' ? '#ffffff' : '#141823',
      borderStyle: theme === 'light' ? 'white' : 'black',
    })
  } catch {
    // 非支持端静默忽略原生栏着色差异。
  }
}

export function toggleTheme(): MobileTheme {
  const next: MobileTheme = getTheme() === 'light' ? 'dark' : 'light'
  setTheme(next)
  return next
}
