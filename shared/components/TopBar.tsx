import { ChevronDown, ChevronRight, LogOut, ShieldCheck, UserRound } from 'lucide-react'
import { canAdmin, type UserInfo } from '@shared/api'
import { userRoleLabels } from '@shared/roles'

export type PortalKey = 'front' | 'back'

type Props = {
  user: UserInfo
  /** 当前所在端：前台工作台 / 管理后台 */
  portal: PortalKey
  /** 面包屑路径（不含端名，端名由组件自动补在最前） */
  crumbs: string[]
  onProfile: () => void
  onLogout: () => void
  /** 有后台权限的账号可在前台与后台身份之间切换 */
  onSwitchPortal?: (target: PortalKey) => void
}

function displayName(user: UserInfo) {
  return user.username || user.email || user.phone || '当前账号'
}

/** 顶栏：左侧面包屑，右侧头像 + 用户名 + 角色，悬浮展开个人信息 / 切换角色 / 退出。 */
export function TopBar({ user, portal, crumbs, onProfile, onLogout, onSwitchPortal }: Props) {
  const name = displayName(user)
  const initial = name.trim().charAt(0).toUpperCase() || 'D'
  const admin = canAdmin(user)
  const contact = user.email || user.phone || '未绑定邮箱 / 手机'
  const roleText = userRoleLabels(user).join(' · ')
  const root = portal === 'front' ? '工作台' : '管理后台'
  const switches: { key: PortalKey; label: string; desc: string }[] = [
    { key: 'front', label: '用户 · 前台工作台', desc: '问答、文档与智能助手' },
  ]
  if (admin) switches.push({ key: 'back', label: '管理员 · 管理后台', desc: '模型、用户与权限管理' })

  return (
    <header className={`topbar ${portal === 'back' ? 'topbar-admin' : ''}`}>
      <nav className="breadcrumb" aria-label="面包屑">
        <span className="breadcrumb-root">{root}</span>
        {crumbs.map((item, index) => (
          <span
            key={`${item}-${index}`}
            className={`breadcrumb-item ${index === crumbs.length - 1 ? 'current' : ''}`}
          >
            <ChevronRight size={13} className="breadcrumb-sep" />
            {item}
          </span>
        ))}
      </nav>

      <div className="topbar-user">
        <div className="user-trigger" tabIndex={0} aria-label="账号菜单">
          <span className="user-avatar">{initial}</span>
          <span className="user-meta">
            <strong>{name}</strong>
            <em title={roleText}>{roleText}</em>
          </span>
          <ChevronDown size={15} className="user-caret" />

          <div className="user-panel" role="menu">
            <div className="user-panel-card">
              <div className="user-panel-head">
                <span className="user-avatar user-avatar-lg">{initial}</span>
                <div className="user-panel-ident">
                  <strong>{name}</strong>
                  <small>{contact}</small>
                </div>
              </div>
              <div className="user-panel-role">
                <span>当前角色</span>
                <b>{roleText}</b>
              </div>

              <div className="user-panel-sep" />
              <button type="button" className="user-panel-item" role="menuitem" onClick={onProfile}>
                <UserRound size={15} />
                <span>个人信息</span>
              </button>

              {admin && (
                <>
                  <div className="user-panel-sep" />
                  <p className="user-panel-label">切换角色</p>
                  {switches.map((item) => {
                    const current = item.key === portal
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="menuitem"
                        className={`user-panel-item user-panel-switch ${current ? 'current' : ''}`}
                        disabled={current}
                        onClick={() => {
                          if (!current) onSwitchPortal?.(item.key)
                        }}
                      >
                        {item.key === 'back' ? <ShieldCheck size={15} /> : <UserRound size={15} />}
                        <span className="user-panel-switch-body">
                          <strong>{item.label}</strong>
                          <small>{item.desc}</small>
                        </span>
                        {current && <i>当前</i>}
                      </button>
                    )
                  })}
                </>
              )}

              <div className="user-panel-sep" />
              <button type="button" className="user-panel-item danger" role="menuitem" onClick={onLogout}>
                <LogOut size={15} />
                <span>退出登录</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </header>
  )
}
