import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  BookOpen,
  Bot,
  Bookmark,
  CalendarDays,
  Camera,
  Check,
  ClipboardList,
  CloudUpload,
  FileCode,
  FolderOpen,
  GraduationCap,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock3,
  Copy,
  FileText,
  Gauge,
  GitBranch,
  History,
  Home,
  ImagePlus,
  Layers,
  Library,
  ListTodo,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Plus,
  Quote,
  RotateCcw,
  Scale,
  Search,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  Upload,
  UploadCloud,
  UserPlus,
  Users,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { Button, Checkbox, Input, Modal, Segmented, message } from 'antd'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import { AdminApp } from './admin'
import { SearchSelect } from './SearchSelect'
import VisionPage from './Vision'
import VisionHistoryPage from './VisionHistory'
import { Markdown } from './Markdown'
import { References } from './References'
import { EmptyState, SkeletonList } from './States'
import { AuthPage, Shell } from './AppChrome'
import { useAbortController } from './hooks'
import {
  api,
  canAdmin,
  clearToken,
  getToken,
  streamChat,
  type AgentRun,
  type Announcement,
  type AutomationItem,
  type BadCase,
  type CategoryResponse,
  type ChunkItem,
  type ContactItem,
  type Conversation,
  type DocumentCategory,
  type DocumentItem,
  type DocumentShareItem,
  type DocumentVersionItem,
  type EvalCaseItem,
  type EvalRun,
  type ExtractResult,
  type MemoryItem,
  type Message,
  type RagAnswer,
  type ReminderItem,
  type StreamEvent,
  type TaskTemplateItem,
  type TodoItem,
  type UsageSummary,
  type UserInfo,
  type VisionConfig,
  type VisionRecordItem,
  type VisionResult,
} from './api'

function formatAnswerTime(latencyMs: number) {
  const seconds = Math.max(0, latencyMs) / 1000
  if (seconds < 60) return `回答用时 ${seconds.toFixed(1)}s`
  return `回答用时 ${(seconds / 60).toFixed(1)}m`
}

function formatSeconds(latencyMs: number) {
  return `${(Math.round(Math.max(0, latencyMs) / 100) / 10).toFixed(1)}s`
}

const META_STORAGE_KEY = 'doccite_chat_message_meta'

type MessageMeta = {
  latency_ms?: number
  prompt_tokens?: number
  completion_tokens?: number
  cost?: number
  citations?: RagAnswer['citations']
}
type QuoteRef = { id: number; source: string; text: string }

function loadMessageMeta(): Record<number, MessageMeta> {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function HomePage() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [docs, setDocs] = useState<DocumentItem[]>([])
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
            <div key={doc.id} className="list-row">
              <span>{doc.filename}</span>
              <span className="muted">{doc.scope === 'shared' ? '共享' : '个人'} · {doc.category}</span>
            </div>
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
    </div>
  )
}

