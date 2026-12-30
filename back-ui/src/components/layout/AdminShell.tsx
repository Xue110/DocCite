import { useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Activity, AlertTriangle, BookOpen, Bot, CalendarClock, Camera, HardDrive, KeyRound, LayoutDashboard,
  LibraryBig, Megaphone, MessagesSquare, Monitor, ScrollText, ShieldCheck, SlidersHorizontal, Sparkles, Tags,
  UserCog, Users,
} from 'lucide-react'
import { api, can, clearToken, type UserInfo } from '@shared/api'
import { ProfileModal } from '@shared/components/ProfileModal'
import { SideMenu, type SideMenuItem } from '@shared/components/SideMenu'
import { TopBar } from '@shared/components/TopBar'
import { redirectToPortal } from '@shared/sso'
import { FRONT_UI_URL } from '@/utils/env'

/** 面包屑：按路由给出「分组 / 页面」路径，供顶栏左侧展示。 */
function backCrumbs(pathname: string): string[] {
  if (pathname === '/') return ['总览']
  if (pathname.startsWith('/settings')) return ['平台配置', '模型与密钥']
  if (pathname.startsWith('/vision')) return ['平台配置', '视觉识别服务']
  if (pathname.startsWith('/storage')) return ['平台配置', '图片存储']
  if (pathname.startsWith('/knowledge')) return ['知识与内容', '知识库管理']
  if (pathname.startsWith('/categories')) return ['知识与内容', '文档分类管理']
  if (pathname.startsWith('/announce')) return ['知识与内容', '公告']
  if (pathname.startsWith('/users')) return ['用户与权限', '用户管理']
  if (pathname.startsWith('/roles')) return ['用户与权限', '角色与权限']
  if (pathname.startsWith('/logs/screen')) return ['日志监控大屏']
  if (pathname.startsWith('/audit')) return ['系统监测', '会话与调用']
  if (pathname.startsWith('/agent-runs') || pathname.startsWith('/ops')) return ['系统监测', '智能助手']
  if (pathname.startsWith('/bad-cases')) return ['系统监测', '坏例反馈']
  if (pathname.startsWith('/automations')) return ['系统监测', '周期任务与节假日']
  if (pathname.startsWith('/logs')) return ['系统监测', '系统日志']
  return []
}

export function AdminShell({ children, user }: { children: ReactNode; user: UserInfo }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [profileOpen, setProfileOpen] = useState(false)
  const [profilePatch, setProfilePatch] = useState<Partial<UserInfo>>({})
  const me = { ...user, ...profilePatch }

  const menuItems = useMemo<SideMenuItem[]>(() => {
    const items: SideMenuItem[] = []
    if (can(user, 'admin.overview')) items.push({ key: 'overview', label: '总览', icon: LayoutDashboard, to: '/' })
    // 监控大屏紧跟在总览下方，作为独立入口
    if (can(user, 'admin.ops')) items.push({ key: 'logs-screen', label: '日志监控大屏', icon: Monitor, to: '/logs/screen' })

    const platform: SideMenuItem[] = []
    if (can(user, 'admin.settings')) platform.push({ key: 'settings', label: '模型与密钥', icon: KeyRound, to: '/settings' })
    if (can(user, 'admin.vision')) platform.push({ key: 'vision', label: '视觉识别服务', icon: Camera, to: '/vision' })
    if (can(user, 'admin.storage')) platform.push({ key: 'storage', label: '图片存储', icon: HardDrive, to: '/storage' })
    if (platform.length) items.push({ key: 'platform', label: '平台配置', icon: SlidersHorizontal, children: platform })

    const content: SideMenuItem[] = []
    if (can(user, 'admin.knowledge')) content.push({ key: 'knowledge', label: '知识库管理', icon: BookOpen, to: '/knowledge' })
    if (can(user, 'admin.settings')) content.push({ key: 'categories', label: '文档分类管理', icon: Tags, to: '/categories' })
    if (can(user, 'admin.announce')) content.push({ key: 'announce', label: '公告', icon: Megaphone, to: '/announce' })
    if (content.length) items.push({ key: 'content', label: '知识与内容', icon: LibraryBig, children: content })

    const access: SideMenuItem[] = []
    if (can(user, 'admin.users')) access.push({ key: 'users', label: '用户管理', icon: Users, to: '/users' })
    if (can(user, 'admin.roles')) access.push({ key: 'roles', label: '角色与权限', icon: ShieldCheck, to: '/roles' })
    if (access.length) items.push({ key: 'access', label: '用户与权限', icon: UserCog, children: access })

    // 系统监测：会话、助手、坏例、任务与日志统一收在一个多级菜单下
    const monitoring: SideMenuItem[] = []
    if (can(user, 'admin.audit')) monitoring.push({ key: 'audit', label: '会话与调用', icon: MessagesSquare, to: '/audit' })
    if (can(user, 'admin.ops')) {
      monitoring.push({ key: 'agent-runs', label: '智能助手', icon: Bot, to: '/agent-runs' })
      monitoring.push({ key: 'bad-cases', label: '坏例反馈', icon: AlertTriangle, to: '/bad-cases' })
      monitoring.push({ key: 'automations', label: '周期任务与节假日', icon: CalendarClock, to: '/automations' })
      monitoring.push({ key: 'logs', label: '系统日志', icon: ScrollText, to: '/logs' })
    }
    if (monitoring.length) items.push({ key: 'monitoring', label: '系统监测', icon: Activity, children: monitoring })

    return items
  }, [user])

  async function logout() {
    try { await api.logout() } catch { /* 吊销失败也清除本地登录态 */ }
    clearToken()
    navigate('/login')
  }

  return (
    <div className="app-shell admin-shell">
      <aside className="sidebar admin-sidebar">
        <div className="brand">
          <span className="brand-mark"><Sparkles size={20} /></span>
          <div>
            DocCite 后台
            <span>管理控制台</span>
          </div>
        </div>
        <SideMenu items={menuItems} />
        <div className="sidebar-foot">
          <span className="model-chip admin-chip">管理控制台</span>
        </div>
      </aside>
      <div className="shell-body">
        <TopBar
          user={me}
          portal="back"
          crumbs={backCrumbs(pathname)}
          onProfile={() => setProfileOpen(true)}
          onLogout={() => void logout()}
          onSwitchPortal={(target) => {
            if (target === 'front') void redirectToPortal(FRONT_UI_URL).catch(() => undefined)
          }}
        />
        <main className="main admin-main">{children}</main>
      </div>
      {profileOpen && (
        <ProfileModal
          user={me}
          onClose={() => setProfileOpen(false)}
          onSaved={(patch) => setProfilePatch((prev) => ({ ...prev, ...patch }))}
        />
      )}
    </div>
  )
}

export function Denied({ code }: { code: string }) {
  return (
    <div className="panel stack">
      <h1 className="page-title"><ShieldCheck size={22} />无权访问</h1>
      <p className="muted">当前角色缺少权限：{code}</p>
    </div>
  )
}
