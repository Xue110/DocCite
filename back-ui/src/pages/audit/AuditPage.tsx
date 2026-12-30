import { useEffect, useState } from 'react'
import { Button, Input, Modal, Segmented } from 'antd'
import { MessagesSquare } from 'lucide-react'
import { SearchSelect } from '@shared/components/SearchSelect'
import { EmptyRow, PageHead, Toast } from '@/components/Parts'
import { api, type AdminConversation, type AdminConversationHistory, type AdminUsage, type AgentActionItem, type AgentActionQuery, type AgentActionResult, type AgentRun } from '@shared/api'
import { KIND_LABEL, ACTION_STATUS_LABEL, ACTION_CATEGORY_LABEL, ACTION_RISK_LABEL, ACTION_DAYS, AGENT_RUN_STATUS_LABEL } from '@/utils/labels'
import { formatTime } from '@/utils/format'

export function AuditPage() {
  const [conversations, setConversations] = useState<AdminConversation[]>([])
  const [usage, setUsage] = useState<AdminUsage[]>([])
  const [runs, setRuns] = useState<AgentRun[]>([])
  const [runId, setRunId] = useState<number | null>(null)
  const [stepPos, setStepPos] = useState(0)
  const [tab, setTab] = useState<'conversations' | 'usage' | 'runs' | 'actions'>('conversations')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [model, setModel] = useState('all')
  const [actionRows, setActionRows] = useState<AgentActionItem[]>([])
  const [actionTotal, setActionTotal] = useState(0)
  const [actionFilters, setActionFilters] = useState<AgentActionResult['filters']>({
    users: [], actions: [], statuses: [], categories: [], risks: [],
  })
  const [actionQuery, setActionQuery] = useState<AgentActionQuery>({ limit: 50, offset: 0 })
  const [actionDetail, setActionDetail] = useState<AgentActionItem | null>(null)
  const [actionLoading, setActionLoading] = useState(false)
  const [convDetail, setConvDetail] = useState<AdminConversationHistory | null>(null)
  const [convLoading, setConvLoading] = useState(false)
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  function patchActionQuery(patch: AgentActionQuery, resetPage = true) {
    setActionQuery((prev) => ({ ...prev, ...patch, offset: resetPage ? 0 : patch.offset ?? prev.offset }))
  }

  useEffect(() => {
    Promise.all([api.adminConversations(), api.adminUsage(), api.adminAgentRuns()])
      .then(([conv, logs, agentRuns]) => { setConversations(conv); setUsage(logs); setRuns(agentRuns) })
      .catch((err) => notify(err instanceof Error ? err.message : '审计数据加载失败', 'danger'))
  }, [])
  // 操作记录在服务端筛选/分页，筛选条件变化（含关键词输入停顿）后自动重新拉取
  useEffect(() => {
    let alive = true
    const timer = window.setTimeout(() => {
      setActionLoading(true)
      api.adminAgentActions(actionQuery)
        .then((res) => {
          if (!alive) return
          setActionRows(res.items)
          setActionTotal(res.total)
          setActionFilters(res.filters)
        })
        .catch((err) => { if (alive) notify(err instanceof Error ? err.message : '操作记录加载失败', 'danger') })
        .finally(() => { if (alive) setActionLoading(false) })
    }, 250)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [actionQuery])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const models = Array.from(new Set(usage.map((item) => item.model).filter(Boolean)))
  const visibleConversations = conversations.filter((item) => {
    const keyword = query.trim().toLowerCase()
    return !keyword || `${item.email} ${item.title}`.toLowerCase().includes(keyword)
  })
  const visibleUsage = usage.filter((item) => {
    const keyword = query.trim().toLowerCase()
    const hit = !keyword || `${item.email} ${item.model} ${item.kind}`.toLowerCase().includes(keyword)
    return hit && (kind === 'all' || item.kind === kind) && (model === 'all' || item.model === model)
  })
  const selectedRun = runs.find((item) => item.id === runId) || null
  const replaySteps = selectedRun ? [...selectedRun.steps].sort((a, b) => a.step_index - b.step_index || a.id - b.id) : []

  async function openConversation(item: AdminConversation) {
    setConvLoading(true)
    setConvDetail({ id: item.id, title: item.title, email: item.email, user_id: 0, created_at: item.created_at, messages: [] })
    try {
      setConvDetail(await api.adminConversationMessages(item.id))
    } catch (err) {
      setConvDetail(null)
      notify(err instanceof Error ? err.message : '会话历史加载失败', 'danger')
    } finally {
      setConvLoading(false)
    }
  }

  const roleName: Record<string, string> = { user: '用户', assistant: '助手', system: '系统' }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead icon={<MessagesSquare size={22} />} title="会话与调用" desc="按用户、类型和模型查看会话与调用，并检索智能助手的每一次操作。" />
      <section className="panel admin-card stack">
        <Segmented
          className="admin-tabs"
          value={tab}
          onChange={(value) => {
            const next = value as 'conversations' | 'usage' | 'runs' | 'actions'
            setTab(next)
            notify(`已切换到${next === 'conversations' ? '会话列表' : next === 'usage' ? '调用记录' : next === 'runs' ? '助手回放' : '助手操作记录'}。`)
          }}
          options={[
            { value: 'conversations', label: '会话记录' },
            { value: 'usage', label: '调用记录' },
            { value: 'runs', label: '助手回放' },
            { value: 'actions', label: '助手操作记录' },
          ]}
        />
        {tab !== 'actions' && (
        <div className="admin-toolbar">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tab === 'conversations' ? '搜索用户或会话标题' : '搜索用户、模型或类型'} />
          {tab === 'usage' && (
            <>
              <SearchSelect
                value={kind}
                options={[{ value: 'all', label: '全部类型' }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))]}
                onChange={setKind}
              />
              <SearchSelect
                value={model}
                options={[{ value: 'all', label: '全部模型' }, ...models.map((item) => ({ value: item, label: item }))]}
                onChange={setModel}
              />
            </>
          )}
        </div>
        )}
        {tab === 'actions' && (
          <div className="admin-action-filters">
            <div className="admin-toolbar">
              <SearchSelect
                value={actionQuery.user_id ?? ''}
                placeholder="全部用户"
                options={[{ value: '', label: '全部用户' }, ...actionFilters.users.map((item) => ({ value: item.id, label: item.email }))]}
                onChange={(value) => patchActionQuery({ user_id: Number(value) || null })}
              />
              <SearchSelect
                value={actionQuery.action || 'all'}
                placeholder="全部操作"
                options={[{ value: 'all', label: '全部操作' }, ...actionFilters.actions.map((item) => ({ value: item.value, label: item.label }))]}
                onChange={(value) => patchActionQuery({ action: value === 'all' ? '' : String(value) })}
              />
              <SearchSelect
                value={actionQuery.status || 'all'}
                options={[{ value: 'all', label: '全部状态' }, ...actionFilters.statuses.map((item) => ({ value: item.value, label: item.label }))]}
                onChange={(value) => patchActionQuery({ status: value === 'all' ? '' : String(value) })}
              />
              <SearchSelect
                value={actionQuery.category || 'all'}
                options={[{ value: 'all', label: '全部类型' }, ...actionFilters.categories.map((item) => ({ value: item.value, label: item.label }))]}
                onChange={(value) => patchActionQuery({ category: value === 'all' ? '' : String(value) })}
              />
              <SearchSelect
                value={actionQuery.risk || 'all'}
                options={[{ value: 'all', label: '全部风险' }, ...actionFilters.risks.map((item) => ({ value: item.value, label: item.label }))]}
                onChange={(value) => patchActionQuery({ risk: value === 'all' ? '' : String(value) })}
              />
              <SearchSelect
                value={actionQuery.days ?? 0}
                options={ACTION_DAYS.map((item) => ({ value: item.value, label: item.label }))}
                onChange={(value) => patchActionQuery({ days: Number(value) || 0 })}
              />
              <Input
                value={actionQuery.keyword || ''}
                onChange={(e) => patchActionQuery({ keyword: e.target.value })}
                placeholder="搜索任务目标 / 操作 / 用户"
              />
            </div>
            <div className="admin-action-pager">
              <span className="muted">
                共 {actionTotal} 条操作记录 · 第 {Math.floor((actionQuery.offset || 0) / (actionQuery.limit || 50)) + 1} / {Math.max(1, Math.ceil(actionTotal / (actionQuery.limit || 50)))} 页
                {actionLoading ? ' · 加载中…' : ''}
              </span>
              <div className="row">
                <Button
                  disabled={actionLoading || (actionQuery.offset || 0) <= 0}
                  onClick={() => patchActionQuery({ offset: Math.max(0, (actionQuery.offset || 0) - (actionQuery.limit || 50)) }, false)}
                >上一页</Button>
                <Button
                  disabled={actionLoading || (actionQuery.offset || 0) + (actionQuery.limit || 50) >= actionTotal}
                  onClick={() => patchActionQuery({ offset: (actionQuery.offset || 0) + (actionQuery.limit || 50) }, false)}
                >下一页</Button>
              </div>
            </div>
          </div>
        )}
        {tab === 'conversations' ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>ID</th><th>用户</th><th>标题</th><th>创建时间</th><th>操作</th></tr></thead>
              <tbody>
                {visibleConversations.length === 0 && <EmptyRow cols={5} text="没有匹配的会话" />}
                {visibleConversations.map((item) => (
                  <tr key={item.id} className="admin-row-click" onClick={() => void openConversation(item)}>
                    <td>{item.id}</td>
                    <td>{item.email}</td>
                    <td>{item.title}</td>
                    <td>{formatTime(item.created_at)}</td>
                    <td><Button size="small" onClick={(event) => { event.stopPropagation(); void openConversation(item) }}>查看对话</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === 'usage' ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>用户</th>
                  <th>类型</th>
                  <th>模型</th>
                  <th>输入 token</th>
                  <th>输出 token</th>
                  <th>费用</th>
                  <th>耗时</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {visibleUsage.length === 0 && <EmptyRow cols={9} text="没有匹配的调用" />}
                {visibleUsage.map((item) => (
                  <tr key={item.id}>
                    <td>{item.id}</td>
                    <td>{item.email}</td>
                    <td><span className="status-pill">{KIND_LABEL[item.kind] || item.kind}</span></td>
                    <td>{item.model}</td>
                    <td>{item.prompt_tokens}</td>
                    <td>{item.completion_tokens}</td>
                    <td>{item.cost.toFixed(6)}</td>
                    <td>{item.latency_ms} ms</td>
                    <td>{formatTime(item.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === 'runs' ? (
          <div className="admin-replay">
            <SearchSelect
              value={runId ?? ''}
              placeholder="选择一次助手任务进行回放..."
              options={runs.map((item) => ({
                value: item.id,
                label: `#${item.id} [${AGENT_RUN_STATUS_LABEL[item.status] || item.status}] ${(item.goal || '').slice(0, 46)}`,
                text: `#${item.id} ${AGENT_RUN_STATUS_LABEL[item.status] || item.status} ${item.goal || ''}`,
              }))}
              onChange={(value) => {
                const next = Number(value) || null
                setRunId(next)
                setStepPos(0)
              }}
            />
            {selectedRun ? (
              <>
                <div className="admin-replay-bar">
                  <span className="muted">第 {Math.min(replaySteps.length, stepPos + 1)} / {replaySteps.length} 步（只读回放，不会触发任何操作）</span>
                  <div className="row">
                    <Button disabled={stepPos <= 0} onClick={() => setStepPos(Math.max(0, stepPos - 1))}>上一步</Button>
                    <Button disabled={stepPos >= replaySteps.length - 1} onClick={() => setStepPos(Math.min(replaySteps.length - 1, stepPos + 1))}>下一步</Button>
                    <Button onClick={() => setStepPos(Math.max(0, replaySteps.length - 1))}>跳到最后</Button>
                  </div>
                </div>
                <div className="admin-replay-steps">
                  {replaySteps.slice(0, stepPos + 1).map((step) => (
                    <div key={step.id} className="admin-replay-step">
                      <span className="status-pill">{step.kind}</span>
                      <pre>{JSON.stringify(step.payload, null, 2).slice(0, 1200)}</pre>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="muted">选择一条任务后可逐步回放：目标、工具调用参数、工具结果、审批与最终答复都在步骤记录里。</p>
            )}
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table admin-action-table">
              <thead>
                <tr>
                  <th>ID</th><th>时间</th><th>用户</th><th>所属任务</th>
                  <th>操作</th><th>类型</th><th>风险</th><th>状态</th><th>详情</th>
                </tr>
              </thead>
              <tbody>
                {actionRows.length === 0 && <EmptyRow cols={9} text={actionLoading ? '正在加载…' : '没有匹配的操作记录'} />}
                {actionRows.map((item) => (
                  <tr key={item.id}>
                    <td>{item.id}</td>
                    <td>{formatTime(item.created_at)}</td>
                    <td>{item.email}</td>
                    <td title={item.goal}>{item.run_id ? `#${item.run_id} ` : ''}{(item.goal || '—').slice(0, 28)}</td>
                    <td><span className="status-pill">{item.action_label || item.action}</span><span className="muted admin-action-code">{item.action}</span></td>
                    <td>{ACTION_CATEGORY_LABEL[item.category] || item.category}</td>
                    <td>{item.risk ? (ACTION_RISK_LABEL[item.risk] || item.risk) : '—'}</td>
                    <td><span className={`status-pill ${item.status === 'error' || item.status === 'failed' ? 'danger' : ''}`}>{ACTION_STATUS_LABEL[item.status] || item.status}</span></td>
                    <td><Button size="small" onClick={() => setActionDetail(item)}>查看</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Modal
          open={!!actionDetail}
          title={actionDetail ? `操作 #${actionDetail.id} · ${actionDetail.action_label || actionDetail.action}` : '操作详情'}
          footer={null}
          onCancel={() => setActionDetail(null)}
          width={640}
        >
          {actionDetail && (
            <div className="stack">
              <p className="muted">
                {actionDetail.email} · {formatTime(actionDetail.created_at)} · 任务 #{actionDetail.run_id ?? '—'}{actionDetail.step_id ? ` · 步骤 ${actionDetail.step_id}` : ''}
              </p>
              <p><strong>任务目标：</strong>{actionDetail.goal || '—'}</p>
              <pre className="admin-action-detail">{JSON.stringify(actionDetail.detail, null, 2)}</pre>
            </div>
          )}
        </Modal>
        <Modal
          open={!!convDetail}
          title={convDetail ? `会话 #${convDetail.id} · ${convDetail.title}` : '会话历史'}
          footer={null}
          onCancel={() => setConvDetail(null)}
          width={720}
        >
          {convDetail && (
            <div className="stack">
              <p className="muted">
                {convDetail.email || '未知用户'} · {formatTime(convDetail.created_at)} · 共 {convDetail.messages.length} 条消息
              </p>
              {convLoading ? (
                <p className="muted">正在加载对话历史…</p>
              ) : convDetail.messages.length === 0 ? (
                <p className="muted">这次会话还没有消息记录。</p>
              ) : (
                <div className="conv-history">
                  {convDetail.messages.map((msg) => (
                    <div key={msg.id} className={`conv-msg ${msg.role}`}>
                      <div className="conv-msg-head">
                        <span className={`status-pill ${msg.role === 'user' ? 'ok' : ''}`}>{roleName[msg.role] || msg.role}</span>
                        <span className="muted">{formatTime(msg.created_at)}</span>
                        {(msg.prompt_tokens > 0 || msg.completion_tokens > 0) && (
                          <span className="muted">tokens {msg.prompt_tokens} / {msg.completion_tokens}</span>
                        )}
                      </div>
                      <div className="conv-msg-body">{msg.content}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Modal>
        <p className="muted">
          {tab === 'conversations' ? `共 ${visibleConversations.length} 条会话（点击任意一行查看对话历史）` : tab === 'usage' ? `共 ${visibleUsage.length} 条调用` : tab === 'runs' ? `共 ${runs.length} 条助手任务` : `共 ${actionTotal} 条助手操作记录（全部用户）`}
        </p>
      </section>
    </div>
  )
}
