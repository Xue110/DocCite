import { message } from 'antd'

const TOKEN_KEY = 'doccite_token'

/** 把后端返回的错误体解析成可读明细：优先 detail 文本，其次校验错误列表，再退回原始文本。 */
function describeErrorBody(status: number, body: string): string {
  let detail = ''
  if (body) {
    try {
      const data = JSON.parse(body)
      const raw = data?.detail ?? data?.message ?? data?.error
      if (typeof raw === 'string') {
        detail = raw
      } else if (Array.isArray(raw)) {
        detail = raw
          .map((item: { loc?: unknown[]; msg?: string } | string) => {
            if (typeof item === 'string') return item
            const loc = Array.isArray(item?.loc)
              ? item.loc.filter((part) => part !== 'body').join('.')
              : ''
            return `${loc ? `${loc}：` : ''}${item?.msg ?? JSON.stringify(item)}`
          })
          .join('；')
      } else if (raw) {
        detail = JSON.stringify(raw)
      } else if (data && typeof data === 'object' && Object.keys(data).length > 0) {
        detail = JSON.stringify(data)
      }
    } catch {
      detail = body.trim().slice(0, 500)
    }
  }
  const suffix = `（HTTP ${status}）`
  return detail ? `${detail}${suffix}` : `服务器返回异常状态${suffix}`
}

