/** 移动端双主题（默认温润暖白纸感 / 可选曜石炭灰）持久化工具。 */

const KEY_THEME = 'wuli_theme'

export type MobileTheme = 'light' | 'dark'

export function getTheme(): MobileTheme {
  return uni.getStorageSync(KEY_THEME) === 'dark' ? 'dark' : 'light'
}

export function setTheme(theme: MobileTheme): void {
  uni.setStorageSync(KEY_THEME, theme)
  try {
    uni.setNavigationBarColor({
      frontColor: theme === 'dark' ? '#ffffff' : '#000000',
      backgroundColor: theme === 'dark' ? '#171717' : '#F5F4F0',
    })
    uni.setTabBarStyle({
      color: theme === 'dark' ? '#8C8881' : '#9C968E',
      selectedColor: theme === 'dark' ? '#7EB5A6' : '#1F4E46',
      backgroundColor: theme === 'dark' ? '#1D1D1B' : '#FAF9F6',
      borderStyle: theme === 'dark' ? 'black' : 'white',
    })
  } catch {
    // 非支持端静默忽略原生栏着色差异。
  }
}

export function toggleTheme(): MobileTheme {
  const next: MobileTheme = getTheme() === 'dark' ? 'light' : 'dark'
  setTheme(next)
  return next
}
