import { useEffect, useState } from 'react'
import { Button, Input } from 'antd'
import { BookOpen } from 'lucide-react'
import { SearchSelect } from '@shared/components/SearchSelect'
import { ConfirmDialog, EmptyRow, PageHead, Toast } from '@/components/Parts'
import { api, type ChunkItem, type DocumentItem } from '@shared/api'
import { SCOPE_LABEL } from '@/utils/labels'
import { formatTime } from '@/utils/format'

export function KnowledgeAdminPage() {
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [chunks, setChunks] = useState<ChunkItem[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [category, setCategory] = useState('共享资料')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [pendingDelete, setPendingDelete] = useState<DocumentItem | null>(null)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  async function refresh() {
    setDocs(await api.adminDocuments())
  }
  useEffect(() => { refresh().catch((err) => notify(err instanceof Error ? err.message : '文档加载失败', 'danger')) }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const categories = Array.from(new Set(docs.map((doc) => doc.category || '未分类')))
  const visible = docs.filter((doc) => {
    const keyword = query.trim().toLowerCase()
    const hit = !keyword || `${doc.filename} ${doc.owner_email || ''} ${doc.category || ''}`.toLowerCase().includes(keyword)
    return hit && (scope === 'all' || doc.scope === scope) && (categoryFilter === 'all' || (doc.category || '未分类') === categoryFilter)
  })
  const active = docs.find((doc) => doc.id === activeId) || null

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead icon={<BookOpen size={22} />} title="知识库管理" desc="维护共享文档和个人文档，支持按范围、分类和关键词筛选。" />
      <section className="panel admin-card stack">
        <div className="admin-toolbar">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索文件名、所有者或分类" />
          <SearchSelect
            value={scope}
            options={[
              { value: 'all', label: '全部范围' },
              { value: 'shared', label: '共享文档' },
              { value: 'personal', label: '个人文档' },
            ]}
            onChange={setScope}
          />
          <SearchSelect
            value={categoryFilter}
            options={[{ value: 'all', label: '全部分类' }, ...categories.map((item) => ({ value: item, label: item }))]}
            onChange={setCategoryFilter}
          />
          <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="上传分类" />
          <label className="file-pick admin-file">
            上传共享文档
            <input type="file" accept=".md,.txt,.pdf,.markdown" onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              try {
                await api.adminUpload(file, category.trim() || '共享资料')
                await refresh()
                notify(`已上传 ${file.name}`)
              } catch (err) {
                notify(err instanceof Error ? err.message : '上传失败', 'danger')
              }
            }} />
          </label>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>文件名</th>
                <th>范围</th>
                <th>分类</th>
                <th>所有者</th>
                <th>字数</th>
                <th>上传时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && <EmptyRow cols={7} text="没有匹配的文档" />}
              {visible.map((doc) => (
                <tr key={doc.id} className={activeId === doc.id ? 'active' : ''}>
                  <td>{doc.filename}</td>
                  <td><span className={`status-pill ${doc.scope || ''}`}>{SCOPE_LABEL[doc.scope || ''] || doc.scope || '-'}</span></td>
                  <td>{doc.category || '未分类'}</td>
                  <td>{doc.owner_email || '-'}</td>
                  <td>{doc.char_count}</td>
                  <td>{formatTime(doc.created_at)}</td>
                  <td className="admin-actions">
                    <Button onClick={async () => {
                      try {
                        setActiveId(doc.id)
                        setChunks(await api.adminChunks(doc.id))
                        notify(`已打开 ${doc.filename} 的切片。`)
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '切片加载失败', 'danger')
                      }
                    }}>查看切片</Button>
                    <Button onClick={async () => {
                      try {
                        await api.reindex(doc.id)
                        await refresh()
                        notify(`已重建 ${doc.filename} 的索引。`)
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '重建失败', 'danger')
                      }
                    }}>重建索引</Button>
                    <Button type="primary" danger   onClick={() => setPendingDelete(doc)}>删除</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">共 {visible.length} 条，全部文档 {docs.length} 条。</p>
      </section>
      {active && (
        <section className="panel admin-card stack">
          <div className="admin-card-head">
            <div>
              <h2>{active.filename}</h2>
              <p className="muted">{SCOPE_LABEL[active.scope || ''] || active.scope} · {active.category || '未分类'} · {chunks.length} 个切片</p>
            </div>
            <Button onClick={() => { setActiveId(null); setChunks([]); notify('已关闭切片预览。') }}>关闭预览</Button>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>序号</th><th>切片内容</th></tr></thead>
              <tbody>
                {chunks.length === 0 && <EmptyRow cols={2} text="暂无切片" />}
                {chunks.map((chunk) => (
                  <tr key={chunk.id}>
                    <td>#{chunk.chunk_index + 1}</td>
                    <td className="admin-chunk">{chunk.content}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {pendingDelete && (
        <ConfirmDialog
          title="确认删除文档"
          body={`删除后不可恢复：${pendingDelete.filename}`}
          confirmText="确认删除"
          onCancel={() => { setPendingDelete(null); notify('已取消删除。') }}
          onConfirm={async () => {
            try {
              await api.adminDeleteDocument(pendingDelete.id)
              if (activeId === pendingDelete.id) { setActiveId(null); setChunks([]) }
              setPendingDelete(null)
              await refresh()
              notify('文档已删除。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '删除失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}