/** 统一的错误提示：同一条错误只弹一次，避免并发请求同时失败时刷屏。 */
function notifyError(text: string) {
  message.error({ content: text, key: text, duration: 6 })
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json')
  }
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  let response: Response
  try {
    response = await fetch(path, { ...options, headers })
  } catch (err) {
    const text = `无法连接后端服务：${err instanceof Error ? err.message : String(err)}`
    notifyError(text)
    throw new Error(text)
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    const text = describeErrorBody(response.status, body)
    notifyError(text)
    throw new Error(text)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

function uploadBody(file: File, category: string) {
  const body = new FormData()
  body.append('file', file)
  body.append('category', category)
  return body
}

export const api = {
  meta: () => request<{ mock_llm: boolean; product: string; model: string; models: string[] }>('/api/meta'),
  register: (email: string, password: string) =>
    request<{ access_token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  login: (email: string, password: string) =>
    request<{ access_token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () => request<UserInfo>('/api/auth/me'),
  announcements: () => request<Announcement[]>('/api/announcements'),
  conversations: () => request<Conversation[]>('/api/conversations'),
  renameConversation: (id: number, title: string) =>
    request<Conversation>(`/api/conversations/${id}`, { method: 'PATCH', body: JSON.stringify({ title }) }),
  deleteConversation: (id: number) =>
    request<{ ok: boolean }>(`/api/conversations/${id}`, { method: 'DELETE' }),
  branchConversation: (id: number, message_id?: number) =>
    request<Conversation>(`/api/conversations/${id}/branch`, {
      method: 'POST',
      body: JSON.stringify({ message_id }),
    }),
  messages: (id: number) => request<Message[]>(`/api/conversations/${id}/messages`),
  extract: (text: string) =>
    request<ExtractResult>('/api/chat/extract', { method: 'POST', body: JSON.stringify({ text }) }),
  documents: () => request<DocumentItem[]>('/api/knowledge/documents'),
  upload: (file: File, category = '个人资料') =>
    request<DocumentItem>('/api/knowledge/documents', { method: 'POST', body: uploadBody(file, category) }),
  ingestUrl: (url: string, category = '网页资料') =>
    request<DocumentItem>('/api/knowledge/documents/url', {
      method: 'POST',
      body: JSON.stringify({ url, category }),
    }),
  chunks: (id: number) => request<ChunkItem[]>(`/api/knowledge/documents/${id}/chunks`),
  deleteDocument: (id: number) => request<{ ok: boolean }>(`/api/knowledge/documents/${id}`, { method: 'DELETE' }),
  ask: (question: string, document_id?: number, model?: string, retrieval_mode: 'hybrid' | 'semantic' | 'keyword' = 'hybrid') =>
    request<RagAnswer>('/api/knowledge/ask', {
      method: 'POST',
      body: JSON.stringify({ question, document_id, model, retrieval_mode }),
    }),
  documentShares: (id: number) => request<DocumentShareItem[]>(`/api/knowledge/documents/${id}/shares`),
  setDocumentShares: (id: number, emails: string[]) =>
    request<DocumentShareItem[]>(`/api/knowledge/documents/${id}/shares`, {
      method: 'POST',
      body: JSON.stringify({ emails }),
    }),
  documentVersions: (id: number) => request<DocumentVersionItem[]>(`/api/knowledge/documents/${id}/versions`),
  documentVersionContent: (id: number, version: number) =>
    request<{ version: number; filename: string; content: string; note: string }>(
      `/api/knowledge/documents/${id}/versions/${version}/content`,
    ),
  overwriteDocument: (id: number, payload: { content?: string; file?: File; note?: string }) => {
    const body = new FormData()
    if (payload.file) body.append('file', payload.file)
    if (payload.content) body.append('content', payload.content)
    if (payload.note) body.append('note', payload.note)
    return request<DocumentItem>(`/api/knowledge/documents/${id}/overwrite`, { method: 'POST', body })
  },
  restoreVersion: (id: number, version: number) =>
    request<DocumentItem>(`/api/knowledge/documents/${id}/versions/${version}/restore`, { method: 'POST' }),
  feedback: (payload: { question: string; answer: string; rating: 'up' | 'down'; note?: string }) =>
    request('/api/knowledge/feedback', { method: 'POST', body: JSON.stringify(payload) }),
  badCases: () => request<BadCase[]>('/api/knowledge/bad-cases'),
  addBadCase: (payload: { kind: string; question: string; note: string }) =>
    request<BadCase>('/api/knowledge/bad-cases', { method: 'POST', body: JSON.stringify(payload) }),
  startAgent: (goal: string, parent_id?: number) =>
    request<AgentRun>('/api/agent/runs', { method: 'POST', body: JSON.stringify({ goal, parent_id }) }),
  approve: (id: number, approved: boolean, second_confirm = '') =>
    request<AgentRun>(`/api/agent/runs/${id}/approval`, {
      method: 'POST',
      body: JSON.stringify({ approved, second_confirm }),
    }),
  templates: () => request<TaskTemplateItem[]>('/api/agent/templates'),
  saveTemplate: (payload: { title: string; goal: string }) =>
    request<TaskTemplateItem>('/api/agent/templates', { method: 'POST', body: JSON.stringify(payload) }),
  deleteTemplate: (id: number) => request<{ ok: boolean }>(`/api/agent/templates/${id}`, { method: 'DELETE' }),
  memories: () => request<MemoryItem[]>('/api/agent/memories'),
  addMemory: (content: string) =>
    request<MemoryItem>('/api/agent/memories', { method: 'POST', body: JSON.stringify({ content }) }),
  deleteMemory: (id: number) => request<{ ok: boolean }>(`/api/agent/memories/${id}`, { method: 'DELETE' }),
  contacts: () => request<ContactItem[]>('/api/agent/contacts'),
  todos: () => request<TodoItem[]>('/api/agent/todos'),
  reminders: () => request<ReminderItem[]>('/api/agent/reminders'),
  automations: () => request<AutomationItem[]>('/api/agent/automations'),
  usage: () => request<UsageSummary>('/api/usage'),
  runEvals: () => request<EvalRun>('/api/evals/run', { method: 'POST' }),
  latestEval: () => request<EvalRun | null>('/api/evals/latest'),
  evalCases: () => request<EvalCaseItem[]>('/api/evals/cases'),
  generateEvalCases: () => request<EvalCaseItem[]>('/api/evals/cases/generate', { method: 'POST' }),
  deleteEvalCase: (id: number) => request<{ ok: boolean }>(`/api/evals/cases/${id}`, { method: 'DELETE' }),
  adminOverview: () => request<AdminOverview>('/api/admin/overview'),
  adminSettings: () => request<AdminSettings>('/api/admin/settings'),
  adminModels: () => request<{ models: string[]; current: string }>('/api/admin/settings/models'),
  saveSettings: (payload: Record<string, string | number | boolean | string[] | ModelCatalogItem[]>) =>
    request<AdminSettings>('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  testSettings: () => request<{ ok: boolean; mock_llm: boolean; model: string; preview: string; latency_ms: number }>('/api/admin/settings/test', { method: 'POST' }),
  testEmail: (to: string) =>
    request<{ ok: boolean; to: string }>('/api/admin/settings/test-email', {
      method: 'POST',
      body: JSON.stringify({ to }),
    }),
  testWebhook: (text = '') =>
    request<{ ok: boolean }>('/api/admin/settings/test-webhook', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  adminVisionStats: () => request<VisionStats>('/api/admin/vision/stats'),
  testVisionServices: () => request<VisionTestResult>('/api/admin/vision/test', { method: 'POST' }),
  saveVisionConfig: (payload: Record<string, string | boolean>) =>
    request<Record<string, string | boolean>>('/api/admin/vision/config', { method: 'PUT', body: JSON.stringify(payload) }),
  adminStorageStats: () => request<VisionStats>('/api/admin/storage/stats'),
  testStorageService: () => request<StorageTestResult>('/api/admin/storage/test', { method: 'POST' }),
  saveStorageConfig: (payload: Record<string, string | boolean>) =>
    request<Record<string, string | boolean>>('/api/admin/storage/config', { method: 'PUT', body: JSON.stringify(payload) }),
  adminUsers: () => request<UserInfo[]>('/api/admin/users'),
  updateUser: (id: number, payload: { role?: string; status?: string }) =>
    request<UserInfo>(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  adminDocuments: () => request<DocumentItem[]>('/api/admin/documents'),
  adminUpload: (file: File, category = '共享资料') =>
    request<DocumentItem>('/api/admin/documents', { method: 'POST', body: uploadBody(file, category) }),
  adminChunks: (id: number) => request<ChunkItem[]>(`/api/admin/documents/${id}/chunks`),
  reindex: (id: number) => request<DocumentItem>(`/api/admin/documents/${id}/reindex`, { method: 'POST' }),
  adminDeleteDocument: (id: number) => request<{ ok: boolean }>(`/api/admin/documents/${id}`, { method: 'DELETE' }),
  adminConversations: () => request<AdminConversation[]>('/api/admin/conversations'),
  adminUsage: () => request<AdminUsage[]>('/api/admin/usage'),
  adminAgentRuns: () => request<AgentRun[]>('/api/admin/agent-runs'),
  adminBadCases: () => request<BadCase[]>('/api/admin/bad-cases'),
  adminFeedback: () => request<FeedbackItem[]>('/api/admin/feedback'),
  adminAnnouncements: () => request<Announcement[]>('/api/admin/announcements'),
  createAnnouncement: (payload: { title: string; content: string; published: boolean }) =>
    request<Announcement>('/api/admin/announcements', { method: 'POST', body: JSON.stringify(payload) }),
  adminRoles: () => request<RoleItem[]>('/api/admin/roles'),
  adminPermissions: () => request<PermissionItem[]>('/api/admin/permissions'),
  createRole: (payload: { code: string; name: string; description: string; permissions: string[] }) =>
    request<RoleItem>('/api/admin/roles', { method: 'POST', body: JSON.stringify(payload) }),
  updateRole: (id: number, payload: { code: string; name: string; description: string; permissions: string[] }) =>
    request<RoleItem>(`/api/admin/roles/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteRole: (id: number) => request<{ ok: boolean }>(`/api/admin/roles/${id}`, { method: 'DELETE' }),
  visionConfig: () => request<VisionConfig>('/api/vision/config'),
  uploadVisionImage: (file: File) => {
    const body = new FormData()
    body.append('file', file)
    return request<VisionUpload>('/api/vision/upload', { method: 'POST', body })
  },
  detectVision: (payload: { image_url: string; detect_type: string }) =>
    request<VisionResult>('/api/vision/detect', { method: 'POST', body: JSON.stringify(payload) }),
  visionHistory: (params: { detect_type?: string; keyword?: string; start_date?: string; end_date?: string; limit?: number } = {}) => {
    const search = new URLSearchParams()
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && String(value).trim() !== '') search.set(key, String(value).trim())
    })
    const query = search.toString()
    return request<VisionRecordItem[]>(`/api/vision/history${query ? `?${query}` : ''}`)
  },
  deleteVisionRecord: (id: number) =>
    request<{ ok: boolean }>(`/api/vision/history/${id}`, { method: 'DELETE' }),
}

export function can(user: UserInfo | null | undefined, code: string) {
  if (!user) return false
  if (user.role === 'admin') return true
  return (user.permissions || []).includes(code)
}

export function canAdmin(user: UserInfo | null | undefined) {
  if (!user) return false
  if (user.role === 'admin') return true
  return (user.permissions || []).some((item) => item.startsWith('admin.'))
}

export async function streamChat(
  payload: {
    conversation_id?: number
    content: string
    retry?: boolean
    mode?: 'general' | 'knowledge'
    model?: string
    document_id?: number
    image_url?: string
    recognition_context?: string
  },
  onEvent: (event: StreamEvent) => void,
  signal: AbortSignal,
) {
  const response = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getToken()}`,
    },
    body: JSON.stringify(payload),
    signal,
  })
  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => '')
    const text = describeErrorBody(response.status, body)
    notifyError(text)
    throw new Error(text)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() || ''
    for (const part of parts) {
      const line = part.split('\n').find((item) => item.startsWith('data:'))
      if (!line) continue
      onEvent(JSON.parse(line.slice(5).trim()) as StreamEvent)
    }
  }
}

export type VisionDetectType = { id: string; code: string; name: string; desc: string }
export type VisionConfig = {
  types: VisionDetectType[]
  engine: string
  baidu_ready: boolean
  llm_ready: boolean
  chat_vision_ready: boolean
  vision_model: string
  active_engine: 'baidu' | 'llm' | 'unconfigured'
  oss_ready: boolean
  llm_configured: boolean
}
export type VisionUpload = { id: string; filename: string; url: string; key?: string; size: number }
export type VisionLocation = { left: number; top: number; width: number; height: number }
export type VisionItem = {
  name: string
  score: number
  root: string
  description: string
  baike_url: string
  baike_image: string
  location?: VisionLocation | null
  extra?: Record<string, string | number>
}
export type VisionResult = {
  id: number
  image_url: string
  detect_type: string
  engine: string
  items: VisionItem[]
  log_id: string
  latency_ms: number
  note?: string
  created_at: string
}
export type VisionRecordItem = {
  id: number
  image_url: string
  detect_type: string
  engine: string
  items: VisionItem[]
  created_at: string
}
export type VisionEventItem = {
  id: number
  email: string
  kind: string
  engine: string
  model: string
  status: string
  latency_ms: number
  detail: string
  created_at: string
}
export type VisionStats = {
  scope: string
  total: number
  errors: number
  success_rate: number
  avg_latency_ms: number
  detect_count: number
  upload_count: number
  chat_count: number
  by_kind: ChartPoint[]
  by_engine: ChartPoint[]
  trend: { date: string; count: number; latency_ms: number }[]
  recent: VisionEventItem[]
  capabilities: VisionConfig
  settings: Record<string, string | boolean>
}
export type VisionTestResult = {
  ok: boolean
  baidu: { ok: boolean; error?: string; latency_ms?: number }
  vision_model: { ok: boolean; error?: string; model?: string }
}
export type StorageTestResult = {
  ok: boolean
  oss: { ok: boolean; error?: string; bucket?: string; endpoint?: string; latency_ms?: number }
}

export type UserInfo = { id: number; email: string; role: string; status: string; permissions?: string[] }
export type RoleItem = { id: number; code: string; name: string; description: string; builtin: boolean; permissions: string[] }
export type PermissionItem = { id: number; code: string; name: string; group_name: string }
export type Conversation = { id: number; title: string; created_at: string }
export type Message = {
  id: number
  role: string
  content: string
  prompt_tokens: number
  completion_tokens: number
  cost: number
  latency_ms?: number
}
export type ExtractResult = { title: string; summary: string; tags: string[]; action_items: string[] }
export type DocumentItem = {
  id: number
  filename: string
  char_count: number
  created_at: string
  scope?: string
  category?: string
  owner_email?: string
  user_id?: number
  version?: number
  updated_at?: string | null
  is_owner?: boolean
  shared_with?: string[]
}
export type DocumentShareItem = { user_id: number; email: string }
export type DocumentVersionItem = {
  id: number
  version: number
  filename: string
  char_count: number
  note: string
  created_at: string
}
export type TaskTemplateItem = { id: number; title: string; goal: string; created_at: string }
export type MemoryItem = { id: number; content: string; created_at: string }
export type EvalCaseItem = { id: number; type: string; question: string; expect_any: string[]; source: string; created_at: string }
export type ChunkItem = { id: number; chunk_index: number; content: string; filename?: string }
export type RagAnswer = {
  answer: string
  refused: boolean
  citations: { chunk_id: number; document_id: number; filename: string; chunk_index: number; quote: string; score: number }[]
  cost: number
}
export type BadCase = { id: number; kind: string; question: string; note: string }
export type AgentRun = {
  id: number
  goal: string
  status: string
  result: string
  parent_id?: number | null
  steps: { id: number; step_index: number; kind: string; payload: Record<string, unknown> }[]
}
export type TodoItem = {
  id: number
  title: string
  status: string
  assignee_id?: number | null
  assignee_email?: string
  due_at?: string | null
  due_notified?: boolean
}
export type ContactItem = { id: number; email: string }
export type ReminderItem = {
  id: number
  title: string
  content: string
  to_email: string
  remind_at: string
  status: string
  channel?: string
  error: string
  sent_at: string | null
}
export type AutomationItem = {
  id: number
  title: string
  task: string
  frequency: string
  time_of_day: string
  weekday: number | null
  day_of_month: number | null
  recipients: string
  enabled: boolean
  next_run_at: string | null
  last_run_at: string | null
  last_status: string
  last_result: string
}
export type UsageSummary = {
  requests: number
  prompt_tokens: number
  completion_tokens: number
  cost: number
  avg_latency_ms: number
}
export type EvalRun = {
  id: number
  score: number
  total: number
  passed: number
  details: { cases: { id: string; type: string; passed: boolean; error?: string }[]; generated_cases?: number }
}
export type StreamEvent =
  | { type: 'token'; content: string }
  | { type: 'done'; conversation_id: number; prompt_tokens: number; completion_tokens: number; cost: number; latency_ms: number; model: string; citations?: RagAnswer['citations']; refused?: boolean }
  | { type: 'error'; message: string }
export type Announcement = { id: number; title: string; content: string; published: boolean }
export type ChartPoint = { name: string; value: number }
export type AdminOverview = {
  users: number
  documents: number
  shared_documents: number
  conversations: number
  usage_logs: number
  cost: number
  feedback: number
  mock_llm: boolean
  admin: string
  usage_by_kind: ChartPoint[]
  docs_by_scope: ChartPoint[]
  users_by_role: ChartPoint[]
  feedback_by_rating: ChartPoint[]
  usage_trend: { date: string; count: number; cost: number }[]
}
export type ModelCatalogItem = {
  id: string
  name: string
  source: 'cloud' | 'local' | 'custom'
  base_url: string
  enabled: boolean
}
export type AdminSettings = {
  llm_api_key_masked: string
  llm_configured: boolean
  llm_base_url: string
  llm_model: string
  llm_models: string[]
  llm_model_catalog: ModelCatalogItem[]
  llm_timeout_seconds: number
  llm_input_price_per_million: number
  llm_output_price_per_million: number
  llm_cached_input_price_per_million: number
  llm_cheap_model: string
  llm_cheap_input_price_per_million: number
  llm_cheap_output_price_per_million: number
  llm_economy_tasks: string[]
  economy_task_labels: Record<string, string>
  rag_top_k: number
  rag_min_score: number
  rag_hybrid_alpha: number
  agent_max_steps: number
  system_prompt: string
  site_name: string
  mock_llm: boolean
  vision_engine: string
  vision_model: string
  baidu_vision_api_key_masked: string
  baidu_vision_secret_key_masked: string
  baidu_vision_configured: boolean
  oss_access_key_id_masked: string
  oss_access_key_secret_masked: string
  oss_bucket: string
  oss_endpoint: string
  oss_prefix: string
  oss_custom_domain: string
  oss_configured: boolean
  smtp_host: string
  smtp_port: number
  smtp_username: string
  smtp_password_masked: string
  smtp_from: string
  smtp_security: string
  smtp_configured: boolean
  webhook_url_masked: string
  webhook_configured: boolean
}
export type AdminConversation = { id: number; title: string; email: string; created_at: string }
export type AdminUsage = {
  id: number
  email: string
  kind: string
  model: string
  prompt_tokens: number
  completion_tokens: number
  cost: number
  latency_ms: number
  created_at?: string
}
export type FeedbackItem = { id: number; question: string; answer: string; rating: string; note: string }
