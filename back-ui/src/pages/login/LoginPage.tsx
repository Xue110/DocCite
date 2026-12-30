import { useState, type FormEvent } from 'react'
import { Button, Input, message } from 'antd'
import { ShieldCheck, Sparkles } from 'lucide-react'
import { api, canAdmin, clearToken, setTokens, type UserInfo } from '@shared/api'
import { FRONT_UI_URL } from '@/utils/env'

type Props = {
  notice?: string
  onLoggedIn: (user: UserInfo) => void
}

/** 后台独立登录页：仅支持账号（邮箱 / 用户名 / 手机号）+ 密码。 */
export default function LoginPage({ notice = '', onLoggedIn }: Props) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(notice)
  const [loading, setLoading] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (!identifier.trim()) return setError('请输入管理员账号（邮箱 / 用户名 / 手机号）')
    if (!password) return setError('请输入密码')
    setLoading(true)
    try {
      const pair = await api.login(identifier.trim(), password)
      setTokens(pair.access_token, pair.refresh_token)
      const me = await api.me()
      if (!canAdmin(me)) {
        clearToken()
        throw new Error('该账号没有后台管理权限，请使用管理员账号登录')
      }
      message.success('登录成功')
      onLoggedIn(me)
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-wrap">
      <form className="panel auth-card stack admin-login-card" onSubmit={onSubmit}>
        <div>
          <span className="brand-mark"><Sparkles size={20} /></span>
          <p className="eyebrow">DocCite Console</p>
          <h1 className="auth-heading"><ShieldCheck size={20} /> 管理控制台登录</h1>
          <p className="auth-sub">使用管理员账号登录，管理模型与密钥、视觉服务、用户权限和系统日志。</p>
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
          登录后台
        </Button>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="muted">仅管理员账号可进入</span>
          <a href={FRONT_UI_URL}>返回前台</a>
        </div>
      </form>
    </div>
  )
}
