import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Input, Segmented, message } from 'antd'
import { Bot, Check, Home, Shield, Sparkles } from 'lucide-react'
import { api, canAdmin, clearToken, setTokens } from '@shared/api'
import { BACK_UI_URL } from '@/utils/env'

export type LoginMode = 'sms' | 'password' | 'register'

export const PHONE_RE = /^1[3-9]\d{9}$/

export function maskPhone(phone?: string | null) {
  if (!phone || phone.length < 7) return phone || ''
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`
}

export function AuthPage() {
  const navigate = useNavigate()
  const [portal, setPortal] = useState<'user' | 'admin'>('user')
  const [mode, setMode] = useState<LoginMode>('sms')
  const [allowRegistration, setAllowRegistration] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [sending, setSending] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [devHint, setDevHint] = useState('')

  useEffect(() => {
    api.meta().then((meta) => setAllowRegistration(Boolean(meta.allow_registration))).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (countdown <= 0) return undefined
    const timer = window.setInterval(() => setCountdown((value) => (value > 0 ? value - 1 : 0)), 1000)
    return () => window.clearInterval(timer)
  }, [countdown])

  function switchPortal(next: 'user' | 'admin') {
    setPortal(next)
    setError('')
    setCode('')
    setDevHint('')
    if (next === 'admin') {
      setMode('password')
      setIdentifier('admin@example.com')
      setPassword('admin1234')
    } else {
      setMode('sms')
      setIdentifier('')
      setPassword('')
    }
  }

  function fillDemo(kind: 'demo' | 'editor' | 'admin') {
    setPortal(kind === 'admin' ? 'admin' : 'user')
    setMode('password')
    setError('')
    setIdentifier(kind === 'demo' ? 'demo@example.com' : kind === 'editor' ? 'editor@example.com' : 'admin@example.com')
    setPassword(kind === 'demo' ? 'demo1234' : kind === 'editor' ? 'editor1234' : 'admin1234')
  }

  async function sendCode(scene: 'login' | 'register') {
    if (!PHONE_RE.test(phone.trim())) {
      setError('请输入正确的 11 位手机号')
      return
    }
    setSending(true)
    setError('')
    try {
      const result = await api.sendSmsCode(phone.trim(), scene)
      message.success(result.stub ? '已发送（本地测试模式）' : '验证码已发送，请注意查收')
      setDevHint(result.stub && result.dev_code ? `测试模式验证码：${result.dev_code}` : '')
      setCountdown(result.interval_seconds || 60)
    } catch (err) {
      setError(err instanceof Error ? err.message : '发送验证码失败')
    } finally {
      setSending(false)
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (mode === 'sms' || mode === 'register') {
      if (!PHONE_RE.test(phone.trim())) return setError('请输入正确的 11 位手机号')
      if (code.trim().length < 4) return setError('请输入短信验证码')
    }
    if (mode === 'register') {
      if (username.trim().length < 2) return setError('用户名至少需要 2 个字符')
      if (password.length < 6) return setError('密码至少需要 6 位')
    }
    if (mode === 'password') {
      if (!identifier.trim()) return setError('请输入邮箱、手机号或用户名')
      if (!password) return setError('请输入密码')
    }
    setLoading(true)
    try {
      const result =
        mode === 'sms'
          ? await api.loginWithPhone(phone.trim(), code.trim())
          : mode === 'register'
            ? await api.registerWithPhone(phone.trim(), code.trim(), username.trim(), password)
            : await api.login(identifier.trim(), password)
      setTokens(result.access_token, result.refresh_token)
      const me = await api.me()
      if (portal === 'admin' && !canAdmin(me)) {
        clearToken()
        throw new Error('这个账号没有后台权限')
      }
      if (portal === 'admin') {
        message.success('管理员登录成功，正在进入后台...')
        window.location.assign(BACK_UI_URL)
        return
      }
      message.success(mode === 'register' ? '注册成功，已自动登录' : '登录成功')
      navigate('/home')
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  const isCodeMode = mode === 'sms' || mode === 'register'
  const primaryText = loading
    ? '处理中...'
    : mode === 'register'
      ? '注册并进入'
      : mode === 'sms'
        ? '验证码登录'
        : '登录'

  return (
    <div className="auth-wrap">
      <div className="auth-layout">
        <section className="auth-showcase">
          <div className="brand">
            <span className="brand-mark"><Sparkles size={21} /></span>
            <div>DocCite<span>Enterprise Knowledge Platform</span></div>
          </div>
          <div>
            <span className="auth-showcase-kicker"><Sparkles size={13} /> 企业文档问答平台</span>
            <h2>让每一份知识<br />都能被准确回答</h2>
            <p className="auth-showcase-lead">
              统一检索共享与个人文档，回答可溯源到原文段落；模型、权限与调用审计集中在后台治理。
            </p>
            <div className="auth-feature-list">
              <div className="auth-feature"><Check size={15} /> 引用可回原文，回答有据可查</div>
              <div className="auth-feature"><Shield size={15} /> 个人文档隔离，后台按权限码控制</div>
              <div className="auth-feature"><Bot size={15} /> 智能助手，写入动作先确认</div>
            </div>
          </div>
          <div className="auth-showcase-foot">DocCite · 员工工作台 &amp; 管理控制台</div>
        </section>
        <section className="auth-form-side">
          <form className="panel auth-card stack" onSubmit={onSubmit}>
            <div>
              <p className="eyebrow">Welcome back</p>
              <h1 className="auth-heading">{portal === 'admin' ? '管理控制台登录' : mode === 'register' ? '注册新账号' : '登录工作台'}</h1>
              <p className="auth-sub">
                {portal === 'admin'
                  ? '管理员请使用邮箱账号与密码登录。'
                  : mode === 'register'
                    ? '使用手机号验证码注册，设置用户名与登录密码。'
                    : '手机号验证码登录，或使用邮箱 / 手机号 / 用户名 + 密码登录。'}
              </p>
            </div>
            <Segmented
              block
              className="auth-portal-tabs"
              value={portal}
              onChange={(value) => switchPortal(value as 'user' | 'admin')}
              options={[
                { value: 'user', label: <span className="auth-portal-option"><Home size={15} />前台登录</span> },
                { value: 'admin', label: <span className="auth-portal-option"><Shield size={15} />后台登录</span> },
              ]}
            />
            {portal === 'user' && (
              <Segmented
                block
                value={mode === 'register' ? 'password' : mode}
                onChange={(value) => {
                  setError('')
                  setMode(value as 'sms' | 'password')
                }}
                options={[
                  { value: 'sms', label: '验证码登录' },
                  { value: 'password', label: '密码登录' },
                ]}
              />
            )}
            {isCodeMode && (
              <>
                <Input
                  value={phone}
                  maxLength={11}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                  placeholder="手机号"
                  autoComplete="tel"
                />
                <div className="row" style={{ gap: 8 }}>
                  <Input
                    value={code}
                    maxLength={6}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="短信验证码"
                    autoComplete="one-time-code"
                    style={{ flex: 1 }}
                  />
                  <Button
                    disabled={sending || countdown > 0}
                    onClick={() => void sendCode(mode === 'register' ? 'register' : 'login')}
                    style={{ minWidth: 118 }}
                  >
                    {sending ? '发送中...' : countdown > 0 ? `${countdown}s 后重发` : '获取验证码'}
                  </Button>
                </div>
                {devHint && <span className="muted">{devHint}</span>}
              </>
            )}
            {mode === 'register' && (
              <>
                <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="用户名（2-30 位，登录后展示）" maxLength={30} />
                <Input.Password value={password} onChange={(e) => setPassword(e.target.value)} placeholder="设置登录密码（至少 6 位）" autoComplete="new-password" />
              </>
            )}
            {mode === 'password' && (
              <>
                <Input
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={portal === 'admin' ? '管理员邮箱' : '邮箱 / 手机号 / 用户名'}
                  autoComplete="username"
                />
                <Input.Password value={password} onChange={(e) => setPassword(e.target.value)} placeholder="密码" autoComplete="current-password" />
              </>
            )}
            {error && <div className="auth-error">{error}</div>}
            <Button type="primary" htmlType="submit" className="auth-primary" disabled={loading} loading={loading}>
              {!loading && <Sparkles size={16} />}{primaryText}
            </Button>
            {portal === 'user' && allowRegistration && (
              <Button
                onClick={() => {
                  setError('')
                  setCode('')
                  setMode(mode === 'register' ? 'sms' : 'register')
                }}
              >
                {mode === 'register' ? '已有账号，去登录' : '没有账号，用手机号注册'}
              </Button>
            )}
            {portal === 'user' && !allowRegistration && (
              <span className="muted">自助注册已关闭，账号由管理员统一开通</span>
            )}
            <div className="auth-demo">
              <span className="auth-demo-label">演示账号 · 点击填入（密码登录）</span>
              <div className="auth-demo-accounts">
                <button type="button" onClick={() => fillDemo('demo')}>demo 员工</button>
                <button type="button" onClick={() => fillDemo('editor')}>editor 编辑</button>
                <button type="button" onClick={() => fillDemo('admin')}>admin 管理员</button>
              </div>
            </div>
          </form>
        </section>
      </div>
    </div>
  )
}
