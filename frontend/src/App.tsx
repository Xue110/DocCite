import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import {
  Bot,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  FileText,
  Gauge,
  GitBranch,
  Home,
  ImagePlus,
  Layers,
  Library,
  LoaderCircle,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  Quote,
  RotateCcw,
  Search,
  Send,
  Shield,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react'
import { AdminApp } from './admin'
import VisionPage from './Vision'
import VisionHistoryPage from './VisionHistory'
import { Markdown } from './Markdown'
import { References } from './References'
import {
  api,
  can,
  canAdmin,
  clearToken,
  getToken,
  setToken,
  streamChat,
  type AgentRun,
  type Announcement,
  type BadCase,
  type ChunkItem,
  type Conversation,
  type DocumentItem,
  type EvalRun,
  type ExtractResult,
  type Message,
  type RagAnswer,
  type StreamEvent,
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

function AuthPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('demo@example.com')
  const [password, setPassword] = useState('demo1234')
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [portal, setPortal] = useState<'user' | 'admin'>('user')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      const result = mode === 'register' ? await api.register(email, password) : await api.login(email, password)
      setToken(result.access_token)
      const me = await api.me()
      if (portal === 'admin' && !canAdmin(me)) {
        clearToken()
        throw new Error('这个账号没有后台权限')
      }
      navigate(canAdmin(me) && portal === 'admin' ? '/admin' : '/home')
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-layout">
        <section className="auth-showcase">
          <div className="brand">
            <span className="brand-mark"><Sparkles size={21} /></span>
            <div>DocCite<span>Enterprise Knowledge Platform</span></div>
          </div>
          <div>
            <span className="auth-showcase-kicker"><Sparkles size={13} /> 企业文档问答平台</span>
            <h2>让每一份知识<br />都能被准确回答</h2>
            <p className="auth-showcase-lead">
              统一检索共享与个人文档，回答可溯源到原文段落；模型、权限与调用审计集中在后台治理。
            </p>
            <div className="auth-feature-list">
              <div className="auth-feature"><Check size={15} /> 引用可回原文，回答有据可查</div>
              <div className="auth-feature"><Shield size={15} /> 个人文档隔离，后台按权限码控制</div>
              <div className="auth-feature"><Bot size={15} /> 受控 Agent，写入动作先确认</div>
            </div>
          </div>
          <div className="auth-showcase-foot">DocCite · 员工工作台 &amp; 管理控制台</div>
        </section>
        <section className="auth-form-side">
          <form className="panel auth-card stack" onSubmit={onSubmit}>
            <div>
              <p className="eyebrow">Welcome back</p>
              <h1 className="auth-heading">{portal === 'admin' ? '管理控制台登录' : '登录工作台'}</h1>
              <p className="auth-sub">使用企业账号继续，或切换下方入口。</p>
            </div>
            <div className="auth-portal-tabs">
              <button className={portal === 'user' ? 'active' : ''} type="button" onClick={() => { setPortal('user'); setEmail('demo@example.com'); setPassword('demo1234'); setMode('login') }}><Home size={15} />前台登录</button>
              <button className={portal === 'admin' ? 'active' : ''} type="button" onClick={() => { setPortal('admin'); setEmail('admin@example.com'); setPassword('admin1234'); setMode('login') }}><Shield size={15} />后台登录</button>
            </div>
            <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="邮箱" />
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="密码，至少 6 位" />
            {error && <div className="auth-error">{error}</div>}
            <button className="btn auth-primary" disabled={loading}><Sparkles size={16} />{loading ? '处理中...' : mode === 'register' ? '注册并进入' : '登录'}</button>
            {portal === 'user' && (
              <button className="btn secondary" type="button" onClick={() => setMode(mode === 'register' ? 'login' : 'register')}>
                {mode === 'register' ? '已有账号，去登录' : '没有账号，去注册'}
              </button>
            )}
            <div className="auth-demo">
              <span className="auth-demo-label">演示账号 · 点击填入</span>
              <div className="auth-demo-accounts">
                <button type="button" onClick={() => { setPortal('user'); setEmail('demo@example.com'); setPassword('demo1234'); setMode('login') }}>demo 员工</button>
                <button type="button" onClick={() => { setPortal('user'); setEmail('editor@example.com'); setPassword('editor1234'); setMode('login') }}>editor 编辑</button>
                <button type="button" onClick={() => { setPortal('admin'); setEmail('admin@example.com'); setPassword('admin1234'); setMode('login') }}>admin 管理员</button>
              </div>
            </div>
          </form>
        </section>
      </div>
    </div>
  )
}

