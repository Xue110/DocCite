import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { LoaderCircle } from 'lucide-react'
import { api, can, canAdmin, clearToken, getToken, type UserInfo } from '@shared/api'
import { consumeSsoTicket, redirectToPortal } from '@shared/sso'
import { FRONT_UI_URL } from '@/utils/env'
import { AdminShell, Denied } from '@/components/layout/AdminShell'
import LoginPage from '@/pages/login/LoginPage'
import { OverviewPage } from '@/pages/overview/OverviewPage'
import { SettingsPage } from '@/pages/settings/SettingsPage'
import { CategoriesPage } from '@/pages/categories/CategoriesPage'
import { VisionAdminPage } from '@/pages/vision/VisionAdminPage'
import { StorageAdminPage } from '@/pages/storage/StorageAdminPage'
import { KnowledgeAdminPage } from '@/pages/knowledge/KnowledgeAdminPage'
import { UsersPage } from '@/pages/users/UsersPage'
import { RolesPage } from '@/pages/roles/RolesPage'
import { AuditPage } from '@/pages/audit/AuditPage'
import { AgentRunsPage } from '@/pages/ops/AgentRunsPage'
import { BadCasesPage } from '@/pages/ops/BadCasesPage'
import { AutomationsPage } from '@/pages/automations/AutomationsPage'
import { LogsPage } from '@/pages/logs/LogsPage'
import { LogScreen } from '@/pages/logs/LogScreen'
import { AnnouncePage } from '@/pages/announce/AnnouncePage'

/** 后台单页应用：按权限码决定每个路由可进入的页面。 */
export function AdminApp({ user, onLogout }: { user: UserInfo; onLogout: () => void }) {
  const path = useLocation().pathname
  if (path.startsWith('/logs/screen')) {
    return can(user, 'admin.ops') ? <LogScreen /> : <AdminShell user={user} onLogout={onLogout}><Denied code="admin.ops" /></AdminShell>
  }
  let page = <Denied code="admin.overview" />
  if (path.startsWith('/settings')) page = can(user, 'admin.settings') ? <SettingsPage /> : <Denied code="admin.settings" />
  else if (path.startsWith('/categories')) page = can(user, 'admin.settings') ? <CategoriesPage /> : <Denied code="admin.settings" />
  else if (path.startsWith('/vision')) page = can(user, 'admin.vision') ? <VisionAdminPage /> : <Denied code="admin.vision" />
  else if (path.startsWith('/storage')) page = can(user, 'admin.storage') ? <StorageAdminPage /> : <Denied code="admin.storage" />
  else if (path.startsWith('/knowledge')) page = can(user, 'admin.knowledge') ? <KnowledgeAdminPage /> : <Denied code="admin.knowledge" />
  else if (path.startsWith('/users')) page = can(user, 'admin.users') ? <UsersPage /> : <Denied code="admin.users" />
  else if (path.startsWith('/roles')) page = can(user, 'admin.roles') ? <RolesPage /> : <Denied code="admin.roles" />
  else if (path.startsWith('/audit')) page = can(user, 'admin.audit') ? <AuditPage /> : <Denied code="admin.audit" />
  else if (path.startsWith('/agent-runs')) page = can(user, 'admin.ops') ? <AgentRunsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/bad-cases')) page = can(user, 'admin.ops') ? <BadCasesPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/ops')) page = <Navigate to="/agent-runs" replace />
  else if (path.startsWith('/automations')) page = can(user, 'admin.ops') ? <AutomationsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/logs')) page = can(user, 'admin.ops') ? <LogsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/announce')) page = can(user, 'admin.announce') ? <AnnouncePage /> : <Denied code="admin.announce" />
  else if (can(user, 'admin.overview')) page = <OverviewPage />
  else if (can(user, 'admin.knowledge')) page = <KnowledgeAdminPage />
  else if (can(user, 'admin.ops')) page = <AgentRunsPage />
  else if (can(user, 'admin.vision')) page = <VisionAdminPage />
  else if (can(user, 'admin.storage')) page = <StorageAdminPage />
  return <AdminShell user={user} onLogout={onLogout}>{page}</AdminShell>
}

/** 票据交接只执行一次：StrictMode 下引导 effect 会跑两遍，共享同一个换票 Promise，避免第二遍读不到已被抹掉的票据。 */
let ssoBootPromise: Promise<unknown> | null = null
function consumeSsoOnce() {
  if (!ssoBootPromise) {
    ssoBootPromise = consumeSsoTicket().catch((err) => {
      ssoBootPromise = null
      throw err
    })
  }
  return ssoBootPromise
}

/** 进入后台前的登录态校验：支持票据交接（前台切换管理员）、未登录显示登录页、普通账号自动转前台。 */
function AdminEntry() {
  const [user, setUser] = useState<UserInfo | null>(null)
  const [ready, setReady] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const onUnauthorized = () => {
      clearToken()
      setUser(null)
      setNotice('登录已过期，请重新登录')
    }
    window.addEventListener('doccite:unauthorized', onUnauthorized)
    return () => window.removeEventListener('doccite:unauthorized', onUnauthorized)
  }, [])

  useEffect(() => {
    let alive = true
    ;(async () => {
      // 1) 从前台选择「管理员」带票据跳来：先换取后台登录态
      try {
        await consumeSsoOnce()
      } catch {
        if (!alive) return
        clearToken()
        setNotice('登录状态交接失败，请重新登录')
      }
      if (!alive) return
      if (!getToken()) {
        setUser(null)
        setReady(true)
        return
      }
      // 2) 登录态校验：按账号权限决定能否进入后台
      try {
        const info = await api.me()
        if (!alive) return
        if (canAdmin(info)) {
          setNotice('')
          setUser(info)
        } else {
          // 没有后台权限的账号：带着登录态切到前台工作台，不让他停留在后台
          setNotice('当前账号没有后台权限，正在进入前台工作台...')
          try {
            await redirectToPortal(FRONT_UI_URL)
          } catch {
            clearToken()
            setUser(null)
            setNotice('当前账号没有后台管理权限，请使用管理员账号登录')
            setReady(true)
          }
          return
        }
      } catch {
        clearToken()
        setUser(null)
      }
      if (alive) setReady(true)
    })()
    return () => { alive = false }
  }, [])

  if (!ready) {
    return (
      <div className="auth-wrap">
        <div className="panel boot-card">
          <LoaderCircle size={20} className="spin" />
          <span>{notice || '正在校验身份与权限...'}</span>
        </div>
      </div>
    )
  }
  if (!user) {
    return <LoginPage notice={notice} onLoggedIn={(info) => { setNotice(''); setUser(info) }} />
  }
  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="*" element={<AdminApp user={user} onLogout={() => { setNotice(''); setUser(null) }} />} />
    </Routes>
  )
}

export default AdminEntry
