import { useEffect, useState } from 'react'
import { Button, Input } from 'antd'
import { Megaphone } from 'lucide-react'
import { EmptyRow, PageHead, Toast } from '@/components/Parts'
import { api, type Announcement } from '@shared/api'

export function AnnouncePage() {
  const [items, setItems] = useState<Announcement[]>([])
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [toast, setToast] = useState('')
  async function refresh() { setItems(await api.adminAnnouncements()) }
  useEffect(() => { refresh().catch(() => undefined) }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])
  return (
    <div className="admin-page">
      <Toast text={toast} tone="ok" />
      <PageHead icon={<Megaphone size={22} />} title="公告" desc="发布前台可见的公告。" />
      <section className="panel admin-card stack">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="标题" />
        <Input.TextArea value={content} onChange={(e) => setContent(e.target.value)} placeholder="内容" />
        <Button type="primary" onClick={async () => {
          await api.createAnnouncement({ title, content, published: true })
          setTitle('')
          setContent('')
          await refresh()
          setToast('公告已发布。')
        }}>发布公告</Button>
      </section>
      <section className="panel admin-card">
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>标题</th><th>内容</th></tr></thead>
            <tbody>
              {items.length === 0 && <EmptyRow cols={2} text="暂无公告" />}
              {items.map((item) => <tr key={item.id}><td>{item.title}</td><td>{item.content}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
