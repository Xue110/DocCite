import { api, setTokens, type TokenPair } from '@shared/api'

/**
 * 切换角色/端：向后端申请一次性票据，带票据跳到目标端登录页换取该端登录态。
 * 前台（5173）与后台（5174）是两个独立域名，localStorage 不互通，所以用票据交接。
 */
export async function redirectToPortal(baseUrl: string) {
  const { code } = await api.createSsoTicket()
  const base = baseUrl.replace(/\/+$/, '')
  window.location.assign(`${base}/login?sso=${encodeURIComponent(code)}`)
}

/** 读取地址栏中的 sso 票据并换取登录态；换取后立刻从地址栏抹掉票据，避免留在历史记录里。 */
export async function consumeSsoTicket(): Promise<TokenPair | null> {
  const url = new URL(window.location.href)
  const code = url.searchParams.get('sso')
  if (!code) return null
  url.searchParams.delete('sso')
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  const pair = await api.exchangeSsoTicket(code)
  setTokens(pair.access_token, pair.refresh_token)
  return pair
}
