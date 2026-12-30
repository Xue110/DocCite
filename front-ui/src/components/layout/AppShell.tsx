import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Bot, Camera, FileText, Gauge, History, Home, Library, MessageSquare, Sparkles } from 'lucide-react'
import { api, can, clearToken, type UserInfo } from '@shared/api'
import { ProfileModal } from '@shared/components/ProfileModal'
import { SideMenu, type SideMenuItem } from '@shared/components/SideMenu'
import { TopBar } from '@shared/components/TopBar'
import { redirectToPortal } from '@shared/sso'
import { BACK_UI_URL } from '@/utils/env'

export function displayName(user?: UserInfo | null) {
  return user?.username || user?.email || user?.phone || '加载中...'
}

/** 面包屑：前台菜单均为一级，面包屑直接显示当前页面名称。 */
function frontCrumbs(pathname: string): string[] {
  switch (pathname) {
    case '/home':
      return ['首页']
    case '/chat':
      return ['智能问答']
    case '/agent':
      return ['智能助手']
    case '/vision':
      return ['视觉助手']
    case '/vision/history':
      return ['识别记录']
    case '/knowledge':
      return ['知识问答']
    case '/docs':
      return ['我的文档']
    case '/evals':
      return ['评测与费用']
    default:
      return []
  }
}

export function Shell({ children, user }: { children: ReactNode; user: UserInfo | null }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [mock, setMock] = useState(false)
  const [model, setModel] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  // 个人信息保存后先本地覆盖展示，避免整页刷新
  const [profilePatch, setProfilePatch] = useState<Partial<UserInfo>>({})
  const me = user ? { ...user, ...profilePatch } : null

  useEffect(() => {
    api.meta().then((meta) => {
      setMock(meta.mock_llm)
      setModel(meta.model)
    }).catch(() => undefined)
  }, [])

  // 前台统一使用一级菜单，平铺展示，不做分组折叠
  const menuItems = useMemo<SideMenuItem[]>(() => {
    const items: SideMenuItem[] = []
    if (can(user, 'portal.home')) items.push({ key: 'home', label: '首页', icon: Home, to: '/home' })
    if (can(user, 'chat.use')) items.push({ key: 'chat', label: '智能问答', icon: MessageSquare, to: '/chat' })
    if (can(user, 'vision.use')) {
      items.push({ key: 'vision', label: '视觉助手', icon: Camera, to: '/vision' })
      items.push({ key: 'vision-history', label: '识别记录', icon: History, to: '/vision/history' })
    }
    if (can(user, 'agent.use')) items.push({ key: 'agent', label: '智能助手', icon: Bot, to: '/agent' })
    if (can(user, 'knowledge.ask')) items.push({ key: 'knowledge', label: '知识问答', icon: Library, to: '/knowledge' })
    if (can(user, 'docs.manage')) items.push({ key: 'docs', label: '我的文档', icon: FileText, to: '/docs' })
    if (can(user, 'evals.view')) items.push({ key: 'evals', label: '评测与费用', icon: Gauge, to: '/evals' })
    return items
  }, [user])

  function logout() {
    // 先吊销刷新令牌（不阻塞界面），立即清除本地登录态并回到登录页
    void api.logout().catch(() => undefined)
    clearToken()
    navigate('/login', { replace: true })
  }

  return (
    <div className="app-shell user-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Sparkles size={20} /></span>
          <div>
            DocCite
            <span>企业知识工作台</span>
          </div>
        </div>
        <SideMenu items={menuItems} />
        <div className="sidebar-foot">
          <span className="model-chip">{mock ? '演示模型' : model || '真实模型'}</span>
        </div>
      </aside>
      <div className="shell-body">
        {me && (
          <TopBar
            user={me}
            portal="front"
            crumbs={frontCrumbs(pathname)}
            onProfile={() => setProfileOpen(true)}
            onLogout={logout}
            onSwitchPortal={(target) => {
              if (target === 'back') void redirectToPortal(BACK_UI_URL).catch(() => undefined)
            }}
          />
        )}
        <main className="main user-main">{children}</main>
      </div>
      {profileOpen && me && (
        <ProfileModal
          user={me}
          onClose={() => setProfileOpen(false)}
          onSaved={(patch) => setProfilePatch((prev) => ({ ...prev, ...patch }))}
        />
      )}
    </div>
  )
}
