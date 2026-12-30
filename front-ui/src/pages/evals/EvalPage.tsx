import { useEffect, useMemo, useState } from 'react'
import { Gauge, LoaderCircle, Sparkles, Trash2 } from 'lucide-react'
import { Button } from 'antd'
import { api, type EvalCaseItem, type EvalRun, type UsageSummary } from '@shared/api'

export function EvalPage() {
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
