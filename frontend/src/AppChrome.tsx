import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Button, Input, Modal, Segmented, message } from 'antd'
import { Bot, Camera, Check, FileText, Gauge, Home, KeyRound, Library, LogOut, MessageSquare, Shield, Sparkles } from 'lucide-react'
import { api, can, canAdmin, clearToken, setTokens, type UserInfo } from './api'

export function AuthPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('demo@example.com')
  const [password, setPassword] = useState('demo1234')
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [portal, setPortal] = useState<'user' | 'admin'>('user')
  const [allowRegistration, setAllowRegistration] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api.meta().then((meta) => setAllowRegistration(Boolean(meta.allow_registration))).catch(() => undefined)
  }, [])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      const result = mode === 'register' ? await api.register(email, password) : await api.login(email, password)
      setTokens(result.access_token, result.refresh_token)
      const me = await api.me()
      if (portal === 'admin' && !canAdmin(me)) {
        clearToken()
        throw new Error('这个账号没有后台权限')
      }
      navigate(canAdmin(me) && portal === 'admin' ? '/admin' : '/home')
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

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
              <h1 className="auth-heading">{portal === 'admin' ? '管理控制台登录' : '登录工作台'}</h1>
              <p className="auth-sub">使用企业账号继续，或切换下方入口。</p>
            </div>
            <Segmented
              block
              className="auth-portal-tabs"
              value={portal}
              onChange={(value) => {
                const next = value as 'user' | 'admin'
                setPortal(next)
                setEmail(next === 'user' ? 'demo@example.com' : 'admin@example.com')
                setPassword(next === 'user' ? 'demo1234' : 'admin1234')
                setMode('login')
              }}
              options={[
                { value: 'user', label: <span className="auth-portal-option"><Home size={15} />前台登录</span> },
                { value: 'admin', label: <span className="auth-portal-option"><Shield size={15} />后台登录</span> },
              ]}
            />
            <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="邮箱" />
            <Input.Password value={password} onChange={(e) => setPassword(e.target.value)} placeholder="密码，至少 6 位" />
            {error && <div className="auth-error">{error}</div>}
            <Button type="primary" htmlType="submit" className="auth-primary" disabled={loading}><Sparkles size={16} />{loading ? '处理中...' : mode === 'register' ? '注册并进入' : '登录'}</Button>
            {portal === 'user' && allowRegistration && (
              <Button onClick={() => setMode(mode === 'register' ? 'login' : 'register')}>
                {mode === 'register' ? '已有账号，去登录' : '没有账号，去注册'}
              </Button>
            )}
            {portal === 'user' && !allowRegistration && (
              <span className="muted">自助注册已关闭，账号由管理员统一开通</span>
            )}
            <div className="auth-demo">
              <span className="auth-demo-label">演示账号 · 点击填入</span>
              <div className="auth-demo-accounts">
                <button type="button" onClick={() => { setPortal('user'); setEmail('demo@example.com'); setPassword('demo1234'); setMode('login') }}>demo 员工</button>
                <button type="button" onClick={() => { setPortal('user'); setEmail('editor@example.com'); setPassword('editor1234'); setMode('login') }}>editor 编辑</button>
                <button type="button" onClick={() => { setPortal('admin'); setEmail('admin@example.com'); setPassword('admin1234'); setMode('login') }}>admin 管理员</button>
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
  const [pwdBusy, setPwdBusy] = useState(false)

  useEffect(() => {
    api.meta().then((meta) => {
      setMock(meta.mock_llm)
      setModel(meta.model)
    }).catch(() => undefined)
  }, [])

  async function logout() {
    try { await api.logout() } catch { /* 吊销失败也清除本地登录态 */ }
    clearToken()
    navigate('/login')
  }

  async function submitPassword() {
    setPwdBusy(true)
    try {
      const pair = await api.changePassword(oldPwd, newPwd)
      setTokens(pair.access_token, pair.refresh_token)
      message.success('密码已修改，其他设备的登录态已失效')
      setPwdOpen(false)
      setOldPwd('')
      setNewPwd('')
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
            <span>{user?.email || '加载中...'}</span>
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
        <Modal open title="修改密码" footer={null} onCancel={() => { if (!pwdBusy) setPwdOpen(false) }} width={420}>
          <div className="stack">
            <p className="muted">修改成功后，其他设备的登录态会立即失效。</p>
            <Input.Password value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} placeholder="原密码" />
            <Input.Password value={newPwd} onChange={(e) => setNewPwd(e.target.value)} placeholder="新密码（至少 6 位）" />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button disabled={pwdBusy} onClick={() => setPwdOpen(false)}>取消</Button>
              <Button type="primary" disabled={pwdBusy || !oldPwd || newPwd.length < 6} onClick={() => void submitPassword()}>
                {pwdBusy ? '保存中...' : '确认修改'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
