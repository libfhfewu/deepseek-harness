/** 小程序登录守卫与失效会话清理（零循环依赖，带防抖锁避免 reLaunch 并发冲突）。 */

const KEY_USER_TOKEN = 'wuli_user_token'
const KEY_CLIENT_TOKEN = 'wuli_client_token'
const KEY_DEVICE = 'wuli_bound_device'

let redirecting = false

/** 当前是否持有有效的本地登录或设备配对凭证。 */
export function hasLocalAuth(): boolean {
  const userToken = String(uni.getStorageSync(KEY_USER_TOKEN) || '').trim()
  const clientToken = String(uni.getStorageSync(KEY_CLIENT_TOKEN) || '').trim()
  return Boolean(userToken || clientToken)
}

/** 跳转到独立登录页（同一时刻只执行一次，避免微信 reLaunch 并发冲突）。 */
export function redirectToLogin(message?: string): void {
  const pages = getCurrentPages()
  const currentRoute = pages[pages.length - 1]?.route || ''
  if (currentRoute === 'pages/login/login' || redirecting) return
  redirecting = true
  if (message) {
    uni.showToast({ title: message, icon: 'none' })
  }
  uni.reLaunch({
    url: '/pages/login/login',
    complete: () => {
      setTimeout(() => {
        redirecting = false
      }, 300)
    },
  })
}

/** 校验当前页面是否已登录；未登录时安全重定向到登录页并返回 false。 */
export function ensureLoggedIn(): boolean {
  if (hasLocalAuth()) return true
  redirectToLogin()
  return false
}

/** 清理全部失效登录凭证并跳回登录页（收到服务端 401 时调用）。 */
export function clearAuthAndRedirect(message = '登录已过期，请重新登录'): void {
  uni.removeStorageSync(KEY_USER_TOKEN)
  uni.removeStorageSync(KEY_CLIENT_TOKEN)
  uni.removeStorageSync(KEY_DEVICE)
  redirectToLogin(message)
}
