import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { LoaderCircle } from 'lucide-react'
import { api, can, canAdmin, clearToken, getToken, type UserInfo } from '@shared/api'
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
import { OpsPage } from '@/pages/ops/OpsPage'
import { AutomationsPage } from '@/pages/automations/AutomationsPage'
import { LogsPage } from '@/pages/logs/LogsPage'
import { LogScreen } from '@/pages/logs/LogScreen'
import { AnnouncePage } from '@/pages/announce/AnnouncePage'

/** 后台单页应用：按权限码决定每个路由可进入的页面。 */
export function AdminApp({ user }: { user: UserInfo }) {
  const path = useLocation().pathname
  if (path.startsWith('/logs/screen')) {
    return can(user, 'admin.ops') ? <LogScreen /> : <AdminShell user={user}><Denied code="admin.ops" /></AdminShell>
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
  else if (path.startsWith('/ops')) page = can(user, 'admin.ops') ? <OpsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/automations')) page = can(user, 'admin.ops') ? <AutomationsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/logs')) page = can(user, 'admin.ops') ? <LogsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/announce')) page = can(user, 'admin.announce') ? <AnnouncePage /> : <Denied code="admin.announce" />
  else if (can(user, 'admin.overview')) page = <OverviewPage />
  else if (can(user, 'admin.knowledge')) page = <KnowledgeAdminPage />
  else if (can(user, 'admin.ops')) page = <OpsPage />
  else if (can(user, 'admin.vision')) page = <VisionAdminPage />
  else if (can(user, 'admin.storage')) page = <StorageAdminPage />
  return <AdminShell user={user}>{page}</AdminShell>
}

/** 进入后台前的登录态校验：未登录显示登录页，非管理员提示无权限。 */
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

  const check = () => {
    if (!getToken()) {
      setUser(null)
      setReady(true)
      return () => undefined
    }
    let alive = true
    setReady(false)
    api.me()
      .then((info) => {
        if (!alive) return
        if (canAdmin(info)) {
          setUser(info)
        } else {
          clearToken()
          setUser(null)
          setNotice('当前账号没有后台管理权限，请使用管理员账号登录')
        }
      })
      .catch(() => {
        if (alive) {
          clearToken()
          setUser(null)
        }
      })
      .finally(() => {
        if (alive) setReady(true)
      })
    return () => { alive = false }
  }

  useEffect(check, [])

  if (!ready) {
    return (
      <div className="auth-wrap">
        <div className="panel boot-card">
          <LoaderCircle size={20} className="spin" />
          <span>正在校验后台权限...</span>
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
      <Route path="*" element={<AdminApp user={user} />} />
    </Routes>
  )
}

export default AdminEntry
