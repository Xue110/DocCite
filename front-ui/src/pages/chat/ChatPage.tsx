import { useEffect, useRef, useState } from 'react'
import { Check, Clock3, Copy, GitBranch, ImagePlus, Layers, LoaderCircle, MessageSquare, Pencil, Plus, Quote, RotateCcw, Search, Send, Square, Trash2, UploadCloud, X, Zap } from 'lucide-react'
import { Button, Input, Segmented } from 'antd'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import { SearchSelect } from '@shared/components/SearchSelect'
import { Markdown } from '@/components/Markdown'
import { References } from '@/components/References'
import { EmptyState } from '@/components/States'
import { useAbortController } from '@/hooks'
import { api, can, streamChat, type Conversation, type ExtractResult, type Message, type RagAnswer, type StreamEvent, type VisionConfig, type VisionRecordItem, type VisionResult } from '@shared/api'
import { formatAnswerTime, formatSeconds } from '@/utils/format'

export const META_STORAGE_KEY = 'doccite_chat_message_meta'

export type MessageMeta = {
  latency_ms?: number
  prompt_tokens?: number
  completion_tokens?: number
  cost?: number
  citations?: RagAnswer['citations']
}

export type QuoteRef = { id: number; source: string; text: string }

export function loadMessageMeta(): Record<number, MessageMeta> {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function ChatPage() {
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
  const [canVision, setCanVision] = useState(false)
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
    // 没有 vision.use 权限的账号不请求视觉接口，也不显示图片/识别入口
    let cancelled = false
    api.me()
      .then((me) => {
        if (cancelled || !can(me, 'vision.use')) return
        setCanVision(true)
        api.visionConfig().then((cfg) => { if (!cancelled) setVisionConfig(cfg) }).catch((err) => { if (!cancelled) setVisionError(err.message) })
        api.visionHistory().then((rows) => { if (!cancelled) setVisionHistory(rows) }).catch(() => undefined)
      })
      .catch(() => undefined)
    return () => { cancelled = true }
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
          {canVision && (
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
          )}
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
              placeholder={canVision ? '输入问题，按 Enter 发送；可直接粘贴图片' : '输入问题，按 Enter 发送'}
              onPaste={(e) => {
                if (!canVision) return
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
