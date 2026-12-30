/** 移动端三套精致主题（暖白纸感 / 极光晴岚 / 曜石暗色）持久化工具。 */

const KEY_THEME = 'wuli_theme'

export type MobileTheme = 'light' | 'aurora' | 'dark'

export const THEME_OPTIONS: Array<{ value: MobileTheme; label: string; desc: string; swatch: string }> = [
  { value: 'light', label: '暖白纸感', desc: '米白纸面 · 森林墨绿', swatch: 'linear-gradient(135deg, #1B4D43, #3D8B78)' },
  { value: 'aurora', label: '极光晴岚', desc: '清透冰白 · 靛蓝翡翠', swatch: 'linear-gradient(135deg, #2563EB, #0EA5A4)' },
  { value: 'dark', label: '曜石暗色', desc: '深邃炭黑 · 薄荷微光', swatch: 'linear-gradient(135deg, #1E2926, #7EB5A6)' },
]

export function getTheme(): MobileTheme {
  const saved = String(uni.getStorageSync(KEY_THEME) || '')
  if (saved === 'dark' || saved === 'aurora') return saved
  return 'light'
}

export function themeClass(theme: MobileTheme): string {
  if (theme === 'dark') return 'theme-dark'
  if (theme === 'aurora') return 'theme-aurora'
  return ''
}

export function setTheme(theme: MobileTheme): void {
  uni.setStorageSync(KEY_THEME, theme)
  try {
    const isDark = theme === 'dark'
    const isAurora = theme === 'aurora'
    uni.setNavigationBarColor({
      frontColor: isDark ? '#ffffff' : '#000000',
      backgroundColor: isDark ? '#111312' : (isAurora ? '#F2F6FC' : '#F6F5F1'),
    })
    uni.setTabBarStyle({
      color: isDark ? '#848884' : (isAurora ? '#7B879B' : '#968F86'),
      selectedColor: isDark ? '#7EB5A6' : (isAurora ? '#2563EB' : '#1B4D43'),
      backgroundColor: isDark ? '#171A19' : '#FFFFFF',
      borderStyle: isDark ? 'black' : 'white',
    })
  } catch {
    // 非支持端静默忽略原生栏着色差异。
  }
}

export function toggleTheme(): MobileTheme {
  const cur = getTheme()
  const next: MobileTheme = cur === 'light' ? 'aurora' : (cur === 'aurora' ? 'dark' : 'light')
  setTheme(next)
  return next
}
