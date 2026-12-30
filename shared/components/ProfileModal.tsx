import { useEffect, useState } from 'react'
import { Button, Input, Modal, message } from 'antd'
import { KeyRound, ShieldCheck, UserRound } from 'lucide-react'
import { api, setTokens, type UserInfo } from '@shared/api'
import { userRoleLabels } from '@shared/roles'

const USERNAME_RE = /^[\w\u4e00-\u9fa5.-]{2,30}$/
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function maskPhoneNumber(phone?: string | null) {
  if (!phone || phone.length < 7) return phone || ''
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`
}

/**
 * 个人信息弹窗：查看账号信息、修改用户名与邮箱，以及修改登录密码。
 * 前台与后台共用；修改资料后通过 onSaved 回传最新字段，父组件同步侧边栏展示。
 */
export function ProfileModal({
  user,
  onClose,
  onSaved,
}: {
  user: UserInfo
  onClose: () => void
  onSaved?: (patch: { username: string; email: string | null }) => void
}) {
  const [username, setUsername] = useState(user.username || '')
  const [email, setEmail] = useState(user.email || '')
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileError, setProfileError] = useState('')

  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [smsCode, setSmsCode] = useState('')
  const [codeBusy, setCodeBusy] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [pwdBusy, setPwdBusy] = useState(false)
  const [pwdError, setPwdError] = useState('')

  const hasPhone = Boolean(user.phone)
  const trimmedUsername = username.trim()
  const trimmedEmail = email.trim().toLowerCase()
  const profileDirty = trimmedUsername !== (user.username || '') || trimmedEmail !== (user.email || '').toLowerCase()
  const profileValid = USERNAME_RE.test(trimmedUsername) && (!trimmedEmail || EMAIL_RE.test(trimmedEmail))

  useEffect(() => {
    if (countdown <= 0) return undefined
    const timer = window.setInterval(() => setCountdown((value) => (value > 0 ? value - 1 : 0)), 1000)
    return () => window.clearInterval(timer)
  }, [countdown])

  async function saveProfile() {
    if (profileBusy) return
    setProfileError('')
    if (!USERNAME_RE.test(trimmedUsername)) {
      setProfileError('用户名需为 2-30 位中英文、数字、下划线或短横线')
      return
    }
    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setProfileError('请输入正确的邮箱地址')
      return
    }
    setProfileBusy(true)
    try {
      const result = await api.updateProfile({ username: trimmedUsername, email: trimmedEmail })
      const nextEmail = result.email ?? null
      setUsername(result.username)
      setEmail(nextEmail || '')
      onSaved?.({ username: result.username, email: nextEmail })
      message.success('个人信息已保存')
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setProfileBusy(false)
    }
  }

  async function sendChangePasswordCode() {
    if (!user.phone) return
    setCodeBusy(true)
    setPwdError('')
    try {
      const result = await api.sendSmsCode(user.phone, 'change_password')
      message.success(result.stub ? `已发送（本地测试验证码 ${result.dev_code || '123456'}）` : `验证码已发送至 ${maskPhoneNumber(user.phone)}`)
      setCountdown(result.interval_seconds || 60)
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : '发送验证码失败')
    } finally {
      setCodeBusy(false)
    }
  }

  async function submitPassword() {
    if (pwdBusy) return
    if (hasPhone && smsCode.trim().length < 4) {
      setPwdError('请输入绑定手机号收到的短信验证码')
      return
    }
    if (!hasPhone && !oldPwd) {
      setPwdError('请输入原密码')
      return
    }
    if (newPwd.length < 6) {
      setPwdError('新密码至少需要 6 位')
      return
    }
    setPwdBusy(true)
    setPwdError('')
    try {
      const pair = await api.changePassword(oldPwd, newPwd, smsCode.trim())
      setTokens(pair.access_token, pair.refresh_token)
      setOldPwd('')
      setNewPwd('')
      setSmsCode('')
      setCountdown(0)
      message.success('密码已修改，其他设备的登录态已失效')
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : '修改密码失败')
    } finally {
      setPwdBusy(false)
    }
  }

  return (
    <Modal
      open
      title={<span className="profile-modal-title"><UserRound size={17} />个人信息</span>}
      footer={null}
      width={560}
      onCancel={() => { if (!profileBusy && !pwdBusy) onClose() }}
      maskClosable={false}
      destroyOnHidden
      styles={{ body: { maxHeight: '74vh', overflowY: 'auto', paddingTop: 10 } }}
    >
      <div className="profile-sheet">
        <section className="profile-section">
          <div className="profile-section-head">
            <strong><UserRound size={15} />基本信息</strong>
            <span className="muted">用于登录与展示，邮箱也会用于共享文档通知</span>
          </div>
          <div className="profile-readonly-row">
            <span className="profile-readonly-cell">
              <small>账号角色</small>
              <strong>{userRoleLabels(user).join(' · ')}</strong>
            </span>
            <span className="profile-readonly-cell">
              <small>绑定手机</small>
              <strong>{user.phone ? maskPhoneNumber(user.phone) : '未绑定'}</strong>
            </span>
          </div>
          <label className="profile-field">
            <span>用户名</span>
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="2-30 位中英文、数字、下划线或短横线"
              maxLength={30}
              disabled={profileBusy}
            />
          </label>
          <label className="profile-field">
            <span>邮箱</span>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="用于登录与接收共享通知，可留空"
              autoComplete="email"
              disabled={profileBusy}
            />
          </label>
          {profileError && <p className="danger profile-error">{profileError}</p>}
          <div className="row profile-actions">
            <Button
              type="primary"
              disabled={profileBusy || !profileValid || !profileDirty}
              loading={profileBusy}
              onClick={() => void saveProfile()}
            >
              保存基本信息
            </Button>
          </div>
        </section>

        <section className="profile-section">
          <div className="profile-section-head">
            <strong><KeyRound size={15} />修改密码</strong>
            <span className="muted">
              {hasPhone
                ? `需要验证绑定手机号 ${maskPhoneNumber(user.phone)} 收到的短信验证码；修改成功后其他设备的登录态会立即失效。`
                : '修改成功后其他设备的登录态会立即失效。当前账号未绑定手机号，需校验原密码。'}
            </span>
          </div>
          {hasPhone && (
            <div className="row profile-code-row">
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
          <Input.Password
            value={oldPwd}
            onChange={(e) => setOldPwd(e.target.value)}
            placeholder={hasPhone ? '原密码（选填）' : '原密码'}
            autoComplete="current-password"
          />
          <Input.Password
            value={newPwd}
            onChange={(e) => setNewPwd(e.target.value)}
            placeholder="新密码（至少 6 位）"
            autoComplete="new-password"
          />
          {pwdError && <p className="danger profile-error">{pwdError}</p>}
          <div className="row profile-actions">
            <Button
              type="primary"
              disabled={pwdBusy || newPwd.length < 6 || (hasPhone ? smsCode.length < 4 : !oldPwd)}
              loading={pwdBusy}
              onClick={() => void submitPassword()}
            >
              {pwdBusy ? '保存中...' : '确认修改密码'}
            </Button>
          </div>
        </section>

        <p className="profile-foot muted"><ShieldCheck size={13} />个人信息仅用于 DocCite 平台内的账号展示与登录。</p>
      </div>
    </Modal>
  )
}