function Shell({ children, user }: { children: ReactNode; user: UserInfo | null }) {
  const navigate = useNavigate()
  const [mock, setMock] = useState(false)
  const [model, setModel] = useState('')

  useEffect(() => {
    api.meta().then((meta) => {
      setMock(meta.mock_llm)
      setModel(meta.model)
    }).catch(() => undefined)
  }, [])

  return (
    <div className="app-shell user-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Sparkles size={20} /></span>
          <div>
            DocCite
            <span>{user?.email || '加载中...'}</span>
          </div>
        </div>
        <nav className="nav">
          <div className="nav-label">工作空间</div>
          {can(user, 'portal.home') && <NavLink to="/home"><Home size={16} />首页</NavLink>}
          {can(user, 'chat.use') && <NavLink to="/chat"><MessageSquare size={16} />智能问答</NavLink>}
          {can(user, 'vision.use') && <NavLink to="/vision"><Camera size={16} />视觉助手</NavLink>}
          {can(user, 'knowledge.ask') && <NavLink to="/knowledge"><Library size={16} />知识问答</NavLink>}
          {can(user, 'docs.manage') && <NavLink to="/docs"><FileText size={16} />我的文档</NavLink>}
          {can(user, 'agent.use') && <NavLink to="/agent"><Bot size={16} />受控 Agent</NavLink>}
          {can(user, 'evals.view') && <NavLink to="/evals"><Gauge size={16} />评测与费用</NavLink>}
          {canAdmin(user) && <><div className="nav-label">系统管理</div><NavLink to="/admin"><Shield size={16} />管理后台</NavLink></>}
        </nav>
        <div className="sidebar-foot">
          <span className="model-chip">{mock ? '演示模型' : model || '真实模型'}</span>
          <button className="btn secondary" onClick={() => { clearToken(); navigate('/login') }}><LogOut size={16} />退出</button>
        </div>
      </aside>
      <main className="main user-main">{children}</main>
    </div>
  )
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
        <Link className="shortcut" to="/agent"><span className="shortcut-icon"><Bot size={18} /></span><strong>受控 Agent</strong><span className="muted">写入前需确认</span></Link>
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
  const abortRef = useRef<AbortController | null>(null)
  const logRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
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
          <div className="seg">
            <button type="button" className={mode === 'general' ? 'active' : ''} onClick={() => setMode('general')}>通用对话</button>
            <button type="button" className={mode === 'knowledge' ? 'active' : ''} onClick={() => setMode('knowledge')}>基于知识库</button>
          </div>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {(models.length ? models : [model]).filter(Boolean).map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </div>
      </header>
      <div className="chat-workspace">
        <aside className="panel conv-rail">
          <button className="btn new-chat" onClick={startNew}><Plus size={16} />新对话</button>
          <label className="search-box">
            <Search size={15} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索会话" />
          </label>
          <div className="conv-list">
            {visibleConversations.length === 0 && <p className="muted empty-rail">{conversations.length === 0 ? '还没有会话' : '没有匹配的会话'}</p>}
            {visibleConversations.map((item) => (
              <div key={item.id} className={`conv-item ${activeId === item.id ? 'active' : ''}`}>
                {editingId === item.id ? (
                  <input
                    autoFocus
                    value={editingTitle}
                    onChange={(e) => setEditingTitle(e.target.value)}
                    onBlur={() => saveTitle(item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveTitle(item.id)
                      if (e.key === 'Escape') setEditingId(null)
                    }}
                  />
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
                        {meta?.prompt_tokens ? (
                          <span className="bubble-metric">{(meta.prompt_tokens || 0) + (meta.completion_tokens || 0)} tokens</span>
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
                  <button
                    className="btn secondary"
                    type="button"
                    disabled={!imageUrl || detecting || visionConfig?.active_engine === 'unconfigured'}
                    onClick={() => void runDetect()}
                  ><Zap size={14} />{detecting ? '识别中...' : '识别图片'}</button>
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
            <textarea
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
              }}
            />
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
                <button className="btn secondary" type="button" onClick={() => abortRef.current?.abort()}><Square size={14} />停止</button>
              ) : (
                <button className="btn send-btn" type="button" disabled={!input.trim()} onClick={() => send(false)}><Send size={16} />发送</button>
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
      setAnswer(await api.ask(question, selectedDoc, model))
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
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {(models.length ? models : [model]).filter(Boolean).map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <button className="btn secondary" type="button" onClick={() => setBadOpen(true)}>坏例记录</button>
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
            <textarea value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="输入要检索的问题" disabled={asking} />
            <button className="btn" disabled={asking} onClick={ask}>{asking ? <><LoaderCircle size={16} className="spin" />检索中</> : '提问'}</button>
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
                <button className="btn secondary" onClick={() => api.feedback({ question, answer: answer.answer, rating: 'up' })}>有帮助</button>
                <button className="btn secondary" onClick={() => api.feedback({ question, answer: answer.answer, rating: 'down', note: '回答不够准确' })}>没帮助</button>
              </div>
            </div>
          )}
        </section>
      </div>
      {badOpen && (
        <div className="modal-mask" onClick={() => setBadOpen(false)}>
          <div className="modal panel stack" onClick={(event) => event.stopPropagation()}>
            <div className="panel-head">
              <h2>坏例记录</h2>
              <button className="icon-btn" type="button" onClick={() => setBadOpen(false)}><X size={16} /></button>
            </div>
            <div className="badcase-bar">
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="chunk">切分问题</option>
                <option value="retrieve">召回问题</option>
                <option value="generate">生成问题</option>
              </select>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="说明这次为什么不好" />
              <button className="btn secondary" onClick={async () => {
                await api.addBadCase({ kind, question, note })
                setNote('')
                await refresh()
              }}>记下坏例</button>
            </div>
            <div className="modal-list">
              {badCases.length === 0 && <p className="muted">还没有坏例。</p>}
              {badCases.map((item) => <div key={item.id} className="list-row"><span>{item.question}</span><span className="muted">{item.kind} · {item.note}</span></div>)}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function DocsPage() {
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [chunksByDoc, setChunksByDoc] = useState<Record<number, ChunkItem[]>>({})
  const [expandedId, setExpandedId] = useState<number | undefined>()
  const [category, setCategory] = useState('个人资料')
  const [keyword, setKeyword] = useState('')
  const [scope, setScope] = useState<'all' | 'shared' | 'personal'>('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  async function refresh() { setDocs(await api.documents()) }
  useEffect(() => { refresh().catch((err) => setError(err.message)) }, [])

  async function uploadFile(file?: File) {
    if (!file || uploading) return
    setUploading(true)
    setError('')
    try {
      const created = await api.upload(file, category)
      await refresh()
      setExpandedId(created.id)
      setChunksByDoc((prev) => ({ ...prev, [created.id]: [] }))
      const rows = await api.chunks(created.id)
      setChunksByDoc((prev) => ({ ...prev, [created.id]: rows }))
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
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
          <button className="btn" type="button" disabled={uploading} onClick={() => fileRef.current?.click()}>
            <Upload size={16} />{uploading ? '上传中...' : '上传文档'}
          </button>
          <input ref={fileRef} hidden type="file" accept=".md,.txt,.pdf,.markdown" onChange={(e) => {
            uploadFile(e.target.files?.[0])
            e.target.value = ''
          }} />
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
          uploadFile(e.dataTransfer.files?.[0])
        }}
      >
        <label className="search-box">
          <Search size={15} />
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索文件名或分类" />
        </label>
        <select value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'shared' | 'personal')}>
          <option value="all">全部范围</option>
          <option value="shared">共享</option>
          <option value="personal">个人</option>
        </select>
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          <option value="all">全部分类</option>
          {categories.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="上传分类" />
      </div>
      <div className="panel doc-table docs-board">
        <div className="doc-table-head">
          <span>文件</span><span>范围</span><span>分类</span><span>字数</span><span></span>
        </div>
        <div className="doc-table-body">
          {visible.length === 0 && <p className="muted empty-rail">{docs.length === 0 ? '还没有文档，先上传一份。' : '没有符合筛选的文档。'}</p>}
          {visible.map((doc) => (
            <div key={doc.id} className={`doc-fold ${expandedId === doc.id ? 'active' : ''}`}>
              <button type="button" className={`doc-table-row ${expandedId === doc.id ? 'active' : ''}`} onClick={() => toggleDoc(doc.id)}>
                <strong className="doc-pick-name">
                  {expandedId === doc.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {doc.filename}
                </strong>
                <span className="chip">{doc.scope === 'shared' ? '共享' : '个人'}</span>
                <span className="muted">{doc.category}</span>
                <span className="muted">{doc.char_count} 字</span>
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
                ) : <span />}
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
    </div>
  )
}

function AgentPage() {
  const [goal, setGoal] = useState('帮我创建一个待办：整理评测坏例')
  const [run, setRun] = useState<AgentRun | null>(null)
  const [todos, setTodos] = useState<TodoItem[]>([])
  const [error, setError] = useState('')

  async function refreshTodos() {
    setTodos(await api.todos())
  }

  useEffect(() => { refreshTodos().catch((err) => setError(err.message)) }, [])

  return (
    <div className="page page-fill">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Agent</p>
          <h1 className="page-title"><Bot size={22} />受控 Agent</h1>
        </div>
      </header>
      {error && <p className="danger">{error}</p>}
      <div className="agent-layout">
        <section className="panel stack">
          <textarea value={goal} onChange={(e) => setGoal(e.target.value)} />
          <button className="btn" onClick={async () => {
            try {
              setRun(await api.startAgent(goal))
              await refreshTodos()
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Agent 启动失败')
            }
          }}>开始执行</button>
          {run && (
            <div className="stack">
              <span className="chip">{run.status}</span>
              {run.result && <div className="answer-text"><Markdown content={run.result} /></div>}
              {run.status === 'awaiting_approval' && (
                <div className="row">
                  <button className="btn" onClick={async () => { setRun(await api.approve(run.id, true)); await refreshTodos() }}>确认执行</button>
                  <button className="btn secondary" onClick={async () => setRun(await api.approve(run.id, false))}>拒绝</button>
                </div>
              )}
              {run.steps.map((step) => (
                <pre key={step.id} className="step-card">{step.step_index + 1}. {step.kind} {JSON.stringify(step.payload, null, 2)}</pre>
              ))}
            </div>
          )}
        </section>
        <aside className="panel stack">
          <h2>待办</h2>
          {todos.length === 0 && <p className="muted">暂无待办</p>}
          {todos.map((item) => (
            <div key={item.id} className="todo-item">
              <strong>{item.title}</strong>
              <span className="muted">{item.status}</span>
            </div>
          ))}
        </aside>
      </div>
    </div>
  )
}

function EvalPage() {
  const [usage, setUsage] = useState<UsageSummary | null>(null)
  const [evalRun, setEvalRun] = useState<EvalRun | null>(null)
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  const passRate = useMemo(() => evalRun ? `${Math.round(evalRun.score * 100)}%` : '-', [evalRun])

  useEffect(() => {
    api.usage().then(setUsage).catch((err) => setError(err.message))
    api.latestEval().then(setEvalRun).catch(() => undefined)
  }, [])

  return (
    <div className="page page-scroll">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Eval</p>
          <h1 className="page-title"><Gauge size={22} />评测与费用</h1>
        </div>
        <button className="btn" disabled={running} onClick={async () => {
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
        }}>{running ? '评测中...' : '运行 24 条评测'}</button>
      </header>
      {error && <p className="danger">{error}</p>}
      <div className="kpi">
        <div className="kpi-card"><div className="muted">请求数</div><strong>{usage?.requests ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">Prompt tokens</div><strong>{usage?.prompt_tokens ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">费用</div><strong>{usage ? usage.cost.toFixed(6) : 0}</strong></div>
        <div className="kpi-card"><div className="muted">最近得分</div><strong>{passRate}</strong></div>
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