function ChatPage() {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<number | undefined>()
  const [messages, setMessages] = useState<Message[]>([])
  const [messageMeta, setMessageMeta] = useState<Record<number, MessageMeta>>(loadMessageMeta)
  const [input, setInput] = useState('')
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'streaming' | 'error'>('idle')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [extract, setExtract] = useState<ExtractResult | null>(null)
  const [query, setQuery] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [mode, setMode] = useState<'general' | 'knowledge'>('general')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [citations, setCitations] = useState<RagAnswer['citations']>([])
  const [quotes, setQuotes] = useState<QuoteRef[]>([])
  const [selectionPopover, setSelectionPopover] = useState<{ text: string; role: string; x: number; y: number } | null>(null)
  const [visionConfig, setVisionConfig] = useState<VisionConfig | null>(null)
  const [detectType, setDetectType] = useState('ADVANCED_GENERAL')
  const [imageUrl, setImageUrl] = useState('')
  const [imageName, setImageName] = useState('')
  const [visionResult, setVisionResult] = useState<VisionResult | null>(null)
  const [visionHistory, setVisionHistory] = useState<VisionRecordItem[]>([])
  const [visionPanel, setVisionPanel] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [detecting, setDetecting] = useState(false)
  const [visionError, setVisionError] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const abortRef = useAbortController()
  const logRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<TextAreaRef>(null)
  const noticeTimer = useRef<number | null>(null)
  const quoteSeq = useRef(0)
  const busy = status === 'loading' || status === 'streaming'
  const visibleConversations = conversations.filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase()))

  useEffect(() => () => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
  }, [])

  function showNotice(text: string) {
    setNotice(text)
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3600)
  }

  function patchMessageMeta(id: number, patch: MessageMeta) {
    setMessageMeta((prev) => {
      const next = { ...prev, [id]: { ...prev[id], ...patch } }
      try {
        localStorage.setItem(META_STORAGE_KEY, JSON.stringify(next))
      } catch {
        /* ignore storage quota errors */
      }
      return next
    })
  }

  function addQuote(text: string, source: string) {
    const clean = text.trim().slice(0, 600)
    if (!clean) return
    quoteSeq.current += 1
    setQuotes((prev) => [...prev, { id: quoteSeq.current, source, text: clean }].slice(-5))
    setSelectionPopover(null)
    window.getSelection()?.removeAllRanges()
    inputRef.current?.focus()
  }

  function handleSelection() {
    const selection = window.getSelection()
    const text = selection?.toString().trim() || ''
    if (text.length < 2 || !logRef.current) { setSelectionPopover(null); return }
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    if (!range || range.collapsed) { setSelectionPopover(null); return }
    const startNode = range.startContainer
    const element = startNode.nodeType === 1 ? (startNode as Element) : startNode.parentElement
    const bubble = element?.closest('.bubble')
    if (!bubble || !logRef.current.contains(bubble)) { setSelectionPopover(null); return }
    const rect = range.getBoundingClientRect()
    const logRect = logRef.current.getBoundingClientRect()
    const x = Math.max(70, Math.min(logRect.width - 70, rect.left - logRect.left + rect.width / 2))
    const y = Math.max(44, rect.top - logRect.top - 8)
    setSelectionPopover({ text, role: bubble.classList.contains('user') ? '我' : '助手', x, y })
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      showNotice('已复制到剪贴板')
    } catch {
      showNotice('复制失败，请手动选择文本')
    }
  }

  async function branchFrom(messageId?: number) {
    if (!activeId || busy) return
    try {
      const created = await api.branchConversation(activeId, messageId)
      setConversations(await api.conversations())
      setActiveId(created.id)
      setMessages(await api.messages(created.id))
      setDraft('')
      setQuotes([])
      setExtract(null)
      setCitations([])
      setError('')
      setSelectionPopover(null)
      showNotice(`已创建分支「${created.title}」，可继续提问`)
      inputRef.current?.focus()
    } catch (err) {
      setError(err instanceof Error ? err.message : '分支失败')
    }
  }

  async function refreshList() {
    setConversations(await api.conversations())
  }

  const selectedType = visionConfig?.types.find((item) => item.code === detectType)
  const recognitionSummary = visionResult?.items?.length
    ? `识别类型：${selectedType?.name || visionResult.detect_type}；检测到：${visionResult.items
        .slice(0, 5)
        .map((item) => `${item.name}(${Math.round(item.score * 1000) / 10}%)`)
        .join('、')}`
    : ''

  async function handleImageFile(file: File) {
    if (!file.type.startsWith('image/')) {
      setVisionError('请选择图片文件（JPG / PNG / WEBP / BMP / GIF）')
      return
    }
    setUploading(true)
    setVisionError('')
    try {
      const uploaded = await api.uploadVisionImage(file)
      setImageUrl(uploaded.url)
      setImageName(uploaded.filename)
      setVisionResult(null)
      setVisionPanel(true)
      showNotice('图片上传成功')
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : '图片上传失败')
    } finally {
      setUploading(false)
    }
  }

  async function runDetect() {
    if (!imageUrl || detecting) return
    setDetecting(true)
    setVisionError('')
    try {
      const data = await api.detectVision({ image_url: imageUrl, detect_type: detectType })
      setVisionResult(data)
      setVisionHistory(await api.visionHistory())
      showNotice(`识别完成 · ${data.items.length} 条结果`)
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : '识别失败')
    } finally {
      setDetecting(false)
    }
  }

  function restoreRecord(item: VisionRecordItem) {
    setImageUrl(item.image_url)
    setImageName('')
    setDetectType(item.detect_type)
    setVisionResult({
      id: item.id,
      image_url: item.image_url,
      detect_type: item.detect_type,
      engine: item.engine,
      items: item.items,
      log_id: '',
      latency_ms: 0,
      created_at: item.created_at,
    })
    setVisionPanel(true)
    setVisionError('')
  }

  function clearImage() {
    setImageUrl('')
    setImageName('')
    setVisionResult(null)
    setVisionError('')
  }

  useEffect(() => { refreshList().catch((err) => setError(err.message)) }, [])
  useEffect(() => {
    api.visionConfig().then(setVisionConfig).catch((err) => setVisionError(err.message))
    api.visionHistory().then(setVisionHistory).catch(() => undefined)
  }, [])
  useEffect(() => {
    api.meta().then((meta) => {
      setModels(meta.models || [])
      setModel(meta.model)
    }).catch(() => undefined)
  }, [])
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, draft, status])

  async function openConversation(id: number) {
    setActiveId(id)
    setExtract(null)
    setCitations([])
    setQuotes([])
    setSelectionPopover(null)
    setError('')
    setMessages(await api.messages(id))
  }

  function startNew() {
    abortRef.current?.abort()
    setActiveId(undefined)
    setMessages([])
    setDraft('')
    setExtract(null)
    setCitations([])
    setQuotes([])
    setSelectionPopover(null)
    setError('')
    setStatus('idle')
  }

  async function send(retry = false, preset?: string) {
    const base = (preset ?? (retry ? (messages.filter((item) => item.role === 'user').at(-1)?.content || input) : input)).trim()
    if (!base || busy) return
    const quotedBlock = !retry && quotes.length
      ? quotes.map((q) => `> 引用${q.source}：${q.text.replace(/\n/g, ' ')}`).join('\n') + '\n\n'
      : ''
    const content = (quotedBlock + base).trim()
    const sendImage = retry ? '' : imageUrl
    const sendContext = retry ? '' : recognitionSummary
    const optimisticContent = sendImage ? `${content}\n\n![上传图片](${sendImage})` : content
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    let doneEvent: Extract<StreamEvent, { type: 'done' }> | undefined
    setStatus('loading')
    setError('')
    setDraft('')
    if (!retry) {
      setMessages((prev) => [...prev, { id: Date.now(), role: 'user', content: optimisticContent, prompt_tokens: 0, completion_tokens: 0, cost: 0 }])
      setInput('')
    }
    try {
      await streamChat(
        { conversation_id: activeId, content, retry, mode, model, image_url: sendImage, recognition_context: sendContext },
        (event) => {
          if (event.type === 'token') {
            setStatus('streaming')
            setDraft((prev) => prev + event.content)
          }
          if (event.type === 'reset') {
            setDraft('')
            setStatus('streaming')
            setError('')
          }
          if (event.type === 'error') {
            setStatus('error')
            setError(event.message)
          }
          if (event.type === 'done') {
            doneEvent = event
            setActiveId(event.conversation_id)
            setCitations(event.citations || [])
          }
        },
        controller.signal,
      )
      const list = await api.conversations()
      setConversations(list)
      const current = doneEvent?.conversation_id || activeId || list[0]?.id
      if (current) {
        const refreshed = await api.messages(current)
        setActiveId(current)
        setMessages(refreshed)
        if (doneEvent) {
          const assistant = [...refreshed].reverse().find((item) => item.role === 'assistant')
          if (assistant) {
            patchMessageMeta(assistant.id, {
              latency_ms: doneEvent.latency_ms,
              prompt_tokens: doneEvent.prompt_tokens,
              completion_tokens: doneEvent.completion_tokens,
              cost: doneEvent.cost,
              citations: doneEvent.citations || [],
            })
          }
        }
      }
      if (!retry) setQuotes([])
      setDraft('')
      setStatus('idle')
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setStatus('idle')
        setError('已停止生成')
        return
      }
      setStatus('error')
      setError(err instanceof Error ? err.message : '对话失败')
    }
  }

  async function saveTitle(id: number) {
    const title = editingTitle.trim()
    setEditingId(null)
    if (!title) return
    try {
      await api.renameConversation(id, title)
      await refreshList()
    } catch (err) {
      setError(err instanceof Error ? err.message : '重命名失败')
    }
  }

  return (
    <div className="page page-fill">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Ask</p>
          <h1 className="page-title"><MessageSquare size={22} />智能问答</h1>
        </div>
        <div className="toolbar-picks">
          <Segmented
            value={mode}
            onChange={(value) => setMode(value as 'general' | 'knowledge')}
            options={[
              { value: 'general', label: '通用对话' },
              { value: 'knowledge', label: '基于知识库' },
            ]}
          />
          <SearchSelect
            value={model}
            options={(models.length ? models : [model]).filter(Boolean).map((item) => ({ value: item, label: item }))}
            onChange={setModel}
            ariaLabel="选择模型"
          />
        </div>
      </header>
      <div className="chat-workspace">
        <aside className="panel conv-rail">
          <Button type="primary" className="new-chat"  onClick={startNew}><Plus size={16} />新对话</Button>
          <label className="search-box">
            <Search size={15} />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索会话" />
          </label>
          <div className="conv-list">
            {visibleConversations.length === 0 && <EmptyState title={conversations.length === 0 ? '还没有会话' : '没有匹配的会话'} />}
            {visibleConversations.map((item) => (
              <div key={item.id} className={`conv-item ${activeId === item.id ? 'active' : ''}`}>
                {editingId === item.id ? (
                  <Input
                    autoFocus
                    value={editingTitle}
                    onChange={(e) => setEditingTitle(e.target.value)}
                    onBlur={() => saveTitle(item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveTitle(item.id)
                      if (e.key === 'Escape') setEditingId(null)
                    }} />
                ) : (
                  <button className="conv-open" onClick={() => openConversation(item.id)}>
                    {item.title.startsWith('分支 · ') && <GitBranch size={12} className="conv-branch-icon" />}
                    {item.title}
                  </button>
                )}
                <div className="conv-tools">
                  <button type="button" title="重命名" onClick={() => { setEditingId(item.id); setEditingTitle(item.title) }}><Pencil size={13} /></button>
                  <button type="button" title="删除" onClick={async () => {
                    try {
                      await api.deleteConversation(item.id)
                      if (activeId === item.id) startNew()
                      await refreshList()
                    } catch (err) {
                      setError(err instanceof Error ? err.message : '删除失败')
                    }
                  }}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </aside>
        <section className="panel chat-main">
          {notice && <div className="chat-notice"><Check size={14} />{notice}</div>}
          <div className="chat-log-area">
            <div className="chat-log" ref={logRef} onMouseUp={handleSelection}>
              {messages.length === 0 && !draft && (
                <div className="empty-hint">
                  <MessageSquare size={28} />
                  <strong>开始一段新对话</strong>
                  <p>可以直接提问，也可以先试下面这些。</p>
                  <div className="prompt-row">
                    {['用三句话介绍 DocCite', '检索不到资料时应该怎么做', '帮我列一个评测检查清单'].map((item) => (
                      <button key={item} type="button" onClick={() => send(false, item)}>{item}</button>
                    ))}
                  </div>
                  <p className="hint-line">小技巧：选中文字可引用 · 悬停消息可分支对话</p>
                </div>
              )}
              {messages.map((item, index) => {
                const meta = messageMeta[item.id]
                const isLastAssistant = item.role === 'assistant' && index === messages.length - 1
                const refs = meta?.citations?.length ? meta.citations : (isLastAssistant && citations.length ? citations : [])
                return (
                  <div key={item.id} className={`bubble ${item.role}`}>
                    <span className="bubble-role">{item.role === 'user' ? '我' : '助手'}</span>
                    <Markdown content={item.content} />
                    {refs.length > 0 && <References items={refs} />}
                    {item.role === 'assistant' && (
                      <div className="bubble-foot">
                        {(meta?.latency_ms ?? item.latency_ms) ? (
                          <span className="bubble-metric"><Clock3 size={12} />{formatAnswerTime((meta?.latency_ms ?? item.latency_ms) || 0)}</span>
                        ) : null}
                        <div className="bubble-actions">
                          <button type="button" className="bubble-action" title="引用这条消息" onClick={() => addQuote(item.content, '助手')}><Quote size={12} />引用</button>
                          <button type="button" className="bubble-action" title="复制内容" onClick={() => copyText(item.content)}><Copy size={12} />复制</button>
                          {activeId && (
                            <button type="button" className="bubble-action" title="从这条消息分支对话" onClick={() => branchFrom(item.id)}><GitBranch size={12} />分支</button>
                          )}
                          {isLastAssistant && (
                            <button type="button" className="bubble-action" title="重新生成回答" disabled={busy} onClick={() => send(true)}><RotateCcw size={12} />重生成</button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
              {draft && (
                <div className="bubble assistant streaming">
                  <span className="bubble-role">助手</span>
                  <Markdown content={draft} />
                </div>
              )}
              {status === 'loading' && <p className="muted typing"><LoaderCircle size={14} className="spin" /> {mode === 'knowledge' ? '正在检索知识库...' : '正在连接模型...'}</p>}
            </div>
            {selectionPopover && (
              <div className="quote-popover" style={{ left: selectionPopover.x, top: selectionPopover.y }}>
                <span>引用选中内容</span>
                <button type="button" onClick={() => addQuote(selectionPopover.text, `来自${selectionPopover.role}`)}>引用</button>
              </div>
            )}
          </div>
          {error && <p className="danger">{error}</p>}
          {extract && (
            <div className="extract-card">
              <strong>{extract.title}</strong>
              <p>{extract.summary}</p>
              <p className="muted">标签：{extract.tags.join('、')}</p>
              <p>待办：{extract.action_items.join('；')}</p>
            </div>
          )}
          <div className="chat-vision">
            <div className="chat-vision-bar">
              <button type="button" className={`icon-btn ${visionPanel ? 'on' : ''}`} onClick={() => setVisionPanel((value) => !value)}><ImagePlus size={15} />图片</button>
              {imageUrl ? (
                <>
                  <img className="vision-attach-thumb" src={imageUrl} alt="上传的图片" />
                  <span className="chat-vision-name">{imageName || '已上传图片'}</span>
                  {recognitionSummary && <span className="vision-ctx-flag"><Check size={12} />已识别 {visionResult?.items.length} 条</span>}
                  <button className="icon-btn" type="button" title="移除图片" onClick={clearImage}><X size={14} /></button>
                </>
              ) : (
                <span className="muted chat-vision-hint">上传图片并识别，回答会带上图片与识别结果</span>
              )}
            </div>
            {visionPanel && (
              <div className="chat-vision-panel">
                {visionConfig && !visionConfig.oss_ready && (
                  <p className="vision-notice">图片上传服务暂不可用，暂时无法上传图片，请联系管理员。</p>
                )}
                {visionConfig?.active_engine === 'unconfigured' && (
                  <p className="vision-notice">图片识别服务暂不可用，暂时无法识别图片，请联系管理员。</p>
                )}
                <div className="vision-types">
                  {(visionConfig?.types || []).map((item) => (
                    <button
                      type="button"
                      key={item.code}
                      className={`vision-type-pill ${detectType === item.code ? 'active' : ''}`}
                      onClick={() => setDetectType(item.code)}
                    >{item.name}</button>
                  ))}
                </div>
                <div
                  className={`vision-dropzone chat-vision-drop ${dragging ? 'dragging' : ''} ${imageUrl ? 'has-image' : ''}`}
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDragging(false)
                    const file = e.dataTransfer.files?.[0]
                    if (file) void handleImageFile(file)
                  }}
                >
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void handleImageFile(file)
                      e.target.value = ''
                    }}
                  />
                  {uploading ? (
                    <span className="vision-drop-hint"><LoaderCircle size={22} className="spin" /><strong>正在上传图片...</strong></span>
                  ) : imageUrl ? (
                    <img className="chat-vision-preview" src={imageUrl} alt="图片预览" />
                  ) : (
                    <span className="vision-drop-hint"><UploadCloud size={22} /><strong>点击、拖拽或粘贴图片</strong><span>JPG / PNG / WEBP，最大 10MB</span></span>
                  )}
                </div>
                <div className="chat-vision-actions">
                  <Button 
                    disabled={!imageUrl || detecting || visionConfig?.active_engine === 'unconfigured'}
                    onClick={() => void runDetect()}><Zap size={14} />{detecting ? '识别中...' : '识别图片'}</Button>
                  {visionResult && visionResult.latency_ms > 0 && <span className="muted">耗时 {formatSeconds(visionResult.latency_ms)}</span>}
                  <button className="text-link" type="button" onClick={() => setVisionPanel(false)}>收起</button>
                </div>
                {visionError && <p className="danger">{visionError}</p>}
                {visionResult && visionResult.items.length > 0 && (
                  <div className="vision-result-list">
                    {visionResult.items.map((item, index) => (
                      <div className="vision-result-card" key={`${item.name}-${index}`}>
                        <div className="vision-result-top">
                          <span className="vision-rank">#{index + 1}</span>
                          <strong>{item.name}</strong>
                          {item.root && <span className="vision-root">{item.root}</span>}
                          <span className="vision-score">{Math.round(item.score * 1000) / 10}%</span>
                        </div>
                        <div className="vision-bar"><i style={{ width: `${Math.max(2, Math.round(item.score * 100))}%` }} /></div>
                        {item.description && <p className="vision-desc">{item.description}</p>}
                        {item.baike_url && <a className="vision-link" href={item.baike_url} target="_blank" rel="noreferrer">查看百科</a>}
                      </div>
                    ))}
                  </div>
                )}
                {visionHistory.length > 0 && (
                  <div className="chat-vision-history">
                    <div className="chat-vision-history-head"><Layers size={13} />识别历史</div>
                    <div className="vision-history-list">
                      {visionHistory.map((item) => (
                        <div className="vision-history-item" key={item.id}>
                          <button type="button" onClick={() => restoreRecord(item)}>
                            <img src={item.image_url} alt="" />
                            <span><strong>{item.items[0]?.name || item.detect_type}</strong><small>{item.created_at.slice(5, 16).replace('T', ' ')}</small></span>
                          </button>
                          <button className="icon-btn" type="button" title="删除记录" onClick={async () => {
                            try {
                              await api.deleteVisionRecord(item.id)
                              setVisionHistory((prev) => prev.filter((row) => row.id !== item.id))
                            } catch (err) {
                              setVisionError(err instanceof Error ? err.message : '删除失败')
                            }
                          }}><Trash2 size={13} /></button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="composer">
            {quotes.length > 0 && (
              <div className="quote-strip">
                {quotes.map((q) => (
                  <div className="quote-chip" key={q.id}>
                    <Quote size={13} />
                    <span className="quote-source">{q.source}</span>
                    <span className="quote-text">{q.text}</span>
                    <button className="icon-btn" type="button" title="移除引用" onClick={() => setQuotes((prev) => prev.filter((item) => item.id !== q.id))}><X size={13} /></button>
                  </div>
                ))}
                <button className="text-link quote-clear" type="button" onClick={() => setQuotes([])}>清空引用</button>
              </div>
            )}
            <Input.TextArea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="输入问题，按 Enter 发送；可直接粘贴图片"
              onPaste={(e) => {
                const file = Array.from(e.clipboardData.files).find((item) => item.type.startsWith('image/'))
                if (file) {
                  e.preventDefault()
                  void handleImageFile(file)
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send(false)
                }
              }} />
            <div className="composer-actions">
              <div className="composer-tools">
                <button className="icon-btn" type="button" title="重试上一条" disabled={busy || messages.length === 0} onClick={() => send(true)}><RotateCcw size={15} />重试</button>
                <button className="icon-btn" type="button" title="生成摘要" disabled={busy} onClick={async () => {
                  try {
                    const source = messages.map((item) => `${item.role}: ${item.content}`).join('\n') || input || '请摘要当前对话'
                    setExtract(await api.extract(source))
                  } catch (err) {
                    setError(err instanceof Error ? err.message : '结构化输出失败')
                  }
                }}>摘要</button>
              </div>
              {busy ? (
                <Button onClick={() => abortRef.current?.abort()}><Square size={14} />停止</Button>
              ) : (
                <Button type="primary" className="send-btn"   disabled={!input.trim()} onClick={() => send(false)}><Send size={16} />发送</Button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}

function KnowledgePage() {
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [chunksByDoc, setChunksByDoc] = useState<Record<number, ChunkItem[]>>({})
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [question, setQuestion] = useState('检索不到时应该怎么做')
  const [answer, setAnswer] = useState<RagAnswer | null>(null)
  const [badCases, setBadCases] = useState<BadCase[]>([])
  const [note, setNote] = useState('')
  const [kind, setKind] = useState('retrieve')
  const [error, setError] = useState('')
  const [activeChunk, setActiveChunk] = useState<number | null>(null)
  const [selectedDoc, setSelectedDoc] = useState<number | undefined>()
  const [asking, setAsking] = useState(false)
  const [badOpen, setBadOpen] = useState(false)
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [retrievalMode, setRetrievalMode] = useState<'hybrid' | 'semantic' | 'keyword'>('hybrid')
  const askingRef = useRef(false)

  async function refresh() {
    setDocs(await api.documents())
    setBadCases(await api.badCases())
  }

  useEffect(() => { refresh().catch((err) => setError(err.message)) }, [])
  useEffect(() => {
    api.meta().then((meta) => {
      setModels(meta.models || [])
      setModel(meta.model)
    }).catch(() => undefined)
  }, [])

  async function toggleDoc(id: number) {
    setSelectedDoc(id)
    const next = !expanded[id]
    setExpanded((prev) => ({ ...prev, [id]: next }))
    if (next && !chunksByDoc[id]) {
      const rows = await api.chunks(id)
      setChunksByDoc((prev) => ({ ...prev, [id]: rows }))
    }
  }

  async function ask() {
    if (askingRef.current || !question.trim()) return
    askingRef.current = true
    setAsking(true)
    setError('')
    try {
      setAnswer(await api.ask(question, selectedDoc, model, retrievalMode))
    } catch (err) {
      setError(err instanceof Error ? err.message : '提问失败')
    } finally {
      askingRef.current = false
      setAsking(false)
    }
  }

  return (
    <div className="page page-fill">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Knowledge</p>
          <h1 className="page-title"><Library size={22} />知识问答</h1>
        </div>
        <div className="toolbar-picks">
          <SearchSelect
            value={retrievalMode}
            title="检索方式"
            ariaLabel="检索方式"
            options={[
              { value: 'hybrid', label: '混合检索（语义 + 关键词）' },
              { value: 'semantic', label: '仅语义检索' },
              { value: 'keyword', label: '仅关键词检索' },
            ]}
            onChange={(value) => setRetrievalMode(value as 'hybrid' | 'semantic' | 'keyword')}
          />
          <SearchSelect
            value={model}
            options={(models.length ? models : [model]).filter(Boolean).map((item) => ({ value: item, label: item }))}
            onChange={setModel}
            ariaLabel="选择模型"
          />
          <Button onClick={() => setBadOpen(true)}>坏例记录</Button>
        </div>
      </header>
      {error && <p className="danger">{error}</p>}
      <div className="knowledge-layout">
        <aside className="panel doc-rail">
          <div className="rail-head">
            <strong>文档</strong>
            <span className="muted">{docs.length}</span>
          </div>
          {docs.map((doc) => (
            <div key={doc.id} className={`doc-fold ${selectedDoc === doc.id ? 'active' : ''}`}>
              <button className={`doc-pick ${selectedDoc === doc.id ? 'active' : ''}`} onClick={() => toggleDoc(doc.id)}>
                <span className="doc-pick-name">
                  {expanded[doc.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {doc.filename}
                </span>
                <span className="doc-pick-meta">
                  <span className="chip">{doc.scope === 'shared' ? '共享' : '个人'}</span>
                  {doc.category}
                </span>
              </button>
              {expanded[doc.id] && (
                <div className="fold-chunks">
                  {(chunksByDoc[doc.id] || []).map((chunk) => (
                    <button
                      key={chunk.id}
                      type="button"
                      className={`fold-chunk ${activeChunk === chunk.id ? 'active' : ''}`}
                      onClick={() => setActiveChunk(chunk.id)}
                    >
                      段落 {chunk.chunk_index + 1}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </aside>
        <section className="panel ask-panel">
          <div className="ask-box">
            <Input.TextArea value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="输入要检索的问题" disabled={asking} />
            <Button type="primary" disabled={asking} onClick={ask}>{asking ? <><LoaderCircle size={16} className="spin" />检索中</> : '提问'}</Button>
          </div>
          {asking && (
            <div className="loading-card">
              <LoaderCircle size={18} className="spin" />
              <div>
                <strong>正在检索并生成回答</strong>
                <p className="muted">请稍候，重复点击不会再次提交。</p>
              </div>
            </div>
          )}
          {answer && !asking && (
            <div className="answer-block">
              <div className="answer-text">
                <Markdown content={answer.answer} />
                {answer.citations.length > 0 && (
                  <References
                    items={answer.citations}
                    onOpen={async (item) => {
                      setSelectedDoc(item.document_id)
                      setExpanded((prev) => ({ ...prev, [item.document_id]: true }))
                      if (!chunksByDoc[item.document_id]) {
                        const rows = await api.chunks(item.document_id)
                        setChunksByDoc((prev) => ({ ...prev, [item.document_id]: rows }))
                      }
                      setActiveChunk(item.chunk_id)
                    }}
                  />
                )}
              </div>
              {answer.refused && <p className="muted">已拒答</p>}
              <div className="row">
                <Button onClick={() => api.feedback({ question, answer: answer.answer, rating: 'up' })}>有帮助</Button>
                <Button onClick={() => api.feedback({ question, answer: answer.answer, rating: 'down', note: '回答不够准确' })}>没帮助</Button>
              </div>
            </div>
          )}
        </section>
      </div>
      <Modal open={badOpen} title="坏例记录" footer={null} onCancel={() => setBadOpen(false)} width={620}>
        <div className="stack">
            <div className="badcase-bar">
              <SearchSelect
                value={kind}
                options={[
                  { value: 'chunk', label: '切分问题' },
                  { value: 'retrieve', label: '召回问题' },
                  { value: 'generate', label: '生成问题' },
                ]}
                onChange={setKind}
              />
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="说明这次为什么不好" />
              <Button onClick={async () => {
                await api.addBadCase({ kind, question, note })
                setNote('')
                await refresh()
              }}>记下坏例</Button>
            </div>
            <div className="modal-list">
              {badCases.length === 0 && <p className="muted">还没有坏例。</p>}
              {badCases.map((item) => <div key={item.id} className="list-row"><span>{item.question}</span><span className="muted">{item.kind} · {item.note}</span></div>)}
            </div>
        </div>
      </Modal>
    </div>
  )
}

const CATEGORY_ICON_MAP: Record<string, LucideIcon> = {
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

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

function pickUploadFile(file: File | undefined, apply: (file: File) => void) {
  if (!file) return
  if (file.size > MAX_UPLOAD_BYTES) {
    message.error('文件超过 10MB 上限，请压缩或拆分后再上传')
    return
  }
  apply(file)
}

function DocsPage() {
  const navigate = useNavigate()
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [chunksByDoc, setChunksByDoc] = useState<Record<number, ChunkItem[]>>({})
  const [expandedId, setExpandedId] = useState<number | undefined>()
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
          <span>文件</span><span>范围</span><span>分类</span><span>字数</span><span></span>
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
    </div>
  )
}

type AgentStepView = AgentRun['steps'][number]

const AGENT_STATUS: Record<string, { label: string; tone: string }> = {
  running: { label: '执行中', tone: 'running' },
  completed: { label: '已完成', tone: 'done' },
  awaiting_approval: { label: '等待确认', tone: 'waiting' },
  rejected: { label: '已拒绝', tone: 'rejected' },
  stopped: { label: '已停止', tone: 'stopped' },
}

const AGENT_EXAMPLES = [
  '阅读我最近上传的文档，生成摘要并把里面的行动项整理成待办',
  '把我现在未完成的待办整理成一份工作清单文档',
  '明天早上 9 点发邮件提醒我提交周报',
  '每周一早上 9 点把我最近的文档汇总发到我的邮箱',
]

const DOC_QUICK_TASKS = [
  { label: '整体整理', prompt: '生成内容摘要，把行动项整理成待办，并把摘要和要点整理成一篇文档保存下来。' },
  { label: '生成摘要', prompt: '生成一份内容摘要，提炼结论和要点。' },
  { label: '提取行动项', prompt: '提取文档里可以执行的行动项，整理成待办事项。' },
  { label: '生成整理文档', prompt: '把文档内容整理成一篇结构清晰的笔记文档（含摘要、要点和行动项）并保存。' },
]

const TOOL_RISK_LABELS: Record<string, string> = {
  read: '只读',
  write: '写入',
  destructive: '删除',
  unknown: '未知',
}

const AGENT_ARG_LABELS: Record<string, string> = {
  query: '检索词',
  top_k: '数量',
  keyword: '关键词',
  limit: '数量',
  document_id: '文档 ID',
  todo_id: '待办 ID',
  status: '状态',
  topic: '主题',
  points: '要点',
  title: '标题',
  filename: '文件名',
  content: '内容',
  body: '正文',
  category: '分类',
  to: '收件人',
  subject: '邮件主题',
  remind_at: '提醒时间',
  reminder_id: '提醒 ID',
  channel: '发送渠道',
  assignee: '负责人',
  due_at: '截止时间',
  task: '任务说明',
  frequency: '频率',
  time: '执行时间',
  weekday: '星期',
  day_of_month: '每月日期',
  recipients: '收件人',
  automation_id: '周期任务 ID',
}

const REMINDER_STATUS_LABELS: Record<string, string> = {
  pending: '待发送',
  sent: '已发送',
  failed: '发送失败',
  cancelled: '已取消',
}

const CHANNEL_LABELS: Record<string, string> = {
  email: '邮件',
  webhook: '群机器人',
  both: '邮件 + 群机器人',
}

const FREQUENCY_LABELS: Record<string, string> = {
  daily: '每天',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',
  workday: '每个工作日',
  holiday: '仅法定节假日',
}

const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

function describeAutomation(item: AutomationItem): string {
  if (item.schedule_text) return item.schedule_text
  const frequency = FREQUENCY_LABELS[item.frequency] || item.frequency
  if (item.frequency === 'weekly') {
    const days = (item.weekdays || '').split(',').filter(Boolean).map((value) => WEEKDAY_NAMES[Number(value)]).filter(Boolean)
    return `${frequency}${days.length ? days.join('、') : WEEKDAY_NAMES[item.weekday ?? 0] || ''} ${item.time_of_day}`
  }
  if (item.frequency === 'monthly') return `${frequency} ${item.day_of_month || 1} 号 ${item.time_of_day}`
  if (item.frequency === 'yearly') return `${frequency} ${item.month_of_year || 1} 月 ${item.day_of_month || 1} 日 ${item.time_of_day}`
  return `${frequency} ${item.time_of_day}`
}

function humanArgValue(key: string, value: unknown): string {
  if (key === 'status') {
    const map: Record<string, string> = { open: '待处理', done: '已完成', ...REMINDER_STATUS_LABELS }
    if (typeof value === 'string' && map[value]) return map[value]
  }
  if ((key === 'remind_at' || key === 'due_at') && typeof value === 'string') {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    }
  }
  if (key === 'channel' && typeof value === 'string') {
    return CHANNEL_LABELS[value] || value
  }
  if (key === 'frequency' && typeof value === 'string') {
    return FREQUENCY_LABELS[value] || value
  }
  if (key === 'weekday' && typeof value === 'number') {
    return WEEKDAY_NAMES[value] || String(value)
  }
  if (key === 'day_of_month' && typeof value === 'number') {
    return `${value} 号`
  }
  if (Array.isArray(value)) return value.map((item) => String(item)).join('、')
  if (value !== null && typeof value === 'object') return JSON.stringify(value)
  return String(value ?? '')
}

function argEntries(args: unknown): { key: string; label: string; value: string }[] {
  if (!args || typeof args !== 'object') return []
  return Object.entries(args as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => ({
      key,
      label: AGENT_ARG_LABELS[key] || key,
      value: humanArgValue(key, value),
    }))
}

function toolResultSummary(name: string, result: unknown): { ok: boolean; text: string; detail: string } {
  const data = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>
  const detail = JSON.stringify(result, null, 2)
  if (typeof data.error === 'string' && data.error) {
    return { ok: false, text: data.error, detail }
  }
  const list = (value: unknown) => (Array.isArray(value) ? value : [])
  switch (name) {
    case 'search_knowledge': {
      const hits = list(data.hits) as { filename?: string }[]
      const files = [...new Set(hits.map((hit) => hit.filename).filter(Boolean))]
      return {
        ok: true,
        text: hits.length ? `找到 ${hits.length} 段资料，来自 ${files.slice(0, 3).join('、') || '知识库'}` : '没有检索到相关资料',
        detail,
      }
    }
    case 'get_document':
      return {
        ok: true,
        text: `《${data.filename || '文档'}》· ${data.char_count ?? 0} 字${data.truncated ? '（正文较长，仅读取前半部分）' : '，已读取全文'}`,
        detail,
      }
    case 'list_documents': {
      const docs = list(data.documents) as { filename?: string }[]
      const names = docs.slice(0, 3).map((doc) => `《${doc.filename}》`).join('、')
      return { ok: true, text: `共 ${data.total ?? docs.length} 份文档${docs.length ? `：${names}${docs.length > 3 ? ' 等' : ''}` : ''}`, detail }
    }
    case 'list_todos': {
      const todos = list(data.todos) as { title?: string; status?: string }[]
      const openCount = todos.filter((todo) => todo.status !== 'done').length
      return { ok: true, text: `共 ${data.total ?? todos.length} 条待办，其中 ${openCount} 条待处理`, detail }
    }
    case 'draft_note':
      return { ok: true, text: `已生成笔记草稿（${String(data.draft || '').length} 字）`, detail }
    case 'create_document':
      return {
        ok: true,
        text: `已生成文档《${data.filename || ''}》· ${data.char_count ?? 0} 字，共 ${data.chunk_count ?? 0} 个段落`,
        detail,
      }
    case 'create_todo': {
      const extras: string[] = []
      if (data.assignee) extras.push(`负责人 ${data.assignee}`)
      if (data.due_at_text) extras.push(`截止 ${data.due_at_text}`)
      return { ok: true, text: `已创建待办「${data.title || ''}」${extras.length ? `（${extras.join('，')}）` : ''}`, detail }
    }
    case 'update_todo':
      return {
        ok: true,
        text: `已更新待办「${data.title || ''}」为${data.status === 'done' ? '已完成' : '待处理'}`,
        detail,
      }
    case 'delete_todo':
      return { ok: true, text: `已删除待办「${data.title || ''}」`, detail }
    case 'rename_document':
      return { ok: true, text: `已重命名为《${data.filename || ''}》`, detail }
    case 'delete_document':
      return { ok: true, text: `已删除文档《${data.filename || ''}》`, detail }
    case 'send_email':
      return { ok: true, text: `已发送邮件至 ${data.to || ''}，主题「${data.subject || ''}」`, detail }
    case 'create_reminder': {
      const channel = String(data.channel || 'email')
      const target = channel === 'webhook' ? '群机器人' : (data.to || '')
      return {
        ok: true,
        text: `已创建提醒「${data.title || ''}」，将于 ${data.remind_at_text || data.remind_at || ''} 通过${CHANNEL_LABELS[channel] || '邮件'}发送到 ${target}`,
        detail,
      }
    }
    case 'list_reminders': {
      const reminders = list(data.reminders) as { status?: string }[]
      const pending = reminders.filter((item) => item.status === 'pending').length
      return { ok: true, text: `共 ${data.total ?? reminders.length} 条提醒，其中 ${pending} 条待发送`, detail }
    }
    case 'cancel_reminder':
      return { ok: true, text: `已取消提醒「${data.title || ''}」`, detail }
    case 'create_automation':
      return {
        ok: true,
        text: `已创建周期任务「${data.title || ''}」：${data.schedule || ''}，下次执行 ${data.next_run_text || ''}，收件人 ${data.recipients || ''}`,
        detail,
      }
    case 'list_automations': {
      const rows = list(data.automations) as { enabled?: boolean }[]
      const active = rows.filter((item) => item.enabled !== false).length
      return { ok: true, text: `共 ${data.total ?? rows.length} 条周期任务，其中 ${active} 条启用`, detail }
    }
    case 'cancel_automation':
      return { ok: true, text: `已取消周期任务「${data.title || ''}」`, detail }
    default:
      return { ok: true, text: '操作已完成', detail }
  }
}

function AgentArgs({ args }: { args: ReturnType<typeof argEntries> }) {
  const chips = args.filter((item) => item.key !== 'content' && item.key !== 'body')
  const previews = args.filter((item) => item.key === 'content' || item.key === 'body')
  return (
    <>
      {chips.length > 0 && (
        <div className="agent-args">
          {chips.map((item) => (
            <span key={item.key}><em>{item.label}</em>{item.value}</span>
          ))}
        </div>
      )}
      {previews.map((item) => (
        <div className="agent-doc-content" key={item.key}>
          <em>{item.label}</em>
          <pre>{item.value.length > 700 ? `${item.value.slice(0, 700)}…` : item.value}</pre>
          {item.value.length > 700 && <span className="agent-doc-more">共 {item.value.length} 字，此处仅预览开头</span>}
        </div>
      ))}
    </>
  )
}

function AgentToolCallCard({ step }: { step: AgentStepView }) {
  const payload = step.payload
  const args = argEntries(payload.arguments)
  const risk = String(payload.risk || 'read')
  return (
    <div className="agent-step agent-step-call">
      <span className="agent-step-icon"><Wrench size={14} /></span>
      <div className="agent-step-body">
        <div className="agent-step-head">
          <strong>{String(payload.label || payload.name || '调用工具')}</strong>
          <span className={`agent-risk ${risk}`}>{TOOL_RISK_LABELS[risk] || '工具'}</span>
          <code className="agent-tool-name">{String(payload.name || '')}</code>
        </div>
        {args.length > 0 && <AgentArgs args={args} />}
      </div>
    </div>
  )
}

function AgentToolResultCard({ step }: { step: AgentStepView }) {
  const payload = step.payload
  const info = toolResultSummary(String(payload.name || ''), payload.result)
  const ok = payload.ok !== false && info.ok
  return (
    <div className={`agent-step agent-step-result ${ok ? 'ok' : 'fail'}`}>
      <span className="agent-step-icon">{ok ? <CircleCheck size={14} /> : <CircleX size={14} />}</span>
      <div className="agent-step-body">
        <div className="agent-step-head">
          <strong>{String(payload.label || payload.name || '执行结果')}</strong>
          {payload.approved === true && <span className="agent-risk approved">已确认</span>}
        </div>
        <p className="agent-step-text">{info.text}</p>
        <details className="agent-raw">
          <summary>查看返回数据</summary>
          <pre>{info.detail}</pre>
        </details>
      </div>
    </div>
  )
}

function AgentApprovalCard({
  step,
  state,
  busy,
  onDecide,
}: {
  step: AgentStepView
  state: 'active' | 'confirmed' | 'rejected'
  busy: boolean
  onDecide: (approved: boolean, secondConfirm?: string) => void
}) {
  const payload = step.payload
  const calls = Array.isArray(payload.calls) ? payload.calls as Record<string, unknown>[] : []
  const needSecond = calls.some((call) => call.sensitive === true || String(call.risk || '') === 'destructive' || String(call.name || '') === 'send_email')
  const [confirmText, setConfirmText] = useState('')
  const secondReady = !needSecond || confirmText.trim() === '确认执行'
  const heading = state === 'active'
    ? '需要你确认后才会执行'
    : state === 'rejected'
      ? '以下操作未被执行'
      : '已确认的操作'
  const description = state === 'rejected'
    ? '你已拒绝本次操作，没有修改任何数据。'
    : String(payload.reason || '以下操作会修改数据，请确认是否执行')
  return (
    <div className={`agent-approval ${state}`}>
      <div className="agent-approval-head">
        <span className="agent-approval-icon"><ShieldAlert size={16} /></span>
        <div>
          <strong>{heading}</strong>
          <p>{description}</p>
        </div>
      </div>
      <ul className="agent-approval-list">
        {calls.map((call, index) => {
          const risk = String(call.risk || 'write')
          return (
            <li key={`${String(call.id || '')}-${index}`}>
              <div className="agent-approval-line">
                <span className={`agent-risk ${risk}`}>{TOOL_RISK_LABELS[risk] || '写入'}</span>
                <strong>{String(call.label || call.name || '操作')}</strong>
                <code className="agent-tool-name">{String(call.name || '')}</code>
              </div>
              {argEntries(call.arguments).length > 0 && <AgentArgs args={argEntries(call.arguments)} />}
            </li>
          )
        })}
      </ul>
      {state === 'active' && needSecond && (
        <div className="agent-second-confirm">
          <p className="muted">这是敏感操作（对外发送邮件或删除数据），请再输入「确认执行」二次确认：</p>
          <Input
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder="请输入：确认执行"
            disabled={busy} />
        </div>
      )}
      {state === 'active' && (
        <div className="agent-approval-actions">
          <Button type="primary"  disabled={busy || !secondReady} onClick={() => onDecide(true, confirmText)}>
            {busy ? <LoaderCircle size={14} className="spin" /> : <Check size={15} />}确认执行
          </Button>
          <Button disabled={busy} onClick={() => onDecide(false)}>
            <X size={15} />拒绝
          </Button>
        </div>
      )}
    </div>
  )
}

function AgentPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const incoming = (location.state || null) as { documentId?: number; filename?: string } | null
  const [docContext, setDocContext] = useState<{ id: number; filename: string } | null>(
    incoming?.documentId ? { id: incoming.documentId, filename: incoming.filename || `文档 ${incoming.documentId}` } : null,
  )
  const [goal, setGoal] = useState('')
  const [run, setRun] = useState<AgentRun | null>(null)
  const [todos, setTodos] = useState<TodoItem[]>([])
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [automations, setAutomations] = useState<AutomationItem[]>([])
  const [contacts, setContacts] = useState<ContactItem[]>([])
  const [templates, setTemplates] = useState<TaskTemplateItem[]>([])
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [memoryInput, setMemoryInput] = useState('')
  const [parentRun, setParentRun] = useState<AgentRun | null>(null)
  const [replayIndex, setReplayIndex] = useState<number | null>(null)
  const [recipients, setRecipients] = useState<ContactItem[]>([])
  const [peopleOpen, setPeopleOpen] = useState(false)
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)
  const [approving, setApproving] = useState(false)
  const goalRef = useRef<TextAreaRef>(null)

  async function refreshTodos() {
    const [todoRows, reminderRows, contactRows, automationRows, templateRows, memoryRows] = await Promise.all([
      api.todos(),
      api.reminders(),
      api.contacts(),
      api.automations(),
      api.templates(),
      api.memories(),
    ])
    setTodos(todoRows)
    setReminders(reminderRows)
    setContacts(contactRows)
    setAutomations(automationRows)
    setTemplates(templateRows)
    setMemories(memoryRows)
  }

  useEffect(() => { refreshTodos().catch((err) => setError(err.message)) }, [])

  useEffect(() => {
    const state = (location.state || null) as { documentId?: number; filename?: string } | null
    if (!state?.documentId) return
    navigate(location.pathname, { replace: true, state: null })
  }, [location.pathname, location.state, navigate])

  async function startRun(textOverride?: string, withDoc = true) {
    const text = (textOverride ?? goal).trim()
    if (!text || starting || approving) return
    const selected = withDoc ? docContext : null
    let finalGoal = selected
      ? `请处理文档《${selected.filename}》（document_id=${selected.id}）：${text}`
      : text
    if (recipients.length > 0) {
      finalGoal = `${finalGoal}\n（收件人：${recipients.map((item) => item.email).join('、')}，由用户在输入时从系统人员中选择）`
    }
    setStarting(true)
    setError('')
    try {
      const next = await api.startAgent(finalGoal, parentRun?.id)
      setRecipients([])
      setPeopleOpen(false)
      setParentRun(null)
      setReplayIndex(null)
      setRun(next)
      await refreshTodos()
    } catch (err) {
      setError(err instanceof Error ? err.message : '助手启动失败')
    } finally {
      setStarting(false)
    }
  }

  async function decide(approved: boolean, secondConfirm = '') {
    if (!run || approving) return
    setApproving(true)
    setError('')
    try {
      const next = await api.approve(run.id, approved, secondConfirm)
      setRun(next)
      await refreshTodos()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作确认失败')
    } finally {
      setApproving(false)
    }
  }

  async function saveCurrentTemplate() {
    const text = goal.trim()
    if (!text) {
      setError('先在输入框写好要保存的任务内容')
      return
    }
    try {
      await api.saveTemplate({ title: text.slice(0, 18), goal: text })
      await refreshTodos()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存模板失败')
    }
  }

  async function removeTemplate(id: number) {
    try {
      await api.deleteTemplate(id)
      await refreshTodos()
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除模板失败')
    }
  }

  async function addMemory() {
    const text = memoryInput.trim()
    if (!text) return
    try {
      await api.addMemory(text)
      setMemoryInput('')
      await refreshTodos()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存偏好失败')
    }
  }

  async function removeMemory(id: number) {
    try {
      await api.deleteMemory(id)
      await refreshTodos()
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除偏好失败')
    }
  }

  function followUp(target: AgentRun) {
    setParentRun(target)
    setGoal('')
    setReplayIndex(null)
    window.setTimeout(() => goalRef.current?.focus(), 30)
  }

  const steps = run ? [...run.steps].sort((a, b) => a.step_index - b.step_index || a.id - b.id) : []
  const replaying = replayIndex !== null && replayIndex >= 0
  const shownSteps = replaying ? steps.slice(0, Math.min(steps.length, replayIndex + 1)) : steps
  const latestApproval = [...steps].reverse().find((step) => step.kind === 'approval_required')
  const pendingApprovalId = !replaying && run?.status === 'awaiting_approval' ? latestApproval?.id : undefined
  const rejectedApprovalId = !replaying && run?.status === 'rejected' ? latestApproval?.id : undefined
  const approvalCallIds = new Set<string>()
  for (const step of steps) {
    if (step.kind !== 'approval_required') continue
    const calls = step.payload.calls
    if (!Array.isArray(calls)) continue
    for (const call of calls) {
      if (call && typeof call === 'object' && 'id' in call) {
        approvalCallIds.add(String((call as Record<string, unknown>).id || ''))
      }
    }
  }
  const assistantStep = [...steps].reverse().find((step) => step.kind === 'assistant')
  const statusMeta = run ? (AGENT_STATUS[run.status] || { label: run.status, tone: 'stopped' }) : null
  const openTodoCount = todos.filter((item) => item.status !== 'done').length
  const pendingReminders = reminders
    .filter((item) => item.status === 'pending')
    .sort((a, b) => new Date(a.remind_at).getTime() - new Date(b.remind_at).getTime())
  const activeAutomations = automations.filter((item) => item.enabled)
  const busy = starting || approving
  const hasCreatedDocument = steps.some(
    (step) => step.kind === 'tool_result' && String(step.payload.name || '') === 'create_document' && step.payload.ok !== false,
  )
  function toggleRecipient(item: ContactItem) {
    setRecipients((prev) => (prev.some((row) => row.id === item.id) ? prev.filter((row) => row.id !== item.id) : [...prev, item]))
  }

  return (
    <div className="page page-fill agent-page">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Assistant</p>
          <h1 className="page-title"><Bot size={22} />智能助手</h1>
          <p className="banner-desc">用一句话说出你的任务，助手会自动规划步骤、调用工具并处理完；涉及写入和删除时会先停下来等你确认。</p>
        </div>
      </header>
      {error && <p className="danger vision-error" role="alert">{error}</p>}
      <div className="agent-layout">
        <section className="panel agent-main">
          <div className="agent-section-head">
            <h2><Sparkles size={16} />告诉助手要做什么</h2>
            <span className="muted">支持多步执行 · 写入前人工确认</span>
          </div>
          <div className="agent-goal-box">
            {docContext && (
              <div className="agent-doc-chip">
                <FileText size={14} />
                <span>已选择文档《{docContext.filename}》</span>
                <button type="button" title="取消选择这份文档" disabled={busy} onClick={() => setDocContext(null)}>
                  <X size={13} />
                </button>
              </div>
            )}
            {parentRun && (
              <div className="agent-doc-chip follow-up">
                <GitBranch size={14} />
                <span>续问：{parentRun.goal.slice(0, 40)}{parentRun.goal.length > 40 ? '…' : ''}</span>
                <button type="button" title="取消续问，开始新任务" disabled={busy} onClick={() => setParentRun(null)}>
                  <X size={13} />
                </button>
              </div>
            )}
            <div className="agent-goal-people">
              {recipients.map((item) => (
                <div className="agent-doc-chip person" key={item.id}>
                  <Users size={14} />
                  <span>收件人：{item.email}</span>
                  <button type="button" title="移除收件人" disabled={busy} onClick={() => toggleRecipient(item)}>
                    <X size={13} />
                  </button>
                </div>
              ))}
              <div className="agent-people-wrap">
                <button
                  type="button"
                  className={`agent-people-btn ${peopleOpen ? 'open' : ''}`}
                  disabled={busy || contacts.length === 0}
                  title={contacts.length === 0 ? '暂无可用的人员' : '从系统人员中选择收件人'}
                  onClick={() => setPeopleOpen((value) => !value)}
                >
                  <UserPlus size={14} />选择收件人<ChevronDown size={13} />
                </button>
                {peopleOpen && (
                  <div className="agent-people-menu">
                    <span className="muted">系统人员（可多选）</span>
                    {contacts.map((item) => {
                      const active = recipients.some((row) => row.id === item.id)
                      return (
                        <button
                          type="button"
                          key={item.id}
                          className={active ? 'active' : ''}
                          onClick={() => toggleRecipient(item)}
                        >
                          <span>{item.email}</span>
                          {active && <Check size={13} />}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
            <Input.TextArea
              ref={goalRef}
              className="agent-goal-input"
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder={
                docContext
                  ? '告诉助手要对这份文档做什么，例如：把里面和张三有关的任务建成待办'
                  : '直接说出你的任务，例如：阅读我最近上传的文档，生成摘要并把行动项整理成待办'
              }
              rows={3}
              disabled={busy}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void startRun()
                }
              }} />
            {templates.length > 0 && (
              <div className="agent-examples agent-templates">
                <span className="muted"><Bookmark size={13} /> 我的模板：</span>
                {templates.map((item) => (
                  <span key={item.id} className="agent-template-chip">
                    <button type="button" disabled={busy} title={item.goal} onClick={() => { setGoal(item.goal) }}>{item.title}</button>
                    <button type="button" className="chip-x" title="删除模板" disabled={busy} onClick={() => void removeTemplate(item.id)}><X size={11} /></button>
                  </span>
                ))}
              </div>
            )}
            {docContext ? (
              <div className="agent-examples">
                <span className="muted">快捷任务：</span>
                {DOC_QUICK_TASKS.map((task) => (
                  <button
                    key={task.label}
                    type="button"
                    className="agent-example"
                    disabled={busy}
                    onClick={() => {
                      setGoal(task.prompt)
                      void startRun(task.prompt, true)
                    }}
                  >{task.label}</button>
                ))}
              </div>
            ) : (
              <div className="agent-examples">
                <span className="muted">试试：</span>
                {AGENT_EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    className="agent-example"
                    disabled={busy}
                    onClick={() => {
                      setGoal(example)
                      void startRun(example, false)
                    }}
                  >{example}</button>
                ))}
              </div>
            )}
            <div className="agent-goal-foot">
              <span className="muted">Enter 发送 · Shift + Enter 换行
                <button className="agent-save-template" type="button" disabled={busy || !goal.trim()} title="把输入框里的任务存为常用模板" onClick={() => void saveCurrentTemplate()}>
                  <Bookmark size={12} />存为模板
                </button>
              </span>
              <Button type="primary" className="agent-run-btn"   disabled={busy || !goal.trim()} onClick={() => void startRun()}>
                {starting ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
                {starting ? '执行中...' : '开始执行'}
              </Button>
            </div>
          </div>

          {run && (
            <div className="agent-run">
              <div className="agent-run-head">
                <div className="agent-run-goal">
                  <span className="muted">本次目标</span>
                  <strong>{run.goal}</strong>
                </div>
                {statusMeta && <span className={`agent-status ${statusMeta.tone}`}>{statusMeta.label}</span>}
                {run.parent_id && <span className="chip" title={`续问自任务 #${run.parent_id}`}><GitBranch size={12} /> 续问 #{run.parent_id}</span>}
                {steps.length > 0 && !starting && (
                  <span className="agent-run-tools">
                    <Button disabled={approving} title="基于这次任务的结果继续追问" onClick={() => followUp(run)}>
                      <GitBranch size={13} />继续追问
                    </Button>
                    <Button 
                      onClick={() => setReplayIndex(replaying ? null : -1)}>
                      <History size={13} />{replaying ? '退出回放' : '审计回放'}
                    </Button>
                  </span>
                )}
              </div>
              {replaying && (
                <div className="agent-replay-bar">
                  <span className="chip"><History size={12} />审计回放</span>
                  <span className="muted">第 {Math.min(steps.length, replayIndex + 1)} / {steps.length} 步 · 只读回看，不会触发任何操作</span>
                  <div className="row">
                    <Button disabled={replayIndex <= 0} onClick={() => setReplayIndex(Math.max(0, replayIndex - 1))}>上一步</Button>
                    <Button disabled={replayIndex >= steps.length - 1} onClick={() => setReplayIndex(Math.min(steps.length - 1, replayIndex + 1))}>下一步</Button>
                    <Button onClick={() => setReplayIndex(steps.length - 1)}>跳到最后</Button>
                  </div>
                </div>
              )}
              {steps.length > 0 && (
                <div className="agent-timeline">
                  {shownSteps.map((step) => {
                    if (step.kind === 'tool_call') {
                      if (approvalCallIds.has(String(step.payload.id || ''))) return null
                      return <AgentToolCallCard key={step.id} step={step} />
                    }
                    if (step.kind === 'tool_result') return <AgentToolResultCard key={step.id} step={step} />
                    if (step.kind === 'approval_required') {
                      return (
                        <AgentApprovalCard
                          key={step.id}
                          step={step}
                          state={
                            pendingApprovalId === step.id
                              ? 'active'
                              : rejectedApprovalId === step.id
                                ? 'rejected'
                                : 'confirmed'
                          }
                          busy={approving}
                          onDecide={(approved, confirmText) => void decide(approved, confirmText)}
                        />
                      )
                    }
                    if (step.kind === 'approval_result') return null
                    if (step.kind === 'assistant') return null
                    return (
                      <div key={step.id} className="agent-step">
                        <span className="agent-step-icon"><Wrench size={14} /></span>
                        <div className="agent-step-body"><p className="agent-step-text">{step.kind}</p></div>
                      </div>
                    )
                  })}
                </div>
              )}
              {starting && (
                <div className="agent-thinking"><LoaderCircle size={15} className="spin" />助手正在思考并处理...</div>
              )}
              {assistantStep && (!replaying || replayIndex >= steps.length - 1) && (
                <div className="agent-answer">
                  <div className="agent-answer-head"><Bot size={16} /><strong>执行结果</strong></div>
                  <div className="answer-text"><Markdown content={String(assistantStep.payload.content || '')} /></div>
                </div>
              )}
              {!assistantStep && run.result && run.status !== 'running' && (
                <div className={`agent-answer ${run.status === 'rejected' ? 'muted-answer' : ''}`}>
                  <div className="agent-answer-head"><Bot size={16} /><strong>{run.status === 'rejected' ? '已取消' : '执行结果'}</strong></div>
                  <div className="answer-text"><Markdown content={run.result} /></div>
                </div>
              )}
              {run.status === 'completed' && hasCreatedDocument && (
                <div className="agent-result-actions">
                  <Button onClick={() => navigate('/docs')}><FileText size={15} />去我的文档查看</Button>
                </div>
              )}
            </div>
          )}
          {!run && !starting && (
            <div className="agent-empty">
              <div className="agent-empty-icon"><Bot size={22} /></div>
              <strong>还没有执行记录</strong>
              <p>选一个示例或直接输入你的需求，助手会把每一步操作和结果展示在这里。</p>
            </div>
          )}
        </section>

        <aside className="panel agent-side">
          <div className="agent-section-head">
            <h2><ListTodo size={16} />我的待办</h2>
            <span className="agent-todo-count">{openTodoCount} 条待处理</span>
          </div>
          {todos.length === 0 ? (
            <p className="muted agent-side-empty">暂无待办，让助手帮你创建一条吧。</p>
          ) : (
            <div className="agent-todo-list">
              {todos.map((item) => (
                <div key={item.id} className={`agent-todo ${item.status === 'done' ? 'done' : ''}`}>
                  <span className="agent-todo-dot">{item.status === 'done' ? <Check size={12} /> : null}</span>
                  <strong>{item.title}</strong>
                  <span className="agent-todo-status">{item.status === 'done' ? '已完成' : '待处理'}</span>
                  {(item.assignee_email || item.due_at) && (
                    <span className="agent-todo-meta muted">
                      {item.assignee_email ? `负责人 ${item.assignee_email}` : ''}
                      {item.assignee_email && item.due_at ? ' · ' : ''}
                      {item.due_at ? `截止 ${new Date(item.due_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="agent-section-head agent-reminder-head">
            <h2><Clock3 size={16} />待发送的邮件提醒</h2>
            <span className="agent-todo-count">{pendingReminders.length} 条</span>
          </div>
          {pendingReminders.length === 0 ? (
            <p className="muted agent-side-empty">暂无定时提醒，可以说「明早 9 点发邮件提醒我…」。</p>
          ) : (
            <div className="agent-reminder-list">
              {pendingReminders.slice(0, 6).map((item) => (
                <div key={item.id} className="agent-reminder">
                  <strong>{item.title}</strong>
                  <span className="muted">{new Date(item.remind_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })} · {item.channel === 'webhook' ? '群机器人' : item.to_email || '群机器人'}</span>
                </div>
              ))}
            </div>
          )}
          <div className="agent-section-head agent-reminder-head">
            <h2><RotateCcw size={16} />周期任务</h2>
            <span className="agent-todo-count">{activeAutomations.length} 条启用</span>
          </div>
          {activeAutomations.length === 0 ? (
            <p className="muted agent-side-empty">暂无周期任务，可以说「每周一早上 9 点把文档汇总发到我邮箱」。</p>
          ) : (
            <div className="agent-reminder-list">
              {activeAutomations.slice(0, 5).map((item) => (
                <div key={item.id} className="agent-reminder">
                  <strong>{item.title}</strong>
                  <span className="muted">{describeAutomation(item)} · {item.next_run_at ? `下次 ${new Date(item.next_run_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}` : '待执行'} · {item.recipients}</span>
                  {item.last_result && <span className="muted">上次：{item.last_result}</span>}
                </div>
              ))}
            </div>
          )}
          <div className="agent-section-head agent-reminder-head">
            <h2><Sparkles size={16} />长期偏好记忆</h2>
            <span className="agent-todo-count">{memories.length} 条</span>
          </div>
          <div className="agent-memory-add">
            <Input
              value={memoryInput}
              onChange={(event) => setMemoryInput(event.target.value)}
              placeholder="例如：写邮件统一简洁口吻"
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void addMemory() } }} />
            <Button disabled={!memoryInput.trim()} onClick={() => void addMemory()}>添加</Button>
          </div>
          {memories.length === 0 ? (
            <p className="muted agent-side-empty">暂无长期偏好。也可以直接对助手说「记住：以后写邮件都用简洁口吻」。</p>
          ) : (
            <div className="agent-memory-list">
              {memories.map((item) => (
                <span key={item.id} className="agent-memory-chip">
                  {item.content}
                  <button type="button" title="删除这条偏好" onClick={() => void removeMemory(item.id)}><X size={11} /></button>
                </span>
              ))}
            </div>
          )}
          <div className="agent-safe-note">
            <Shield size={15} />
            <p>助手只会执行预设好的操作，数据按你的账号隔离；写入、删除及发送邮件都必须经你确认后才会生效；对外发送邮件与删除类操作还需输入「确认执行」二次确认。周期任务会按你确认过的设置自动执行并把结果发到指定邮箱。</p>
          </div>
        </aside>
      </div>
    </div>
  )
}

function EvalPage() {
  const [usage, setUsage] = useState<UsageSummary | null>(null)
  const [evalRun, setEvalRun] = useState<EvalRun | null>(null)
  const [cases, setCases] = useState<EvalCaseItem[]>([])
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  const passRate = useMemo(() => evalRun ? `${Math.round(evalRun.score * 100)}%` : '-', [evalRun])

  useEffect(() => {
    api.usage().then(setUsage).catch((err) => setError(err.message))
    api.latestEval().then(setEvalRun).catch(() => undefined)
    api.evalCases().then(setCases).catch(() => undefined)
  }, [])

  async function generateCases() {
    if (generating) return
    setGenerating(true)
    setError('')
    try {
      const created = await api.generateEvalCases()
      setCases(await api.evalCases())
      setUsage(await api.usage())
      if (created.length === 0) setError('没有生成新用例，请先在前台问答里标记更多坏例或点踩')
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成评测用例失败')
    } finally {
      setGenerating(false)
    }
  }

  return (
    <div className="page page-scroll">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Eval</p>
          <h1 className="page-title"><Gauge size={22} />评测与费用</h1>
        </div>
        <div className="row">
          <Button disabled={generating} onClick={() => void generateCases()}>
            {generating ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
            {generating ? '生成中...' : '用坏例生成评测用例'}
          </Button>
          <Button type="primary" disabled={running} onClick={async () => {
            try {
              setRunning(true)
              const result = await api.runEvals()
              setEvalRun(result)
              setUsage(await api.usage())
            } catch (err) {
              setError(err instanceof Error ? err.message : '评测失败')
            } finally {
              setRunning(false)
            }
          }}>{running ? '评测中...' : `运行评测（内置 24 + 自动生成 ${cases.length}）`}</Button>
        </div>
      </header>
      {error && <p className="danger">{error}</p>}
      <div className="kpi">
        <div className="kpi-card"><div className="muted">请求数</div><strong>{usage?.requests ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">Prompt tokens</div><strong>{usage?.prompt_tokens ?? 0}</strong></div>
        <div className="kpi-card" title="按每次调用的 token 用量 × 后台配置的单价估算，最终以云厂商账单为准"><div className="muted">费用（估算）</div><strong>{usage ? usage.cost.toFixed(6) : 0}</strong></div>
        <div className="kpi-card"><div className="muted">最近得分</div><strong>{passRate}</strong></div>
      </div>
      <div className="panel stack">
        <div className="panel-head"><h2>坏例自动生成的评测用例</h2><span className="muted">{cases.length} 条 · 会与内置 24 条一起执行</span></div>
        {cases.length === 0 ? (
          <p className="muted">还没有自动生成的用例。先在前台「知识问答」里把答得不好的问题记为坏例或点踩，再点右上角「用坏例生成评测用例」。</p>
        ) : (
          <div className="modal-list">
            {cases.map((item) => (
              <div key={item.id} className="list-row">
                <div>
                  <span className="chip">{item.type}</span> <strong>{item.question}</strong>
                  <div className="muted">{item.expect_any.length ? `期望命中：${item.expect_any.join('、')}` : '期望拒答'} · {item.source}</div>
                </div>
                <button className="icon-btn danger-btn" type="button" title="删除这条用例" onClick={async () => {
                  try {
                    await api.deleteEvalCase(item.id)
                    setCases(await api.evalCases())
                  } catch (err) {
                    setError(err instanceof Error ? err.message : '删除失败')
                  }
                }}><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
      {evalRun && (
        <div className="panel stack">
          <div className="panel-head"><h2>用例结果</h2><span className="muted">通过 {evalRun.passed} / {evalRun.total}</span></div>
          <div className="eval-grid">
            {evalRun.details.cases.map((item) => (
              <div key={item.id} className={`eval-item ${item.passed ? 'pass' : 'fail'}`}>
                <strong>{item.id}</strong>
                <span>{item.type}</span>
                <span>{item.passed ? '通过' : '未通过'}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function Private({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const [user, setUser] = useState<UserInfo | null>(null)
  useEffect(() => {
    api.me().then(setUser).catch(() => {
      clearToken()
      navigate('/login')
    })
  }, [navigate])
  if (!getToken()) return <Navigate to="/login" replace />
  return <Shell user={user}>{children}</Shell>
}

function AdminPrivate() {
  const navigate = useNavigate()
  const [user, setUser] = useState<UserInfo | null>(null)
  useEffect(() => {
    api.me().then((info) => {
      if (!canAdmin(info)) navigate('/home')
      else setUser(info)
    }).catch(() => {
      clearToken()
      navigate('/login')
    })
  }, [navigate])
  if (!getToken()) return <Navigate to="/login" replace />
  if (!user) return (
    <div className="auth-wrap">
      <div className="panel boot-card">
        <LoaderCircle size={20} className="spin" />
        <span>正在进入管理控制台...</span>
      </div>
    </div>
  )
  return <AdminApp user={user} />
}

export default function App() {
  const navigate = useNavigate()
  useEffect(() => {
    const onUnauthorized = () => {
      clearToken()
      navigate('/login', { replace: true })
    }
    window.addEventListener('doccite:unauthorized', onUnauthorized)
    return () => window.removeEventListener('doccite:unauthorized', onUnauthorized)
  }, [navigate])
  return (
    <Routes>
      <Route path="/login" element={<AuthPage />} />
      <Route path="/home" element={<Private><HomePage /></Private>} />
      <Route path="/chat" element={<Private><ChatPage /></Private>} />
      <Route path="/vision" element={<Private><VisionPage /></Private>} />
      <Route path="/vision/history" element={<Private><VisionHistoryPage /></Private>} />
      <Route path="/knowledge" element={<Private><KnowledgePage /></Private>} />
      <Route path="/docs" element={<Private><DocsPage /></Private>} />
      <Route path="/agent" element={<Private><AgentPage /></Private>} />
      <Route path="/evals" element={<Private><EvalPage /></Private>} />
      <Route path="/admin/*" element={<AdminPrivate />} />
      <Route path="*" element={<Navigate to={getToken() ? '/home' : '/login'} replace />} />
    </Routes>
  )
}
