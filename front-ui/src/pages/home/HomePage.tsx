import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bot, Camera, FileText, Home, Library, MessageSquare } from 'lucide-react'
import { api, type Announcement, type DocumentItem } from '@shared/api'
import { DocumentPreviewModal, type PreviewTarget } from '@/components/DocumentPreviewModal'

export function HomePage() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [previewDoc, setPreviewDoc] = useState<PreviewTarget | null>(null)
  useEffect(() => {
    api.announcements().then(setAnnouncements).catch(() => undefined)
    api.documents().then(setDocs).catch(() => undefined)
  }, [])
  const shared = docs.filter((item) => item.scope === 'shared').length
  return (
    <div className="page page-scroll">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Workspace</p>
          <h1 className="page-title"><Home size={22} />工作台</h1>
          <p className="banner-desc">企业知识随问随答，让每一次检索都有出处。</p>
        </div>
      </header>
      <div className="kpi">
        <div className="kpi-card"><div className="muted">可见文档</div><strong>{docs.length}</strong></div>
        <div className="kpi-card"><div className="muted">共享文档</div><strong>{shared}</strong></div>
        <div className="kpi-card"><div className="muted">个人文档</div><strong>{docs.length - shared}</strong></div>
        <div className="kpi-card"><div className="muted">公告</div><strong>{announcements.length}</strong></div>
      </div>
      <div className="shortcut-grid">
        <Link className="shortcut" to="/chat"><span className="shortcut-icon"><MessageSquare size={18} /></span><strong>智能问答</strong><span className="muted">通用对话或图片问答</span></Link>
        <Link className="shortcut" to="/vision"><span className="shortcut-icon"><Camera size={18} /></span><strong>视觉助手</strong><span className="muted">上传图片直接检测</span></Link>
        <Link className="shortcut" to="/knowledge"><span className="shortcut-icon"><Library size={18} /></span><strong>知识问答</strong><span className="muted">引用可回原文</span></Link>
        <Link className="shortcut" to="/docs"><span className="shortcut-icon"><FileText size={18} /></span><strong>我的文档</strong><span className="muted">上传个人资料</span></Link>
        <Link className="shortcut" to="/agent"><span className="shortcut-icon"><Bot size={18} /></span><strong>智能助手</strong><span className="muted">写入前需确认</span></Link>
      </div>
      <div className="split-grid">
        <div className="panel stack">
          <div className="panel-head"><h2>最近文档</h2><Link to="/docs" className="text-link">全部</Link></div>
          {docs.length === 0 && <p className="muted">暂无文档</p>}
          {docs.slice(0, 6).map((doc) => (
            <button
              type="button"
              key={doc.id}
              className="list-row recent-doc-row doc-preview-row"
              title="点击预览完整文档"
              onClick={() => setPreviewDoc({ id: doc.id, filename: doc.filename })}
            >
              <span className="recent-doc-name">{doc.filename}</span>
              <span className="recent-doc-side">
                <span className="muted">{doc.scope === 'shared' ? '共享' : '个人'} · {doc.category}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="panel stack">
          <div className="panel-head"><h2>公告</h2></div>
          {announcements.length === 0 && <p className="muted">暂无公告</p>}
          {announcements.map((item) => (
            <article key={item.id} className="notice-card">
              <strong>{item.title}</strong>
              <p>{item.content}</p>
            </article>
          ))}
        </div>
      </div>
      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  )
}
