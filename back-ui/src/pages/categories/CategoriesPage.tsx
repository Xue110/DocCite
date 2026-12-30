import { useEffect, useState } from 'react'
import { Button, Input, Modal } from 'antd'
import { BookOpen } from 'lucide-react'
import { api, type DocumentCategory } from '@shared/api'
import { SearchSelect } from '@shared/components/SearchSelect'
import { CATEGORY_TONES, PageHead, Toast } from '@/components/Parts'

export function CategoriesPage() {
  const [rows, setRows] = useState<DocumentCategory[]>([])
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [busy, setBusy] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newTone, setNewTone] = useState('blue')
  const [editing, setEditing] = useState<DocumentCategory | null>(null)
  const [draft, setDraft] = useState({ name: '', description: '', tone: 'slate', sort_order: 100 })
  const [mergeOpen, setMergeOpen] = useState(false)
  const [mergeSrc, setMergeSrc] = useState('')
  const [mergeDst, setMergeDst] = useState('')

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
    window.setTimeout(() => setToast(''), 3600)
  }
  async function refresh() {
    setRows((await api.adminCategories()).categories)
  }
  useEffect(() => { refresh().catch((err) => notify(err.message, 'danger')) }, [])

  const options = rows.map((item) => ({ value: item.name, label: `${item.name}（${item.count} 篇）` }))

  async function createOne() {
    const name = newName.trim()
    if (!name || busy) return
    setBusy(true)
    try {
      await api.createCategory({ name, description: newDesc.trim(), tone: newTone })
      setNewName('')
      setNewDesc('')
      await refresh()
      notify(`已创建分类「${name}」`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建失败', 'danger')
    } finally {
      setBusy(false)
    }
  }

  async function saveEdit() {
    if (!editing || busy) return
    setBusy(true)
    try {
      await api.updateCategory(editing.name, {
        name: draft.name.trim() || undefined,
        description: draft.description.trim(),
        tone: draft.tone,
        sort_order: Number(draft.sort_order) || 0,
      })
      setEditing(null)
      await refresh()
      notify('分类已更新，前台上传弹窗与筛选已同步')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy(false)
    }
  }

  async function doMerge() {
    if (!mergeSrc || !mergeDst || busy) return
    setBusy(true)
    try {
      const res = await api.mergeCategory(mergeSrc, mergeDst)
      setMergeOpen(false)
      setMergeSrc('')
      setMergeDst('')
      await refresh()
      notify(`已把 ${res.moved} 篇文档从「${mergeSrc}」合并到「${mergeDst}」`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '合并失败', 'danger')
    } finally {
      setBusy(false)
    }
  }

  async function removeOne(name: string) {
    if (busy) return
    setBusy(true)
    try {
      await api.deleteCategory(name)
      await refresh()
      notify(`已删除空分类「${name}」`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead icon={<BookOpen size={22} />} title="文档分类管理" desc="统一维护前台上传与筛选使用的分类：支持改名、配色、排序与合并，改名会自动同步已有文档。" />
      <section className="panel">
        <div className="admin-form-grid" style={{ gridTemplateColumns: '1.2fr 1.6fr 140px auto' }}>
          <label>新建分类<Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例如：合规审查" /></label>
          <label>说明<Input value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="一句话说明适用场景" /></label>
          <label>配色<SearchSelect value={newTone} options={CATEGORY_TONES.map((t) => ({ value: t, label: t }))} onChange={setNewTone} /></label>
          <label>&nbsp;<Button type="primary" disabled={busy || !newName.trim()} onClick={() => void createOne()}>新增分类</Button></label>
        </div>
        <div className="admin-actions" style={{ marginTop: 12 }}>
          <Button onClick={() => setMergeOpen(true)}>合并分类</Button>
          <Button onClick={() => void api.reindexEmbeddings(false).then((r) => notify(`索引检查完成：重建 ${r.reindexed} 篇（${r.profile}）`)).catch((err) => notify(err.message, 'danger'))}>重建过期向量索引</Button>
        </div>
      </section>
      <section className="panel">
        <div className="panel-head"><strong>分类列表（共 {rows.length} 个）</strong><span className="muted">按排序号升序展示在前台上传弹窗中</span></div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>排序</th><th>分类</th><th>说明</th><th>配色</th><th>文档数</th><th>操作</th></tr></thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.name}>
                  <td>{item.sort_order ?? 100}</td>
                  <td><span className={`cat-chip tone-${item.tone}`}>{item.name}</span>{item.standard && <span className="muted" style={{ marginLeft: 6, fontSize: 11 }}>标准</span>}</td>
                  <td className="muted">{item.description}</td>
                  <td><span className="muted">{item.tone}</span></td>
                  <td>{item.count}</td>
                  <td>
                    <div className="row-actions">
                      <Button size="small" onClick={() => {
                        setEditing(item)
                        setDraft({ name: item.name, description: item.description, tone: item.tone, sort_order: item.sort_order ?? 100 })
                      }}>编辑/改名</Button>
                      {!item.standard && item.count === 0 && <Button size="small" danger onClick={() => void removeOne(item.name)}>删除</Button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {editing && (
        <Modal open title={`编辑分类「${editing.name}」`} footer={null} onCancel={() => setEditing(null)} width={480}>
          <div className="admin-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <label>分类名称<Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label>排序号<Input type="number" value={String(draft.sort_order)} onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) })} /></label>
            <label className="admin-automation-wide">说明<Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
            <label className="admin-automation-wide">配色<SearchSelect value={draft.tone} options={CATEGORY_TONES.map((t) => ({ value: t, label: t }))} onChange={(toneValue) => setDraft({ ...draft, tone: toneValue })} /></label>
          </div>
          <p className="muted" style={{ marginTop: 10 }}>改名会同步更新该分类下所有文档，前台上传弹窗与筛选自动生效。</p>
          <div className="admin-actions"><Button onClick={() => setEditing(null)}>取消</Button><Button type="primary" disabled={busy} onClick={() => void saveEdit()}>保存</Button></div>
        </Modal>
      )}
      {mergeOpen && (
        <Modal open title="合并分类" footer={null} onCancel={() => setMergeOpen(false)} width={480}>
          <div className="admin-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <label>源分类（将被清空）<SearchSelect value={mergeSrc} options={options} onChange={setMergeSrc} placeholder="选择源分类" /></label>
            <label>目标分类（保留）<SearchSelect value={mergeDst} options={options.filter((o) => o.value !== mergeSrc)} onChange={setMergeDst} placeholder="选择目标分类" /></label>
          </div>
          <div className="admin-actions"><Button onClick={() => setMergeOpen(false)}>取消</Button><Button type="primary" danger disabled={busy || !mergeSrc || !mergeDst} onClick={() => void doMerge()}>确认合并</Button></div>
        </Modal>
      )}
    </div>
  )
}
