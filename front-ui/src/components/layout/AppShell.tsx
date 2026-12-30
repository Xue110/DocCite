import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Button, Input, Modal, message } from 'antd'
import { Bot, Camera, FileText, Gauge, Home, KeyRound, Library, LogOut, MessageSquare, Shield, Sparkles } from 'lucide-react'
import { api, can, canAdmin, clearToken, setTokens, type UserInfo } from '@shared/api'
import { maskPhone } from '@/pages/auth/LoginPage'
import { BACK_UI_URL } from '@/utils/env'

export function displayName(user?: UserInfo | null) {
  return user?.username || user?.email || user?.phone || '加载中...'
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
          {canAdmin(user) && <><div className="nav-label">系统管理</div><a href={BACK_UI_URL}><Shield size={16} />管理后台</a></>}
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
