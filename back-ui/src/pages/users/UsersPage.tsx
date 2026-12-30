import { useEffect, useState } from 'react'
import { Button, Input, Modal, Select } from 'antd'
import { Pencil, UserPlus, Users } from 'lucide-react'
import { SearchSelect } from '@shared/components/SearchSelect'
import { EmptyRow, PageHead, Toast } from '@/components/Parts'
import { api, type RoleItem, type UserInfo } from '@shared/api'
import { userRoleCodes } from '@shared/roles'
import { STATUS_LABEL } from '@/utils/labels'

type EditForm = {
  id: number
  account: string
  username: string
  email: string
  phone: string
  password: string
  roles: string[]
}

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
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newRoles, setNewRoles] = useState<string[]>(['user'])
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<EditForm | null>(null)
  const [saving, setSaving] = useState(false)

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
    { id: 1, code: 'user', name: '体验人员', description: '', builtin: true, permissions: [] },
    { id: 2, code: 'editor', name: '知识编辑', description: '', builtin: true, permissions: [] },
    { id: 3, code: 'admin', name: '管理员', description: '', builtin: true, permissions: [] },
  ]
  const roleName = (code: string) => roleOptions.find((role) => role.code === code)?.name || code
  const roleSelectOptions = roleOptions.map((role) => ({ value: role.code, label: role.name }))

  const visible = users.filter((user) => {
    const keyword = query.trim().toLowerCase()
    const label = `${user.username || ''} ${user.email || ''} ${user.phone || ''}`.toLowerCase()
    const hit = !keyword || label.includes(keyword)
    const rolesOfUser = userRoleCodes(user)
    return hit && (roleFilter === 'all' || rolesOfUser.includes(roleFilter)) && (statusFilter === 'all' || user.status === statusFilter)
  })

  async function submitCreate() {
    if (creating) return
    if (!newRoles.length) { notify('请至少选择一个角色', 'danger'); return }
    setCreating(true)
    try {
      const created = await api.createUser(newEmail.trim(), newPassword, {
        username: newUsername.trim() || undefined,
        roles: newRoles,
      })
      await refresh()
      notify(`已创建账号 ${created.username || created.email || created.phone}（角色：${userRoleCodes(created).map(roleName).join('、')}）。`)
      setCreateOpen(false)
      setNewEmail('')
      setNewUsername('')
      setNewPassword('')
      setNewRoles(['user'])
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建失败', 'danger')
    } finally {
      setCreating(false)
    }
  }

  function openEdit(user: UserInfo) {
    setEditing({
      id: user.id,
      account: user.username || user.email || user.phone || `用户 ${user.id}`,
      username: user.username || '',
      email: user.email || '',
      phone: user.phone || '',
      password: '',
      roles: userRoleCodes(user),
    })
  }

  async function submitEdit() {
    if (!editing || saving) return
    if (!editing.roles.length) { notify('至少需要配置一个角色', 'danger'); return }
    if (editing.password && editing.password.length < 6) { notify('新密码至少 6 位', 'danger'); return }
    setSaving(true)
    try {
      const payload: { username?: string; email?: string; phone?: string; roles?: string[]; password?: string } = {
        username: editing.username.trim(),
        phone: editing.phone.trim(),
        roles: editing.roles,
      }
      const email = editing.email.trim()
      if (email) payload.email = email
      if (editing.password) payload.password = editing.password
      await api.updateUser(editing.id, payload)
      await refresh()
      notify(`已保存 ${editing.username.trim() || editing.email.trim() || editing.account} 的账号信息与角色。`)
      setEditing(null)
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setSaving(false)
    }
  }

  async function toggleStatus(user: UserInfo) {
    try {
      const next = user.status === 'active' ? 'disabled' : 'active'
      await api.updateUser(user.id, { status: next })
      await refresh()
      notify(next === 'disabled' ? `已停用 ${user.username || user.email || user.phone}。` : `已启用 ${user.username || user.email || user.phone}。`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新失败', 'danger')
    }
  }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead
        icon={<Users size={22} />}
        title="用户管理"
        desc="按邮箱、角色和状态筛选用户；一个账号可同时配置多个角色，权限取并集，并可修改账号信息与密码。"
        extra={<Button type="primary" onClick={() => setCreateOpen(true)}><UserPlus size={15} />新增用户</Button>}
      />
      <section className="panel admin-card stack">
        <div className="admin-toolbar">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索用户名 / 邮箱 / 手机号" />
          <SearchSelect
            value={roleFilter}
            options={[{ value: 'all', label: '全部角色' }, ...roleSelectOptions]}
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
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && <EmptyRow cols={5} text="没有匹配的用户" />}
              {visible.map((user) => (
                <tr key={user.id}>
                  <td>{user.id}</td>
                  <td>
                    <div>{user.username || user.email || user.phone || `用户 ${user.id}`}</div>
                    <div className="muted">
                      {[user.email ? `邮箱 ${user.email}` : '', user.phone ? `手机 ${user.phone}` : ''].filter(Boolean).join(' · ') || '未绑定邮箱 / 手机'}
                    </div>
                  </td>
                  <td>
                    {userRoleCodes(user).map((code) => (
                      <span key={code} className="status-pill role-tag">{roleName(code)}</span>
                    ))}
                  </td>
                  <td><span className={`status-pill ${user.status}`}>{STATUS_LABEL[user.status] || user.status}</span></td>
                  <td className="admin-actions">
                    <Button onClick={() => openEdit(user)}><Pencil size={14} />编辑</Button>
                    <Button type={user.status === 'active' ? 'primary' : 'default'} danger={user.status === 'active'} onClick={() => void toggleStatus(user)}>
                      {user.status === 'active' ? '停用' : '启用'}
                    </Button>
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
          width={480}
        >
          <div className="stack">
            <p className="muted">自助注册默认关闭，由管理员在这里开通账号；可同时配置多个角色。</p>
            <label>邮箱<Input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="name@company.com" /></label>
            <label>用户名（可选）<Input value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder="留空则取邮箱前缀" /></label>
            <label>初始密码<Input.Password value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="至少 6 位" /></label>
            <label>
              角色
              <Select
                mode="multiple"
                style={{ width: '100%' }}
                value={newRoles}
                options={roleSelectOptions}
                onChange={setNewRoles}
                placeholder="请选择角色（可多选）"
              />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button disabled={creating} onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="primary" disabled={creating || !newEmail.trim() || newPassword.length < 6 || !newRoles.length} onClick={() => void submitCreate()}>
                {creating ? '创建中...' : '创建账号'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {editing && (
        <Modal
          open
          title={`编辑用户 · ${editing.account}`}
          footer={null}
          onCancel={() => { if (!saving) setEditing(null) }}
          width={520}
        >
          <div className="stack">
            <label>用户名<Input value={editing.username} onChange={(e) => setEditing({ ...editing, username: e.target.value })} placeholder="2-30 位文字、字母、数字或 . _ -" /></label>
            <label>邮箱<Input value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} placeholder="name@company.com" /></label>
            <label>手机号<Input value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} placeholder="11 位手机号，可留空" /></label>
            <label>
              角色（可多选，权限取并集）
              <Select
                mode="multiple"
                style={{ width: '100%' }}
                value={editing.roles}
                options={roleSelectOptions}
                onChange={(value) => setEditing({ ...editing, roles: value })}
                placeholder="请选择角色"
              />
            </label>
            <label>重置密码（可选）<Input.Password value={editing.password} onChange={(e) => setEditing({ ...editing, password: e.target.value })} placeholder="留空则不修改，填写至少 6 位" /></label>
            <p className="muted">提示：不能修改当前登录账号自己的角色；如需调整请用其他管理员账号操作。</p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button disabled={saving} onClick={() => setEditing(null)}>取消</Button>
              <Button type="primary" disabled={saving || !editing.roles.length} onClick={() => void submitEdit()}>
                {saving ? '保存中...' : '保存修改'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
