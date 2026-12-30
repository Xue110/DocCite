import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Library, LoaderCircle } from 'lucide-react'
import { Button, Input, Modal } from 'antd'
import { SearchSelect } from '@shared/components/SearchSelect'
import { Markdown } from '@/components/Markdown'
import { References } from '@/components/References'
import { api, type BadCase, type ChunkItem, type DocumentItem, type RagAnswer } from '@shared/api'

export function KnowledgePage() {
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
              {badCases.map((item) => <div key={item.id} className="list-row"><span>{item.question}</span><span className="muted">{{ chunk: '切分问题', retrieve: '召回问题', generate: '生成问题' }[item.kind] || item.kind} · {item.note}</span></div>)}
            </div>
        </div>
      </Modal>
    </div>
  )
}
