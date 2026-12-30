import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Button, Input, Modal, Segmented, message } from 'antd'
import { Bot, Camera, Check, FileText, Gauge, Home, KeyRound, Library, LogOut, MessageSquare, Shield, Sparkles } from 'lucide-react'
import { api, can, canAdmin, clearToken, setTokens, type UserInfo } from './api'

type LoginMode = 'sms' | 'password' | 'register'
const PHONE_RE = /^1[3-9]\d{9}$/

function maskPhone(phone?: string | null) {
  if (!phone || phone.length < 7) return phone || ''
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`
}

function displayName(user?: UserInfo | null) {
  return user?.username || user?.email || user?.phone || '加载中...'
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
      message.success(mode === 'register' ? '注册成功，已自动登录' : '登录成功')
      navigate(canAdmin(me) && portal === 'admin' ? '/admin' : '/home')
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

export function Shell({ children, user }: { children: ReactNode; user: UserInfo | null }) {
  const navigate = useNavigate()
  const [mock, setMock] = useState(false)
  const [model, setModel] = useState('')
  const [pwdOpen, setPwdOpen] = useState(false)
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [smsCode, setSmsCode] = useState('')
  const [codeBusy, setCodeBusy] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [pwdBusy, setPwdBusy] = useState(false)
  const hasPhone = Boolean(user?.phone)

  useEffect(() => {
    api.meta().then((meta) => {
      setMock(meta.mock_llm)
      setModel(meta.model)
    }).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (countdown <= 0) return undefined
    const timer = window.setInterval(() => setCountdown((value) => (value > 0 ? value - 1 : 0)), 1000)
    return () => window.clearInterval(timer)
  }, [countdown])

  async function logout() {
    try { await api.logout() } catch { /* 吊销失败也清除本地登录态 */ }
    clearToken()
    navigate('/login')
  }

  async function sendChangePasswordCode() {
    if (!user?.phone) return
    setCodeBusy(true)
    try {
      const result = await api.sendSmsCode(user.phone, 'change_password')
      message.success(result.stub ? `已发送（本地测试验证码 ${result.dev_code || '123456'}）` : `验证码已发送至 ${maskPhone(user.phone)}`)
      setCountdown(result.interval_seconds || 60)
    } catch (err) {
      message.error(err instanceof Error ? err.message : '发送验证码失败')
    } finally {
      setCodeBusy(false)
    }
  }

  function resetPwdForm() {
    setOldPwd('')
    setNewPwd('')
    setSmsCode('')
    setCountdown(0)
  }

  async function submitPassword() {
    if (hasPhone && smsCode.trim().length < 4) {
      message.error('请输入绑定手机号收到的短信验证码')
      return
    }
    if (!hasPhone && !oldPwd) {
      message.error('请输入原密码')
      return
    }
    if (newPwd.length < 6) {
      message.error('新密码至少需要 6 位')
      return
    }
    setPwdBusy(true)
    try {
      const pair = await api.changePassword(oldPwd, newPwd, smsCode.trim())
      setTokens(pair.access_token, pair.refresh_token)
      message.success('密码已修改，其他设备的登录态已失效')
      setPwdOpen(false)
      resetPwdForm()
    } catch (err) {
      message.error(err instanceof Error ? err.message : '修改密码失败')
    } finally {
      setPwdBusy(false)
    }
  }

  return (
    <div className="app-shell user-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Sparkles size={20} /></span>
          <div>
            DocCite
            <span>{displayName(user)}</span>
          </div>
        </div>
        <nav className="nav">
          <div className="nav-label">工作空间</div>
          {can(user, 'portal.home') && <NavLink to="/home"><Home size={16} />首页</NavLink>}
          {can(user, 'chat.use') && <NavLink to="/chat"><MessageSquare size={16} />智能问答</NavLink>}
          {can(user, 'vision.use') && <NavLink to="/vision"><Camera size={16} />视觉助手</NavLink>}
          {can(user, 'knowledge.ask') && <NavLink to="/knowledge"><Library size={16} />知识问答</NavLink>}
          {can(user, 'docs.manage') && <NavLink to="/docs"><FileText size={16} />我的文档</NavLink>}
          {can(user, 'agent.use') && <NavLink to="/agent"><Bot size={16} />智能助手</NavLink>}
          {can(user, 'evals.view') && <NavLink to="/evals"><Gauge size={16} />评测与费用</NavLink>}
          {canAdmin(user) && <><div className="nav-label">系统管理</div><NavLink to="/admin"><Shield size={16} />管理后台</NavLink></>}
        </nav>
        <div className="sidebar-foot">
          <span className="model-chip">{mock ? '演示模型' : model || '真实模型'}</span>
          <div className="row">
            <Button onClick={() => setPwdOpen(true)} title="修改密码"><KeyRound size={15} />改密</Button>
            <Button onClick={() => void logout()}><LogOut size={16} />退出</Button>
          </div>
        </div>
      </aside>
      <main className="main user-main">{children}</main>
      {pwdOpen && (
        <Modal
          open
          title="修改密码"
          footer={null}
          onCancel={() => { if (!pwdBusy) { setPwdOpen(false); resetPwdForm() } }}
          width={430}
        >
          <div className="stack">
            <p className="muted">
              {hasPhone
                ? `需要验证绑定手机号 ${maskPhone(user?.phone)} 收到的短信验证码；修改成功后其他设备的登录态会立即失效。`
                : '修改成功后，其他设备的登录态会立即失效。当前账号未绑定手机号，需校验原密码。'}
            </p>
            {hasPhone && (
              <div className="row" style={{ gap: 8 }}>
                <Input
                  value={smsCode}
                  maxLength={6}
                  onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="短信验证码"
                  style={{ flex: 1 }}
                />
                <Button disabled={codeBusy || countdown > 0} onClick={() => void sendChangePasswordCode()} style={{ minWidth: 118 }}>
                  {codeBusy ? '发送中...' : countdown > 0 ? `${countdown}s 后重发` : '获取验证码'}
                </Button>
              </div>
            )}
            <Input.Password value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} placeholder={hasPhone ? '原密码（选填）' : '原密码'} />
            <Input.Password value={newPwd} onChange={(e) => setNewPwd(e.target.value)} placeholder="新密码（至少 6 位）" />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button disabled={pwdBusy} onClick={() => { setPwdOpen(false); resetPwdForm() }}>取消</Button>
              <Button
                type="primary"
                disabled={pwdBusy || newPwd.length < 6 || (hasPhone && smsCode.length < 4) || (!hasPhone && !oldPwd)}
                onClick={() => void submitPassword()}
              >
                {pwdBusy ? '保存中...' : '确认修改'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
