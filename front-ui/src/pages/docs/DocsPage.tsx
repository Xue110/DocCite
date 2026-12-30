import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, CalendarDays, Check, ClipboardList, CloudUpload, Eye, FileCode, FolderOpen, GraduationCap, ChevronDown, ChevronRight, FileText, History, LoaderCircle, MessageSquare, Scale, Search, Shield, Sparkles, Trash2, TrendingUp, Upload, UploadCloud, Users, X, Zap, type LucideIcon } from 'lucide-react'
import { Button, Checkbox, Input, Modal, Segmented, message } from 'antd'
import { SearchSelect } from '@shared/components/SearchSelect'
import { Markdown } from '@/components/Markdown'
import { DocumentPreviewModal, type PreviewTarget } from '@/components/DocumentPreviewModal'
import { EmptyState, SkeletonList } from '@/components/States'
import { api, type CategoryResponse, type ChunkItem, type ContactItem, type DocumentCategory, type DocumentItem, type DocumentShareItem, type DocumentVersionItem } from '@shared/api'

export const CATEGORY_ICON_MAP: Record<string, LucideIcon> = {
  book: BookOpen,
  shield: Shield,
  code: FileCode,
  clipboard: ClipboardList,
  calendar: CalendarDays,
  graduation: GraduationCap,
  users: Users,
  trending: TrendingUp,
  scale: Scale,
  help: MessageSquare,
  folder: FolderOpen,
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

export function pickUploadFile(file: File | undefined, apply: (file: File) => void) {
  if (!file) return
  if (file.size > MAX_UPLOAD_BYTES) {
    message.error('文件超过 10MB 上限，请压缩或拆分后再上传')
    return
  }
  apply(file)
}

export function DocsPage() {
  const navigate = useNavigate()
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [chunksByDoc, setChunksByDoc] = useState<Record<number, ChunkItem[]>>({})
  const [expandedId, setExpandedId] = useState<number | undefined>()
  const [previewDoc, setPreviewDoc] = useState<PreviewTarget | null>(null)
  const [keyword, setKeyword] = useState('')
  const [docsLoading, setDocsLoading] = useState(true)
  const [scope, setScope] = useState<'all' | 'shared' | 'personal'>('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [categoryInfo, setCategoryInfo] = useState<CategoryResponse | null>(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploadSource, setUploadSource] = useState<'file' | 'url'>('file')
  const [uploadPick, setUploadPick] = useState<File | null>(null)
  const [uploadCategory, setUploadCategory] = useState('个人资料')
  const [customCategory, setCustomCategory] = useState('')
  const [uploadBusy, setUploadBusy] = useState(false)
  const [uploadDragging, setUploadDragging] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [shareDoc, setShareDoc] = useState<DocumentItem | null>(null)
  const [shareList, setShareList] = useState<DocumentShareItem[]>([])
  const [sharePick, setSharePick] = useState<string[]>([])
  const [shareExtra, setShareExtra] = useState('')
  const [allContacts, setAllContacts] = useState<ContactItem[]>([])
  const [shareBusy, setShareBusy] = useState(false)
  const [versionDoc, setVersionDoc] = useState<DocumentItem | null>(null)
  const [versionList, setVersionList] = useState<DocumentVersionItem[]>([])
  const [versionPreview, setVersionPreview] = useState<{ version: number; content: string } | null>(null)
  const [overwriteText, setOverwriteText] = useState('')
  const [overwriteNote, setOverwriteNote] = useState('')
  const [overwriteFile, setOverwriteFile] = useState<File | null>(null)
  const [versionBusy, setVersionBusy] = useState(false)
  const uploadFileRef = useRef<HTMLInputElement | null>(null)
  const overwriteFileRef = useRef<HTMLInputElement | null>(null)

  async function refresh() {
    try { setDocs(await api.documents()) } finally { setDocsLoading(false) }
  }
  async function refreshCategories() {
    try { setCategoryInfo(await api.categories()) } catch { /* 分类加载失败不阻塞上传 */ }
  }
  useEffect(() => {
    refresh().catch((err) => setError(err.message))
    void refreshCategories()
  }, [])

  const categoryRows: DocumentCategory[] = useMemo(() => {
    const rows = [...(categoryInfo?.categories ?? [])]
    const defaultRow: DocumentCategory = {
      name: '个人资料', description: '个人上传资料的默认分类', icon: 'folder', tone: 'indigo', count: 0, standard: false,
    }
    // 默认分类放在最前，打开弹窗就能看到当前选中的卡片
    return [defaultRow, ...rows.filter((item) => item.name !== '个人资料')]
  }, [categoryInfo])
  const chosenCategory = customCategory.trim() || uploadCategory
  const toneOf = (name?: string) => categoryRows.find((item) => item.name === (name || '未分类'))?.tone || 'slate'

  function openUpload(file?: File, source: 'file' | 'url' = 'file') {
    if (file && file.size > MAX_UPLOAD_BYTES) {
      message.error('文件超过 10MB 上限，请压缩或拆分后再上传')
      return
    }
    setError('')
    setUploadSource(source)
    if (file) setUploadPick(file)
    setUploadOpen(true)
    void refreshCategories()
  }

  async function showCreated(created: DocumentItem) {
    await refresh()
    setExpandedId(created.id)
    setChunksByDoc((prev) => ({ ...prev, [created.id]: [] }))
    const rows = await api.chunks(created.id)
    setChunksByDoc((prev) => ({ ...prev, [created.id]: rows }))
  }

  async function submitUpload() {
    const name = chosenCategory
    const url = urlInput.trim()
    if (uploadBusy || !name) return
    if (uploadSource === 'file' && !uploadPick) return
    if (uploadSource === 'file' && uploadPick && uploadPick.size > MAX_UPLOAD_BYTES) {
      message.error('文件超过 10MB 上限，请压缩或拆分后再上传')
      return
    }
    if (uploadSource === 'url' && !url) return
    setUploadBusy(true)
    setError('')
    try {
      const created = uploadSource === 'file' && uploadPick
        ? await api.upload(uploadPick, name)
        : await api.ingestUrl(url, name)
      await showCreated(created)
      await refreshCategories()
      message.success(`已把《${created.filename}》加入「${name}」`)
      setUploadOpen(false)
      setUploadPick(null)
      setUrlInput('')
      setCustomCategory('')
      if (uploadFileRef.current) uploadFileRef.current.value = ''
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploadBusy(false)
    }
  }

  async function toggleDoc(id: number) {
    if (expandedId === id) {
      setExpandedId(undefined)
      return
    }
    setExpandedId(id)
    if (!chunksByDoc[id]) {
      const rows = await api.chunks(id)
      setChunksByDoc((prev) => ({ ...prev, [id]: rows }))
    }
  }

  async function openShare(doc: DocumentItem) {
    setError('')
    try {
      const [shares, contacts] = await Promise.all([api.documentShares(doc.id), api.contacts()])
      setShareList(shares)
      setSharePick(shares.map((item) => item.email))
      setShareExtra('')
      setAllContacts(contacts)
      setShareDoc(doc)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载共享名单失败')
    }
  }

  async function saveShare() {
    if (!shareDoc || shareBusy) return
    const manual = shareExtra.split(/[,，;；\s]+/).map((item) => item.trim()).filter(Boolean)
    const emails = Array.from(new Set([...sharePick, ...manual].map((item) => item.toLowerCase())))
    setShareBusy(true)
    setError('')
    try {
      const rows = await api.setDocumentShares(shareDoc.id, emails)
      setShareList(rows)
      setSharePick(rows.map((item) => item.email))
      setShareExtra('')
      await refresh()
      setShareDoc({ ...shareDoc, shared_with: rows.map((item) => item.email) })
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存共享失败')
    } finally {
      setShareBusy(false)
    }
  }

  async function openVersions(doc: DocumentItem) {
    setError('')
    try {
      setVersionDoc(doc)
      setVersionPreview(null)
      setOverwriteText('')
      setOverwriteNote('')
      setOverwriteFile(null)
      setVersionList(await api.documentVersions(doc.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载版本失败')
    }
  }

  async function viewVersion(version: number) {
    if (!versionDoc) return
    try {
      const data = await api.documentVersionContent(versionDoc.id, version)
      setVersionPreview({ version, content: data.content })
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取版本失败')
    }
  }

  async function restoreVersion(version: number) {
    if (!versionDoc || versionBusy) return
    if (!window.confirm(`确定把《${versionDoc.filename}》恢复到 v${version}？当前内容会先另存为一个新版本，不会丢失。`)) return
    setVersionBusy(true)
    setError('')
    try {
      await api.restoreVersion(versionDoc.id, version)
      setVersionList(await api.documentVersions(versionDoc.id))
      setVersionPreview(null)
      await refresh()
      setChunksByDoc((prev) => { const next = { ...prev }; delete next[versionDoc.id]; return next })
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复版本失败')
    } finally {
      setVersionBusy(false)
    }
  }

  async function submitOverwrite() {
    if (!versionDoc || versionBusy) return
    if (!overwriteFile && !overwriteText.trim()) {
      setError('请粘贴新内容或选择一个文件再覆盖更新')
      return
    }
    setVersionBusy(true)
    setError('')
    try {
      const updated = await api.overwriteDocument(versionDoc.id, {
        content: overwriteText.trim() || undefined,
        file: overwriteFile || undefined,
        note: overwriteNote.trim() || undefined,
      })
      setOverwriteText('')
      setOverwriteNote('')
      setOverwriteFile(null)
      if (overwriteFileRef.current) overwriteFileRef.current.value = ''
      setVersionList(await api.documentVersions(versionDoc.id))
      setVersionDoc({ ...versionDoc, version: updated.version })
      await refresh()
      setChunksByDoc((prev) => { const next = { ...prev }; delete next[versionDoc.id]; return next })
    } catch (err) {
      setError(err instanceof Error ? err.message : '覆盖更新失败')
    } finally {
      setVersionBusy(false)
    }
  }

  const categories = Array.from(new Set(docs.map((item) => item.category || '未分类')))
  const visible = docs.filter((doc) => {
    const text = `${doc.filename} ${doc.category || ''}`.toLowerCase()
    if (keyword.trim() && !text.includes(keyword.trim().toLowerCase())) return false
    if (scope !== 'all' && doc.scope !== scope) return false
    if (categoryFilter !== 'all' && (doc.category || '未分类') !== categoryFilter) return false
    return true
  })

  return (
    <div className="page page-fill">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Documents</p>
          <h1 className="page-title"><FileText size={22} />我的文档</h1>
        </div>
        <div className="toolbar-picks">
          <span className="muted">{visible.length} / {docs.length}</span>
          <Button onClick={() => openUpload(undefined, 'url')}><Zap size={15} />导入链接</Button>
          <Button type="primary" onClick={() => openUpload()}>
            <Upload size={16} />上传文档
          </Button>
        </div>
      </header>
      {error && <p className="danger">{error}</p>}
      <div
        className={`docs-toolbar ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          openUpload(e.dataTransfer.files?.[0])
        }}
      >
        <label className="search-box">
          <Search size={15} />
          <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索文件名或分类" />
        </label>
        <SearchSelect
          value={scope}
          options={[
            { value: 'all', label: '全部范围' },
            { value: 'shared', label: '共享' },
            { value: 'personal', label: '个人' },
          ]}
          onChange={(value) => setScope(value as 'all' | 'shared' | 'personal')}
        />
        <SearchSelect
          value={categoryFilter}
          options={[
            { value: 'all', label: `全部分类 · ${docs.length}` },
            ...categories.map((item) => ({ value: item, label: `${item} · ${docs.filter((doc) => (doc.category || '未分类') === item).length}` })),
          ]}
          onChange={setCategoryFilter}
        />
        <button type="button" className="cat-current" onClick={() => openUpload()} title="上传时先选择分类">
          <FolderOpen size={14} />上传分类：<strong>{chosenCategory}</strong>
        </button>
      </div>
      <div className="panel doc-table docs-board">
        <div className="doc-table-head">
          <span>文件</span><span>范围</span><span>分类</span><span>字数</span><span className="doc-actions-head">操作</span>
        </div>
        <div className="doc-table-body">
          {docsLoading && <SkeletonList rows={5} />}
          {!docsLoading && visible.length === 0 && (
            <EmptyState
              title={docs.length === 0 ? '还没有文档' : '没有符合筛选的文档'}
              desc={docs.length === 0 ? '点击「上传文档」，先选择合适的分类再上传。' : '试试调整搜索词或分类筛选。'}
            />
          )}
          {visible.map((doc) => (
            <div key={doc.id} className={`doc-fold ${expandedId === doc.id ? 'active' : ''}`}>
              <button type="button" className={`doc-table-row ${expandedId === doc.id ? 'active' : ''}`} onClick={() => toggleDoc(doc.id)}>
                <strong className="doc-pick-name">
                  {expandedId === doc.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {doc.filename}
                </strong>
                <span className="chip">{doc.scope === 'shared' ? '共享' : '个人'}{doc.shared_with && doc.shared_with.length > 0 ? ` · 已共享 ${doc.shared_with.length} 人` : ''}</span>
                <span className={`cat-tag cat-tone-${toneOf(doc.category)}`}>{doc.category || '未分类'}</span>
                <span className="muted">{doc.char_count} 字 · v{doc.version || 1}</span>
                <span className="doc-row-actions">
                  <span
                    className="icon-btn"
                    title="预览完整文档"
                    onClick={(event) => {
                      event.stopPropagation()
                      setPreviewDoc({ id: doc.id, filename: doc.filename })
                    }}
                  >
                    <Eye size={14} />
                  </span>
                  <span
                    className="icon-btn"
                    title="版本记录与覆盖更新"
                    onClick={(event) => {
                      event.stopPropagation()
                      void openVersions(doc)
                    }}
                  >
                    <History size={14} />
                  </span>
                  {doc.is_owner && doc.scope !== 'shared' ? (
                    <span
                      className="icon-btn"
                      title="共享给指定人员"
                      onClick={(event) => {
                        event.stopPropagation()
                        void openShare(doc)
                      }}
                    >
                      <Users size={14} />
                    </span>
                  ) : null}
                  <span
                    className="icon-btn doc-ai-btn"
                    title="交给智能助手处理"
                    onClick={(event) => {
                      event.stopPropagation()
                      navigate('/agent', { state: { documentId: doc.id, filename: doc.filename } })
                    }}
                  >
                    <Sparkles size={14} />
                  </span>
                  {doc.scope !== 'shared' ? (
                    <span
                      className="icon-btn danger-btn"
                      onClick={async (event) => {
                        event.stopPropagation()
                        try {
                          await api.deleteDocument(doc.id)
                          if (expandedId === doc.id) setExpandedId(undefined)
                          await refresh()
                        } catch (err) {
                          setError(err instanceof Error ? err.message : '删除失败')
                        }
                      }}
                    >
                      <Trash2 size={14} />
                    </span>
                  ) : null}
                </span>
              </button>
              {expandedId === doc.id && (
                <div className="fold-preview">
                  {(chunksByDoc[doc.id] || []).map((chunk) => (
                    <article key={chunk.id} className="chunk-card">
                      <header>段落 {chunk.chunk_index + 1}</header>
                      <Markdown content={chunk.content} />
                    </article>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      {uploadOpen && (
        <Modal
          open
          title={<span className="upload-modal-title"><UploadCloud size={18} />上传文档</span>}
          onCancel={() => { if (!uploadBusy) setUploadOpen(false) }}
          width={760}
          maskClosable={false}
          footer={
            <div className="upload-modal-footer">
              <span className="muted">将归入分类：<strong>{chosenCategory}</strong></span>
              <div className="row">
                <Button disabled={uploadBusy} onClick={() => setUploadOpen(false)}>取消</Button>
                <Button
                  type="primary"
                  disabled={uploadBusy || !chosenCategory || (uploadSource === 'file' ? !uploadPick : !urlInput.trim())}
                  onClick={() => void submitUpload()}
                >
                  {uploadBusy ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
                  {uploadBusy ? '上传中...' : uploadSource === 'file' ? '确认上传' : '确认导入'}
                </Button>
              </div>
            </div>
          }
        >
          <div className="stack upload-modal-body">
            <Segmented
              block
              value={uploadSource}
              onChange={(value) => setUploadSource(value as 'file' | 'url')}
              options={[
                { label: <span className="seg-label"><Upload size={14} />本地文件</span>, value: 'file' },
                { label: <span className="seg-label"><Zap size={14} />网页链接</span>, value: 'url' },
              ]}
            />
            <div className="upload-step">
              <div className="upload-step-head">
                <strong><span className="step-no">1</span>选择文档分类</strong>
                <span className="muted">分类决定文档在知识库里的归类，上传后可用分类筛选快速找到</span>
              </div>
              <div className="cat-grid">
                {categoryRows.map((item) => {
                  const Icon = CATEGORY_ICON_MAP[item.icon] || FolderOpen
                  return (
                    <button
                      key={item.name}
                      type="button"
                      className={`cat-card cat-tone-${item.tone} ${chosenCategory === item.name ? 'active' : ''}`}
                      onClick={() => { setUploadCategory(item.name); setCustomCategory('') }}
                    >
                      <span className="cat-icon"><Icon size={18} /></span>
                      <span className="cat-text"><strong>{item.name}</strong><small>{item.description}</small></span>
                      <span className="cat-count">{item.count}</span>
                    </button>
                  )
                })}
              </div>
              <div className="cat-custom">
                <Input
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  placeholder="或新建自定义分类，例如「竞品资料」"
                  disabled={uploadBusy}
                  maxLength={30}
                />
                {customCategory.trim() && <span className="muted">将使用新分类：<strong>{customCategory.trim()}</strong></span>}
              </div>
            </div>
            <div className="upload-step">
              <div className="upload-step-head">
                <strong><span className="step-no">2</span>{uploadSource === 'file' ? '选择文件' : '填写网页链接'}</strong>
                <span className="muted">{uploadSource === 'file' ? '支持 .md / .txt / .pdf / .markdown' : '只支持公开的 http/https 网页'}</span>
              </div>
              {uploadSource === 'file' ? (
                <div
                  className={`upload-drop ${uploadDragging ? 'over' : ''} ${uploadPick ? 'picked' : ''}`}
                  onClick={() => uploadFileRef.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); setUploadDragging(true) }}
                  onDragLeave={() => setUploadDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setUploadDragging(false)
                    const picked = e.dataTransfer.files?.[0]
                    pickUploadFile(picked, setUploadPick)
                  }}
                >
                  <CloudUpload size={26} />
                  {uploadPick ? (
                    <><strong>{uploadPick.name}</strong><span className="muted">{(uploadPick.size / 1024).toFixed(1)} KB · 点击可更换</span></>
                  ) : (
                    <><strong>点击选择文件，或拖拽到这里</strong><span className="muted">选好文件和分类后点「确认上传」</span></>
                  )}
                </div>
              ) : (
                <Input value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="粘贴网页链接，如 https://..." disabled={uploadBusy} />
              )}
              <input
                ref={uploadFileRef}
                hidden
                type="file"
                accept=".md,.txt,.pdf,.markdown"
                onChange={(e) => { pickUploadFile(e.target.files?.[0], setUploadPick); e.target.value = '' }}
              />
            </div>
            {error && <p className="danger">{error}</p>}
          </div>
        </Modal>
      )}
      {shareDoc && (
        <Modal open title={`共享《${shareDoc.filename}》给指定人员`} footer={null} onCancel={() => setShareDoc(null)} width={560}>
          <div className="stack">
            <p className="muted">被选中的人可以在「我的文档」、知识问答和智能助手里看到并检索这份文档，其他人仍然看不到。</p>
            <div className="share-list">
              {allContacts.map((item) => {
                const checked = sharePick.includes(item.email)
                return (
                  <Checkbox
                    key={item.id}
                    className={`share-item ${checked ? 'active' : ''}`}
                    checked={checked}
                    onChange={() => setSharePick((prev) => (checked ? prev.filter((email) => email !== item.email) : [...prev, item.email]))}
                  >
                    <span>{item.email}</span>
                  </Checkbox>
                )
              })}
            </div>
            <div className="badcase-bar">
              <Input value={shareExtra} onChange={(e) => setShareExtra(e.target.value)} placeholder="其他邮箱，多个用逗号分隔" />
              <Button type="primary"  disabled={shareBusy} onClick={() => void saveShare()}>
                {shareBusy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}保存共享名单
              </Button>
            </div>
            <p className="muted">当前已共享给 {shareList.length} 人{shareList.length ? `：${shareList.map((item) => item.email).join('、')}` : ''}</p>
          </div>
        </Modal>
      )}
      {versionDoc && (
        <Modal open title={`《${versionDoc.filename}》版本 · 当前 v${versionDoc.version || 1}`} footer={null} onCancel={() => setVersionDoc(null)} width={760}>
          <div className="stack">
            <div className="overwrite-box">
              <strong>覆盖更新（生成新版本，旧版自动保留）</strong>
              <Input.TextArea rows={3} value={overwriteText} onChange={(e) => setOverwriteText(e.target.value)} placeholder="粘贴新全文内容，或用下面的文件覆盖..." disabled={versionBusy || Boolean(overwriteFile)} />
              <div className="badcase-bar">
                <Button disabled={versionBusy} onClick={() => overwriteFileRef.current?.click()}>
                  <Upload size={14} />{overwriteFile ? `已选：${overwriteFile.name}` : '选择文件覆盖'}
                </Button>
                <input ref={overwriteFileRef} hidden type="file" accept=".md,.txt,.pdf,.markdown" onChange={(e) => { pickUploadFile(e.target.files?.[0], setOverwriteFile); e.target.value = '' }} />
                <Input value={overwriteNote} onChange={(e) => setOverwriteNote(e.target.value)} placeholder="版本说明（可选）" />
                <Button type="primary"  disabled={versionBusy} onClick={() => void submitOverwrite()}>
                  {versionBusy ? <LoaderCircle size={14} className="spin" /> : <Upload size={14} />}保存为新版本
                </Button>
              </div>
            </div>
            <div className="modal-list version-list">
              {versionList.map((item) => (
                <div key={item.id} className="list-row version-row">
                  <div>
                    <strong>v{item.version}</strong>
                    <span className="muted"> · {item.char_count} 字 · {new Date(item.created_at).toLocaleString('zh-CN')}{item.note ? ` · ${item.note}` : ''}</span>
                  </div>
                  <div className="row">
                    <Button onClick={() => void viewVersion(item.version)}>查看</Button>
                    {item.version !== (versionDoc.version || 1) && (
                      <Button disabled={versionBusy} onClick={() => void restoreVersion(item.version)}>恢复此版本</Button>
                    )}
                  </div>
                </div>
              ))}
              {versionList.length === 0 && <p className="muted">暂无历史版本（新上传的文档会自动记录 v1）。</p>}
            </div>
            {versionPreview && (
              <div className="version-preview">
                <div className="panel-head">
                  <h2>v{versionPreview.version} 内容预览</h2>
                  <button className="icon-btn" type="button" onClick={() => setVersionPreview(null)}><X size={14} /></button>
                </div>
                <pre>{versionPreview.content.slice(0, 4000)}</pre>
              </div>
            )}
          </div>
        </Modal>
      )}
      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  )
}
