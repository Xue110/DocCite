import { useState, type FormEvent } from 'react'
import { Button, Select } from 'antd'
import { ChevronRight, ShieldCheck } from 'lucide-react'
import type { UserInfo } from '@shared/api'

export type PortalRole = 'front' | 'back'

type Props = {
  /** 已通过账号密码/验证码校验的用户。 */
  user: UserInfo
  /** 默认选中的身份（当前所在端）。 */
  defaultRole?: PortalRole
  /** 表单外层样式，用于贴合所在端的登录卡片。 */
  className?: string
  /** 正在跳转到目标端时禁用表单。 */
  loading?: boolean
  /** 跳转失败时的中文提示。 */
  error?: string
  onSubmit: (role: PortalRole) => void
  /** 返回登录表单（同时清除本次登录态）。 */
  onBack: () => void
}

const ROLE_OPTIONS: { value: PortalRole; label: string }[] = [
  { value: 'front', label: '用户 · 前台工作台' },
  { value: 'back', label: '管理员 · 管理后台' },
]

/** 登录后的角色选择表单：就地替换登录表单，通过下拉框选择进入前台还是后台。 */
export default function RoleSelectForm({ user, defaultRole = 'front', className = 'panel auth-card stack', loading = false, error = '', onSubmit, onBack }: Props) {
  const [role, setRole] = useState<PortalRole>(defaultRole)
  const account = user.username || user.email || user.phone || '当前账号'

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    onSubmit(role)
  }

  return (
    <form className={className} onSubmit={handleSubmit}>
      <div>
        <p className="eyebrow">Choose workspace</p>
        <h1 className="auth-heading">选择进入身份</h1>
        <p className="auth-sub">
          账号 <strong className="role-select-account">{account}</strong> 同时具备「用户」与「管理员」权限，请选择本次要进入的工作台。
        </p>
      </div>
      <Select<PortalRole>
        size="large"
        value={role}
        disabled={loading}
        onChange={(value) => setRole(value)}
        options={ROLE_OPTIONS}
        style={{ width: '100%' }}
        aria-label="选择进入身份"
      />
      {error && <div className="auth-error">{error}</div>}
      <Button
        type="primary"
        htmlType="submit"
        className="auth-primary"
        disabled={loading}
        loading={loading}
        icon={loading ? undefined : role === 'back' ? <ShieldCheck size={16} /> : <ChevronRight size={16} />}
      >
        {loading ? '正在进入...' : role === 'back' ? '进入管理后台' : '进入前台工作台'}
      </Button>
      <Button htmlType="button" disabled={loading} onClick={onBack}>
        返回重新登录
      </Button>
    </form>
  )
}
