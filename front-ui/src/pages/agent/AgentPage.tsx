import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Bot, Bookmark, Check, ChevronDown, CircleCheck, CircleX, Clock3, FileText, GitBranch, History, ListTodo, LoaderCircle, RotateCcw, Shield, ShieldAlert, Sparkles, UserPlus, Users, Wrench, X } from 'lucide-react'
import { Button, Input } from 'antd'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import { Markdown } from '@/components/Markdown'
import { api, type AgentRun, type AutomationItem, type ContactItem, type MemoryItem, type ReminderItem, type TaskTemplateItem, type TodoItem } from '@shared/api'

export type AgentStepView = AgentRun['steps'][number]

export const AGENT_STATUS: Record<string, { label: string; tone: string }> = {
  running: { label: '执行中', tone: 'running' },
  completed: { label: '已完成', tone: 'done' },
  failed: { label: '执行失败', tone: 'rejected' },
  awaiting_approval: { label: '等待确认', tone: 'waiting' },
  rejected: { label: '已拒绝', tone: 'rejected' },
  stopped: { label: '已停止', tone: 'stopped' },
}

export const AGENT_EXAMPLES = [
  '阅读我最近上传的文档，生成摘要并把里面的行动项整理成待办',
  '把我现在未完成的待办整理成一份工作清单文档',
  '明天早上 9 点发邮件提醒我提交周报',
  '每周一早上 9 点把我最近的文档汇总发到我的邮箱',
]

export const DOC_QUICK_TASKS = [
  { label: '整体整理', prompt: '生成内容摘要，把行动项整理成待办，并把摘要和要点整理成一篇文档保存下来。' },
  { label: '生成摘要', prompt: '生成一份内容摘要，提炼结论和要点。' },
  { label: '提取行动项', prompt: '提取文档里可以执行的行动项，整理成待办事项。' },
  { label: '生成整理文档', prompt: '把文档内容整理成一篇结构清晰的笔记文档（含摘要、要点和行动项）并保存。' },
]

export const TOOL_RISK_LABELS: Record<string, string> = {
  read: '只读',
  write: '写入',
  destructive: '删除',
  unknown: '未知',
}

export const AGENT_ARG_LABELS: Record<string, string> = {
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

export const REMINDER_STATUS_LABELS: Record<string, string> = {
  pending: '待发送',
  sent: '已发送',
  failed: '发送失败',
  cancelled: '已取消',
}

export const CHANNEL_LABELS: Record<string, string> = {
  email: '邮件',
  webhook: '群机器人',
  both: '邮件 + 群机器人',
}

export const FREQUENCY_LABELS: Record<string, string> = {
  daily: '每天',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',
  workday: '每个工作日',
  holiday: '仅法定节假日',
}

export const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function describeAutomation(item: AutomationItem): string {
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

export function humanArgValue(key: string, value: unknown): string {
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

export function argEntries(args: unknown): { key: string; label: string; value: string }[] {
  if (!args || typeof args !== 'object') return []
  return Object.entries(args as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => ({
      key,
      label: AGENT_ARG_LABELS[key] || key,
      value: humanArgValue(key, value),
    }))
}

export function toolResultSummary(name: string, result: unknown): { ok: boolean; text: string; detail: string } {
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

export function AgentArgs({ args }: { args: ReturnType<typeof argEntries> }) {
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

export function AgentToolCallCard({ step }: { step: AgentStepView }) {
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

export function AgentToolResultCard({ step }: { step: AgentStepView }) {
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

export function AgentApprovalCard({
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

export function AgentPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const incoming = (location.state || null) as { documentId?: number; filename?: string } | null
  const [docContext, setDocContext] = useState<{ id: number; filename: string } | null>(
    incoming?.documentId ? { id: incoming.documentId, filename: incoming.filename || `文档 ${incoming.documentId}` } : null,
  )
  const [goal, setGoal] = useState('')
  const [run, setRun] = useState<AgentRun | null>(null)
  const [runs, setRuns] = useState<AgentRun[]>([])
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
    const [todoRows, reminderRows, contactRows, automationRows, templateRows, memoryRows, runRows] = await Promise.all([
      api.todos(),
      api.reminders(),
      api.contacts(),
      api.automations(),
      api.templates(),
      api.memories(),
      api.agentRuns(),
    ])
    setTodos(todoRows)
    setReminders(reminderRows)
    setContacts(contactRows)
    setAutomations(automationRows)
    setTemplates(templateRows)
    setMemories(memoryRows)
    setRuns(runRows)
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
      setRuns((prev) => prev.map((item) => (item.id === next.id ? next : item)))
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

  /** 点击历史任务记录：只读查看该次任务的完整执行过程与结果 */
  function openRunRecord(item: AgentRun) {
    setRun(item)
    setReplayIndex(null)
    setParentRun(null)
    setError('')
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

          <div className="agent-history">
            <div className="agent-section-head">
              <h2><History size={16} />我的任务记录</h2>
              <span className="muted">共 {runs.length} 条 · 点击任意记录查看执行详情</span>
            </div>
            {runs.length === 0 ? (
              <p className="muted agent-side-empty">暂无任务记录，执行一次任务后会保存在这里。</p>
            ) : (
              <div className="agent-history-list">
                {runs.map((item) => {
                  const meta = AGENT_STATUS[item.status] || { label: item.status, tone: 'stopped' }
                  return (
                    <button
                      type="button"
                      key={item.id}
                      className={`agent-history-item ${run?.id === item.id ? 'active' : ''}`}
                      onClick={() => openRunRecord(item)}
                    >
                      <span className={`agent-status ${meta.tone}`}>{meta.label}</span>
                      <span className="agent-history-goal">{item.goal}</span>
                      <span className="agent-history-meta muted">
                        #{item.id} · {item.steps.length} 步{item.created_at ? ` · ${new Date(item.created_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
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
