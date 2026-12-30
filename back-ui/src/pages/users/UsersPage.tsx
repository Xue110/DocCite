import { useEffect, useState } from 'react'
import { Button, Input, Modal } from 'antd'
import { UserPlus, Users } from 'lucide-react'
import { SearchSelect } from '@shared/components/SearchSelect'
import { EmptyRow, PageHead, Toast } from '@/components/Parts'
import { api, type RoleItem, type UserInfo } from '@shared/api'
import { STATUS_LABEL } from '@/utils/labels'

export function UsersPage() {
  const [users, setUsers] = useState<UserInfo[]>([])
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [createOpen, setCreateOpen] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [creating, setCreating] = useState(false)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  async function refresh() {
    setUsers(await api.adminUsers())
    setRoles(await api.adminRoles())
  }
  useEffect(() => { refresh().catch((err) => notify(err instanceof Error ? err.message : '用户加载失败', 'danger')) }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const roleOptions = roles.length ? roles : [
    { id: 1, code: 'user', name: '普通用户', description: '', builtin: true, permissions: [] },
    { id: 2, code: 'editor', name: '知识编辑', description: '', builtin: true, permissions: [] },
    { id: 3, code: 'admin', name: '管理员', description: '', builtin: true, permissions: [] },
  ]
  const visible = users.filter((user) => {
    const keyword = query.trim().toLowerCase()
    const label = `${user.username || ''} ${user.email || ''} ${user.phone || ''}`.toLowerCase()
    const hit = !keyword || label.includes(keyword)
    return hit && (roleFilter === 'all' || user.role === roleFilter) && (statusFilter === 'all' || user.status === statusFilter)
  })

  async function submitCreate() {
    if (creating) return
    setCreating(true)
    try {
      const created = await api.createUser(newEmail.trim(), newPassword)
      await refresh()
      notify(`已创建账号 ${created.username || created.email || created.phone}（初始角色：普通用户）。`)
      setCreateOpen(false)
      setNewEmail('')
      setNewPassword('')
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建失败', 'danger')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead icon={<Users size={22} />} title="用户管理" desc="按邮箱、角色和状态筛选用户，并调整角色或启用状态。" extra={<Button type="primary" onClick={() => setCreateOpen(true)}><UserPlus size={15} />新增用户</Button>} />
      <section className="panel admin-card stack">
        <div className="admin-toolbar">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索用户名 / 邮箱 / 手机号" />
          <SearchSelect
            value={roleFilter}
            options={[{ value: 'all', label: '全部角色' }, ...roleOptions.map((role) => ({ value: role.code, label: role.name }))]}
            onChange={setRoleFilter}
          />
          <SearchSelect
            value={statusFilter}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'active', label: '正常' },
              { value: 'disabled', label: '停用' },
            ]}
            onChange={setStatusFilter}
          />
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>账号</th>
                <th>角色</th>
                <th>状态</th>
                <th>调整角色</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && <EmptyRow cols={6} text="没有匹配的用户" />}
              {visible.map((user) => (
                <tr key={user.id}>
                  <td>{user.id}</td>
                  <td>
                    <div>{user.username || user.email || user.phone || `用户 ${user.id}`}</div>
                    {(user.phone || (user.username && user.email)) && (
                      <div className="muted">{[user.phone ? `手机 ${user.phone}` : '', user.username && user.email ? user.email : ''].filter(Boolean).join(' · ')}</div>
                    )}
                  </td>
                  <td><span className="status-pill">{roleOptions.find((role) => role.code === user.role)?.name || user.role}</span></td>
                  <td><span className={`status-pill ${user.status}`}>{STATUS_LABEL[user.status] || user.status}</span></td>
                  <td>
                    <SearchSelect
                      value={user.role}
                      options={roleOptions.map((role) => ({ value: role.code, label: role.name }))}
                      onChange={async (nextRole) => {
                        try {
                          await api.updateUser(user.id, { role: nextRole })
                          await refresh()
                          notify(`已将 ${user.username || user.email || user.phone} 的角色更新为 ${roleOptions.find((role) => role.code === nextRole)?.name || nextRole}。`)
                        } catch (err) {
                          notify(err instanceof Error ? err.message : '更新失败', 'danger')
                        }
                      }}
                    />
                  </td>
                  <td className="admin-actions">
                    <Button type={user.status === 'active' ? 'primary' : 'default'} danger={user.status === 'active'} onClick={async () => {
                      try {
                        const next = user.status === 'active' ? 'disabled' : 'active'
                        await api.updateUser(user.id, { status: next })
                        await refresh()
                        notify(next === 'disabled' ? `已停用 ${user.username || user.email || user.phone}。` : `已启用 ${user.username || user.email || user.phone}。`)
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '更新失败', 'danger')
                      }
                    }}>{user.status === 'active' ? '停用' : '启用'}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">共 {visible.length} 人，全部用户 {users.length} 人。</p>
      </section>
      {createOpen && (
        <Modal
          open
          title="新增用户"
          footer={null}
          onCancel={() => { if (!creating) setCreateOpen(false) }}
          width={440}
        >
          <div className="stack">
            <p className="muted">自助注册默认关闭，由管理员在这里开通账号；新账号初始角色为普通用户，创建后可在列表调整角色。</p>
            <label>邮箱<Input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="name@company.com" /></label>
            <label>初始密码<Input.Password value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="至少 6 位" /></label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button disabled={creating} onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="primary" disabled={creating || !newEmail.trim() || newPassword.length < 6} onClick={() => void submitCreate()}>
                {creating ? '创建中...' : '创建账号'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
