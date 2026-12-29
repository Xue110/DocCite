import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import {
  Bot,
  ChevronDown,
  ChevronRight,
  FileText,
  Gauge,
  Home,
  Library,
  LoaderCircle,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Shield,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { AdminApp } from './admin'
import { Markdown } from './Markdown'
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
  type TodoItem,
  type UsageSummary,
  type UserInfo,
} from './api'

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
      <form className="panel auth-card stack" onSubmit={onSubmit}>
        <div className="brand"><span className="brand-mark"><Sparkles size={20} /></span>DocCite</div>
        <div className="row">
          <button className={`btn ${portal === 'user' ? '' : 'secondary'}`} type="button" onClick={() => { setPortal('user'); setEmail('demo@example.com'); setPassword('demo1234'); setMode('login') }}><Home size={16} />前台登录</button>
          <button className={`btn ${portal === 'admin' ? '' : 'secondary'}`} type="button" onClick={() => { setPortal('admin'); setEmail('admin@example.com'); setPassword('admin1234'); setMode('login') }}><Shield size={16} />后台登录</button>
        </div>
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="邮箱" />
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="密码，至少 6 位" />
        {error && <div className="danger">{error}</div>}
        <button className="btn" disabled={loading}><Sparkles size={16} />{loading ? '处理中...' : mode === 'register' ? '注册并进入' : '登录'}</button>
        {portal === 'user' && (
          <button className="btn secondary" type="button" onClick={() => setMode(mode === 'register' ? 'login' : 'register')}>
            {mode === 'register' ? '已有账号，去登录' : '没有账号，去注册'}
          </button>
        )}
        <p className="muted">demo / editor / admin @example.com</p>
      </form>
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
          {can(user, 'portal.home') && <NavLink to="/home"><Home size={16} />首页</NavLink>}
          {can(user, 'chat.use') && <NavLink to="/chat"><MessageSquare size={16} />智能问答</NavLink>}
          {can(user, 'knowledge.ask') && <NavLink to="/knowledge"><Library size={16} />知识问答</NavLink>}
          {can(user, 'docs.manage') && <NavLink to="/docs"><FileText size={16} />我的文档</NavLink>}
          {can(user, 'agent.use') && <NavLink to="/agent"><Bot size={16} />受控 Agent</NavLink>}
          {can(user, 'evals.view') && <NavLink to="/evals"><Gauge size={16} />评测与费用</NavLink>}
          {canAdmin(user) && <NavLink to="/admin"><Shield size={16} />管理后台</NavLink>}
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
          <p className="eyebrow">DocCite</p>
          <h1 className="page-title"><Home size={22} />工作台</h1>
        </div>
      </header>
      <div className="kpi">
        <div className="kpi-card"><div className="muted">可见文档</div><strong>{docs.length}</strong></div>
        <div className="kpi-card"><div className="muted">共享文档</div><strong>{shared}</strong></div>
        <div className="kpi-card"><div className="muted">个人文档</div><strong>{docs.length - shared}</strong></div>
        <div className="kpi-card"><div className="muted">公告</div><strong>{announcements.length}</strong></div>
      </div>
      <div className="shortcut-grid">
        <Link className="shortcut" to="/chat"><span className="shortcut-icon"><MessageSquare size={18} /></span><strong>智能问答</strong><span className="muted">通用对话或知识库</span></Link>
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
  const [input, setInput] = useState('')
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'streaming' | 'error'>('idle')
  const [error, setError] = useState('')
  const [usage, setUsage] = useState('')
  const [extract, setExtract] = useState<ExtractResult | null>(null)
  const [query, setQuery] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [mode, setMode] = useState<'general' | 'knowledge'>('general')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [citations, setCitations] = useState<RagAnswer['citations']>([])
  const abortRef = useRef<AbortController | null>(null)
  const logRef = useRef<HTMLDivElement | null>(null)
  const busy = status === 'loading' || status === 'streaming'
  const visibleConversations = conversations.filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase()))

  async function refreshList() {
    setConversations(await api.conversations())
  }

  useEffect(() => { refreshList().catch((err) => setError(err.message)) }, [])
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
    setError('')
    setMessages(await api.messages(id))
  }

  function startNew() {
    abortRef.current?.abort()
    setActiveId(undefined)
    setMessages([])
    setDraft('')
    setUsage('')
    setExtract(null)
    setCitations([])
    setError('')
    setStatus('idle')
  }

  async function send(retry = false, preset?: string) {
    const content = (preset ?? (retry ? (messages.filter((item) => item.role === 'user').at(-1)?.content || input) : input)).trim()
    if (!content || busy) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setStatus('loading')
    setError('')
    setDraft('')
    if (!retry) {
      setMessages((prev) => [...prev, { id: Date.now(), role: 'user', content, prompt_tokens: 0, completion_tokens: 0, cost: 0 }])
      setInput('')
    }
    try {
      await streamChat({ conversation_id: activeId, content, retry, mode, model }, (event) => {
        if (event.type === 'token') {
          setStatus('streaming')
          setDraft((prev) => prev + event.content)
        }
        if (event.type === 'error') {
          setStatus('error')
          setError(event.message)
        }
        if (event.type === 'done') {
          setActiveId(event.conversation_id)
          setCitations(event.citations || [])
          setUsage(`${event.model} · ${event.prompt_tokens}+${event.completion_tokens} tokens · ${event.latency_ms}ms`)
        }
      }, controller.signal)
      const list = await api.conversations()
      setConversations(list)
      const current = activeId || list[0]?.id
      if (current) {
        setActiveId(current)
        setMessages(await api.messages(current))
      }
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
                  <button className="conv-open" onClick={() => openConversation(item.id)}>{item.title}</button>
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
          <div className="chat-log" ref={logRef}>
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
              </div>
            )}
            {messages.map((item) => (
              <div key={item.id} className={`bubble ${item.role}`}>
                <span className="bubble-role">{item.role === 'user' ? '我' : '助手'}</span>
                {item.role === 'assistant' ? <Markdown content={item.content} /> : item.content}
              </div>
            ))}
            {draft && (
              <div className="bubble assistant streaming">
                <span className="bubble-role">助手</span>
                <Markdown content={draft} />
              </div>
            )}
            {citations.length > 0 && (
              <div className="cite-list">
                {citations.map((item) => (
                  <div key={item.chunk_id} className="citation">
                    <span>{item.filename} · 段落 {item.chunk_index + 1}</span>
                    <span className="muted">{item.score}</span>
                    <div className="muted">{item.quote}</div>
                  </div>
                ))}
              </div>
            )}
            {status === 'loading' && <p className="muted typing"><LoaderCircle size={14} className="spin" /> {mode === 'knowledge' ? '正在检索知识库...' : '正在连接模型...'}</p>}
          </div>
          {error && <p className="danger">{error}</p>}
          {usage && <p className="muted usage-line">{usage}</p>}
          {extract && (
            <div className="extract-card">
              <strong>{extract.title}</strong>
              <p>{extract.summary}</p>
              <p className="muted">标签：{extract.tags.join('、')}</p>
              <p>待办：{extract.action_items.join('；')}</p>
            </div>
          )}
          <div className="composer">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="输入问题，按 Enter 发送"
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
              <div className="answer-text"><Markdown content={answer.answer} /></div>
              {answer.refused && <p className="muted">已拒答</p>}
              <div className="row">
                <button className="btn secondary" onClick={() => api.feedback({ question, answer: answer.answer, rating: 'up' })}>有帮助</button>
                <button className="btn secondary" onClick={() => api.feedback({ question, answer: answer.answer, rating: 'down', note: '回答不够准确' })}>没帮助</button>
              </div>
              {answer.citations.length > 0 && (
                <div className="cite-list">
                  {answer.citations.map((item) => (
                    <button key={item.chunk_id} className="citation" onClick={async () => {
                      setSelectedDoc(item.document_id)
                      setExpanded((prev) => ({ ...prev, [item.document_id]: true }))
                      if (!chunksByDoc[item.document_id]) {
                        const rows = await api.chunks(item.document_id)
                        setChunksByDoc((prev) => ({ ...prev, [item.document_id]: rows }))
                      }
                      setActiveChunk(item.chunk_id)
                    }}>
                      <span>{item.filename} · 段落 {item.chunk_index + 1}</span>
                      <span className="muted">{item.score}</span>
                      <div className="muted">{item.quote}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {selectedDoc && expanded[selectedDoc] && (chunksByDoc[selectedDoc] || []).length > 0 && (
            <div className="chunk-list">
              {(chunksByDoc[selectedDoc] || []).map((chunk) => (
                <article key={chunk.id} className={`chunk-card ${activeChunk === chunk.id ? 'active' : ''}`}>
                  <header>段落 {chunk.chunk_index + 1}</header>
                  <Markdown content={chunk.content} />
                </article>
              ))}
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
  if (!user) return <p className="muted" style={{ padding: 28 }}>正在进入后台...</p>
  return <AdminApp user={user} />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<AuthPage />} />
      <Route path="/home" element={<Private><HomePage /></Private>} />
      <Route path="/chat" element={<Private><ChatPage /></Private>} />
      <Route path="/knowledge" element={<Private><KnowledgePage /></Private>} />
      <Route path="/docs" element={<Private><DocsPage /></Private>} />
      <Route path="/agent" element={<Private><AgentPage /></Private>} />
      <Route path="/evals" element={<Private><EvalPage /></Private>} />
      <Route path="/admin/*" element={<AdminPrivate />} />
      <Route path="*" element={<Navigate to={getToken() ? '/home' : '/login'} replace />} />
    </Routes>
  )
}
