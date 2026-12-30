import { useState, type FormEvent } from 'react'
import { Button, Input, message } from 'antd'
import { ShieldCheck, Sparkles } from 'lucide-react'
import { api, canAdmin, clearToken, setTokens, type UserInfo } from '@shared/api'
import { redirectToPortal } from '@shared/sso'
import RoleSelectForm, { type PortalRole } from '@shared/components/RoleSelectForm'
import { FRONT_UI_URL } from '@/utils/env'

type Props = {
  notice?: string
  onLoggedIn: (user: UserInfo) => void
}

/** 后台登录页：统一使用账号（邮箱 / 用户名 / 手机号）+ 密码登录，登录后按账号角色决定去向。 */
export default function LoginPage({ notice = '', onLoggedIn }: Props) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(notice)
  const [loading, setLoading] = useState(false)
  // 账号同时具备后台权限时，登录表单就地切换为角色选择表单
  const [pending, setPending] = useState<UserInfo | null>(null)
  const [entering, setEntering] = useState(false)
  const [roleError, setRoleError] = useState('')

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (!identifier.trim()) return setError('请输入账号（邮箱 / 用户名 / 手机号）')
    if (!password) return setError('请输入密码')
    setLoading(true)
    try {
      const pair = await api.login(identifier.trim(), password)
      setTokens(pair.access_token, pair.refresh_token)
      const me = await api.me()
      if (!canAdmin(me)) {
        // 没有后台权限的账号登录到后台地址：带着登录态跳去前台工作台
        message.info('当前账号没有后台权限，正在进入前台工作台...')
        try {
          await redirectToPortal(FRONT_UI_URL)
        } catch {
          clearToken()
          setError('当前账号没有后台权限，请前往前台工作台登录')
        }
        return
      }
      message.success('登录成功，请选择进入身份')
      setRoleError('')
      setPending(me)
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  async function onRoleSubmit(role: PortalRole) {
    if (role === 'back') {
      const me = pending
      setPending(null)
      if (me) onLoggedIn(me)
      return
    }
    setRoleError('')
    setEntering(true)
    try {
      message.success('正在进入前台工作台...')
      await redirectToPortal(FRONT_UI_URL)
    } catch (err) {
      setEntering(false)
      setRoleError(err instanceof Error ? err.message : '切换失败，请稍后重试')
    }
  }

  function backToLogin() {
    clearToken()
    setPending(null)
    setPassword('')
    setError('')
    setRoleError('')
    setEntering(false)
  }

  return (
    <div className="auth-wrap">
      {pending ? (
        <RoleSelectForm
          user={pending}
          defaultRole="back"
          className="panel auth-card stack admin-login-card"
          loading={entering}
          error={roleError}
          onSubmit={(role) => void onRoleSubmit(role)}
          onBack={backToLogin}
        />
      ) : (
        <form className="panel auth-card stack admin-login-card" onSubmit={onSubmit}>
          <div>
            <span className="brand-mark"><Sparkles size={20} /></span>
            <p className="eyebrow">DocCite Console</p>
            <h1 className="auth-heading"><ShieldCheck size={20} /> 登录 DocCite</h1>
          </div>
          <Input
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="邮箱 / 用户名 / 手机号"
            autoComplete="username"
            size="large"
          />
          <Input.Password
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="密码"
            autoComplete="current-password"
            size="large"
          />
          {error && <div className="auth-error">{error}</div>}
          <Button type="primary" htmlType="submit" size="large" block disabled={loading} loading={loading}>
            登录
          </Button>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="muted">没有后台权限？请前往前台登录</span>
            <a href={`${FRONT_UI_URL.replace(/\/+$/, '')}/login`}>前往前台登录</a>
          </div>
        </form>
      )}
    </div>
  )
}
