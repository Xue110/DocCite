import { useEffect, useState } from 'react'
import { Button, Checkbox, Input } from 'antd'
import { ShieldCheck } from 'lucide-react'
import { SearchSelect } from '@shared/components/SearchSelect'
import { ConfirmDialog, EmptyRow, PageHead, Toast } from '@/components/Parts'
import { api, type PermissionItem, type RoleItem } from '@shared/api'

export function RolesPage() {
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [permissions, setPermissions] = useState<PermissionItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [code, setCode] = useState('reviewer')
  const [name, setName] = useState('审核员')
  const [description, setDescription] = useState('可查看后台运营记录')
  const [checked, setChecked] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [pendingDelete, setPendingDelete] = useState<RoleItem | null>(null)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  const selected = roles.find((item) => item.id === selectedId) || null
  const groups = permissions.reduce<Record<string, PermissionItem[]>>((acc, item) => {
    acc[item.group_name] = acc[item.group_name] || []
    acc[item.group_name].push(item)
    return acc
  }, {})
  const visible = roles.filter((role) => {
    const keyword = query.trim().toLowerCase()
    const hit = !keyword || `${role.name} ${role.code} ${role.description}`.toLowerCase().includes(keyword)
    const typeOk = typeFilter === 'all' || (typeFilter === 'builtin' ? role.builtin : !role.builtin)
    return hit && typeOk
  })

  async function refresh(keepId = selectedId) {
    const [roleList, permList] = await Promise.all([api.adminRoles(), api.adminPermissions()])
    setRoles(roleList)
    setPermissions(permList)
    const current = roleList.find((item) => item.id === keepId) || roleList[0]
    if (current) loadRole(current)
  }

  function loadRole(role: RoleItem) {
    setSelectedId(role.id)
    setCode(role.code)
    setName(role.name)
    setDescription(role.description)
    setChecked(role.permissions)
  }

  useEffect(() => { refresh(null).catch((err) => notify(err instanceof Error ? err.message : '角色加载失败', 'danger')) }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  function toggle(codeValue: string) {
    setChecked((prev) => prev.includes(codeValue) ? prev.filter((item) => item !== codeValue) : [...prev, codeValue])
  }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead
        icon={<ShieldCheck size={22} />}
        title="角色与权限"
        desc="用表格查看角色，再配置对应权限。"
        extra={<Button type="primary"  onClick={() => {
          setSelectedId(null)
          setCode('reviewer')
          setName('审核员')
          setDescription('自定义角色')
          setChecked(['portal.home', 'admin.overview', 'admin.ops'])
          notify('已进入新建角色，填写后保存即可。')
        }}>新建角色</Button>}
      />
      <section className="panel admin-card stack">
        <div className="admin-toolbar">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索角色名称、编码或说明" />
          <SearchSelect
            value={typeFilter}
            options={[
              { value: 'all', label: '全部类型' },
              { value: 'builtin', label: '内置角色' },
              { value: 'custom', label: '自定义角色' },
            ]}
            onChange={setTypeFilter}
          />
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>角色名称</th>
                <th>编码</th>
                <th>类型</th>
                <th>权限数</th>
                <th>说明</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && <EmptyRow cols={6} text="没有匹配的角色" />}
              {visible.map((role) => (
                <tr key={role.id} className={selectedId === role.id ? 'active' : ''}>
                  <td>{role.name}</td>
                  <td><code>{role.code}</code></td>
                  <td><span className={`status-pill ${role.builtin ? 'cloud' : 'custom'}`}>{role.builtin ? '内置' : '自定义'}</span></td>
                  <td>{role.code === 'admin' ? permissions.length || role.permissions.length : role.permissions.length}</td>
                  <td>{role.description || '-'}</td>
                  <td className="admin-actions">
                    <Button onClick={() => { loadRole(role); notify(`正在配置 ${role.name}。`) }}>配置权限</Button>
                    {!role.builtin && <Button type="primary" danger   onClick={() => setPendingDelete(role)}>删除</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>{selected ? `配置角色：${selected.name}` : '新建角色'}</h2>
            <p className="muted">{selected?.code === 'admin' ? '管理员默认拥有全部权限。' : '勾选权限后保存。'}</p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>编码<Input value={code} disabled={Boolean(selected?.builtin)} onChange={(e) => setCode(e.target.value)} /></label>
          <label>名称<Input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>说明<Input value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>分组</th>
                <th>权限</th>
                <th>权限码</th>
                <th>授权</th>
              </tr>
            </thead>
            <tbody>
              {permissions.length === 0 && <EmptyRow cols={4} text="暂无权限定义" />}
              {Object.entries(groups).flatMap(([group, items]) => items.map((item) => (
                <tr key={item.code}>
                  <td>{group}</td>
                  <td>{item.name}</td>
                  <td><code>{item.code}</code></td>
                  <td>
                    <Checkbox
                      className="admin-check"
                      checked={selected?.code === 'admin' || checked.includes(item.code)}
                      disabled={selected?.code === 'admin'}
                      onChange={() => toggle(item.code)}
                    >
                      {selected?.code === 'admin' || checked.includes(item.code) ? '已授权' : '未授权'}
                    </Checkbox>
                  </td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  onClick={async () => {
            try {
              const payload = { code, name, description, permissions: selected?.code === 'admin' ? permissions.map((item) => item.code) : checked }
              const saved = selected ? await api.updateRole(selected.id, payload) : await api.createRole(payload)
              notify(selected ? '角色权限已更新。' : '新角色已创建。')
              await refresh(saved.id)
            } catch (err) {
              notify(err instanceof Error ? err.message : '保存失败', 'danger')
            }
          }}>保存角色</Button>
        </div>
      </section>

      {pendingDelete && (
        <ConfirmDialog
          title="确认删除角色"
          body={`删除后，使用该角色的用户需要重新分配。角色：${pendingDelete.name}`}
          confirmText="确认删除"
          onCancel={() => { setPendingDelete(null); notify('已取消删除。') }}
          onConfirm={async () => {
            try {
              await api.deleteRole(pendingDelete.id)
              setPendingDelete(null)
              notify('角色已删除。')
              await refresh(null)
            } catch (err) {
              notify(err instanceof Error ? err.message : '删除失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}
