import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import type { EChartsOption } from 'echarts'
import { Button, Checkbox, Input, Modal, Segmented } from 'antd'
import { Chart } from './Chart'
import { SearchSelect } from './SearchSelect'
import { CategoriesPage } from './admin/CategoriesPage'
import { AutomationsPage } from './admin/AutomationsPage'
import { LogsPage } from './admin/LogsPage'
import { LogScreen } from './admin/LogScreen'
import { ConfirmDialog, EmptyRow, PageHead, Toast } from './admin/Parts'
import {
  Activity,
  BookOpen,
  CalendarClock,
  Camera,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MessagesSquare,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Tags,
  Undo2,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react'
import {
  api,
  can,
  clearToken,
  type AdminConversation,
  type AdminOverview,
  type AdminSettings,
  type AdminUsage,
  type AgentActionItem,
  type AgentActionQuery,
  type AgentActionResult,
  type AgentRun,
  type Announcement,
  type BadCase,
  type ChunkItem,
  type DocumentItem,
  type FeedbackItem,
  type ModelCatalogItem,
  type PermissionItem,
  type RoleItem,
  type StorageTestResult,
  type UserInfo,
  type VisionStats,
  type VisionTestResult,
} from './api'

const KIND_LABEL: Record<string, string> = { chat: '对话', rag: '知识问答', extract: '结构化', eval: '评测', agent: '智能助手' }
const SCOPE_LABEL: Record<string, string> = { shared: '共享', personal: '个人' }
const ROLE_LABEL: Record<string, string> = { user: '普通用户', editor: '知识编辑', admin: '管理员' }
const SOURCE_LABEL: Record<string, string> = { cloud: '云端供应商', local: '本地模型', custom: '自定义' }
const STATUS_LABEL: Record<string, string> = { active: '正常', disabled: '停用' }
const ACTION_STATUS_LABEL: Record<string, string> = {
  requested: '已发起', executed: '执行成功', error: '执行失败', pending: '等待确认',
  approved: '确认通过', rejected: '已拒绝', completed: '已完成', failed: '失败',
  stopped: '已中止', info: '记录',
}
const ACTION_CATEGORY_LABEL: Record<string, string> = { tool: '工具操作', approval: '审批', run: '任务' }
const ACTION_RISK_LABEL: Record<string, string> = { read: '只读', write: '写入', destructive: '删除', unknown: '未知' }
const ACTION_DAYS: { value: number; label: string }[] = [
  { value: 0, label: '全部时间' }, { value: 1, label: '近 1 天' },
  { value: 7, label: '近 7 天' }, { value: 30, label: '近 30 天' },
]

const CHART_COLORS = ['#5b5bd6', '#e94560', '#0e8a73', '#b96a10', '#8b84f2', '#2a62c9']
const CHART_TOOLTIP = {
  backgroundColor: '#1a1a2e',
  borderWidth: 0,
  padding: [8, 12],
  textStyle: { color: '#f4f4fa', fontSize: 12 },
  extraCssText: 'border-radius: 10px; box-shadow: 0 12px 28px -12px rgba(18,19,31,.45);',
}
const CHART_AXIS_LABEL = { color: '#747990', fontSize: 11 }
const CHART_SPLIT_LINE = { lineStyle: { color: '#efeee9' } }
const CHART_AXIS_LINE = { lineStyle: { color: '#e4e3dc' } }

function formatTime(value?: string) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.replace('T', ' ').slice(0, 19)
  return date.toLocaleString('zh-CN', { hour12: false })
}

function AdminShell({ children, user }: { children: ReactNode; user: UserInfo }) {
  const navigate = useNavigate()
  return (
    <div className="app-shell admin-shell">
      <aside className="sidebar admin-sidebar">
        <div className="brand">
          <span className="brand-mark"><Sparkles size={20} /></span>
          <div>
            DocCite 后台
            <span>{user.username || user.email || user.phone || '加载中...'}</span>
          </div>
        </div>
        <nav className="nav">
          <div className="nav-label">治理控制台</div>
          {can(user, 'admin.overview') && <NavLink to="/admin" end><LayoutDashboard size={16} />总览</NavLink>}
          {can(user, 'admin.settings') && <NavLink to="/admin/settings"><KeyRound size={16} />模型与密钥</NavLink>}
          {can(user, 'admin.vision') && <NavLink to="/admin/vision"><Camera size={16} />视觉识别服务</NavLink>}
          {can(user, 'admin.storage') && <NavLink to="/admin/storage"><HardDrive size={16} />图片存储</NavLink>}
          {can(user, 'admin.knowledge') && <NavLink to="/admin/knowledge"><BookOpen size={16} />知识库管理</NavLink>}
          {can(user, 'admin.settings') && <NavLink to="/admin/categories"><Tags size={16} />文档分类管理</NavLink>}
          {can(user, 'admin.users') && <NavLink to="/admin/users"><Users size={16} />用户管理</NavLink>}
          {can(user, 'admin.roles') && <NavLink to="/admin/roles"><ShieldCheck size={16} />角色与权限</NavLink>}
          {can(user, 'admin.audit') && <NavLink to="/admin/audit"><MessagesSquare size={16} />会话与调用</NavLink>}
          {can(user, 'admin.ops') && <NavLink to="/admin/ops"><Activity size={16} />智能助手 / 坏例 / 反馈</NavLink>}
          {can(user, 'admin.ops') && <NavLink to="/admin/automations"><CalendarClock size={16} />周期任务与节假日</NavLink>}
          {can(user, 'admin.ops') && <NavLink to="/admin/logs"><ScrollText size={16} />系统日志</NavLink>}
          {can(user, 'admin.announce') && <NavLink to="/admin/announce"><Megaphone size={16} />公告</NavLink>}
          <div className="nav-label">快捷入口</div>
          <NavLink to="/home"><Undo2 size={16} />返回前台</NavLink>
        </nav>
        <div className="sidebar-foot">
          <span className="model-chip admin-chip">管理控制台</span>
          <Button onClick={async () => { try { await api.logout() } catch { /* 吊销失败也清除本地登录态 */ } clearToken(); navigate('/login') }}><LogOut size={16} />退出</Button>
        </div>
      </aside>
      <main className="main admin-main">{children}</main>
    </div>
  )
}

function Denied({ code }: { code: string }) {
  return (
    <div className="panel stack">
      <h1 className="page-title"><ShieldCheck size={22} />无权访问</h1>
      <p className="muted">当前角色缺少权限：{code}</p>
    </div>
  )
}

function catalogFromSettings(form: AdminSettings): ModelCatalogItem[] {
  if (form.llm_model_catalog?.length) return form.llm_model_catalog
  const ids = form.llm_models?.length ? form.llm_models : [form.llm_model].filter(Boolean)
  return ids.map((id) => ({
    id,
    name: id,
    source: 'cloud',
    base_url: form.llm_base_url,
    enabled: true,
  }))
}

function OverviewPage() {
  const [data, setData] = useState<AdminOverview | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api.adminOverview().then(setData).catch((err) => setError(err.message)) }, [])

  const trendOption = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    tooltip: { ...CHART_TOOLTIP, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: '#cbc7ff', type: 'dashed' } } },
    legend: { data: ['调用次数', '费用'], top: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: '#5b5f78', fontSize: 12 } },
    grid: { left: 40, right: 48, top: 40, bottom: 28 },
    xAxis: { type: 'category', data: data?.usage_trend.map((item) => item.date) || [], axisLine: CHART_AXIS_LINE, axisTick: { show: false }, axisLabel: CHART_AXIS_LABEL },
    yAxis: [
      { type: 'value', minInterval: 1, splitLine: CHART_SPLIT_LINE, axisLabel: CHART_AXIS_LABEL },
      { type: 'value', splitLine: { show: false }, axisLabel: CHART_AXIS_LABEL },
    ],
    series: [
      {
        name: '调用次数', type: 'line', smooth: true, symbolSize: 6,
        lineStyle: { width: 2.5 },
        areaStyle: { opacity: 0.12 },
        data: data?.usage_trend.map((item) => item.count) || [],
      },
      {
        name: '费用', type: 'bar', yAxisIndex: 1, barWidth: 14,
        itemStyle: { borderRadius: [5, 5, 0, 0] },
        data: data?.usage_trend.map((item) => Number(item.cost.toFixed(6))) || [],
      },
    ],
  }), [data])

  const kindOption = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    tooltip: { ...CHART_TOOLTIP, trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#5b5f78', fontSize: 11.5 } },
    series: [{
      type: 'pie',
      radius: ['46%', '70%'],
      center: ['50%', '45%'],
      itemStyle: { borderColor: '#ffffff', borderWidth: 2, borderRadius: 6 },
      label: { show: false },
      data: (data?.usage_by_kind || []).map((item) => ({ name: KIND_LABEL[item.name] || item.name, value: item.value })),
    }],
  }), [data])

  const scopeOption = useMemo<EChartsOption>(() => ({
    color: ['#5b5bd6', '#d9d8d2'],
    tooltip: { ...CHART_TOOLTIP, trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#5b5f78', fontSize: 11.5 } },
    series: [{
      type: 'pie',
      radius: '66%',
      center: ['50%', '45%'],
      itemStyle: { borderColor: '#ffffff', borderWidth: 3 },
      label: { show: false },
      data: (data?.docs_by_scope || []).map((item) => ({ name: SCOPE_LABEL[item.name] || item.name, value: item.value })),
    }],
  }), [data])

  const roleOption = useMemo<EChartsOption>(() => {
    const values = (data?.users_by_role || []).map((item) => item.value)
    return {
      color: ['#5b5bd6'],
      tooltip: { ...CHART_TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 72, right: 16, top: 16, bottom: 24 },
      xAxis: { type: 'value', min: 0, max: Math.max(1, ...values), minInterval: 1, splitLine: CHART_SPLIT_LINE, axisLabel: CHART_AXIS_LABEL },
      yAxis: { type: 'category', data: (data?.users_by_role || []).map((item) => ROLE_LABEL[item.name] || item.name), axisLine: CHART_AXIS_LINE, axisTick: { show: false }, axisLabel: { ...CHART_AXIS_LABEL, fontSize: 12 } },
      series: [{ type: 'bar', barWidth: 14, itemStyle: { borderRadius: [0, 6, 6, 0] }, data: values }],
    }
  }, [data])

  return (
    <div className="admin-page">
      <PageHead icon={<LayoutDashboard size={22} />} title="总览" desc="查看用户、文档、会话和调用的整体情况。" extra={<span className="chip">{data?.mock_llm ? '演示模型' : '真实模型'}</span>} />
      {error && <p className="danger">{error}</p>}
      <div className="kpi kpi-6">
        <div className="kpi-card"><div className="muted">用户</div><strong>{data?.users ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">文档</div><strong>{data?.documents ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">共享文档</div><strong>{data?.shared_documents ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">会话</div><strong>{data?.conversations ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">调用</div><strong>{data?.usage_logs ?? 0}</strong></div>
        <div className="kpi-card" title="按每次调用的 token 用量 × 后台配置的单价估算，最终以云厂商账单为准"><div className="muted">费用（估算）</div><strong>{data ? data.cost.toFixed(4) : 0}</strong></div>
      </div>
      <div className="chart-grid">
        <div className="panel">
          <div className="panel-head"><h2>近 7 日调用</h2><span className="muted">调用次数 / 费用</span></div>
          <Chart option={trendOption} height={300} />
        </div>
        <div className="panel">
          <div className="panel-head"><h2>调用类型</h2><span className="muted">按业务场景</span></div>
          <Chart option={kindOption} height={300} />
        </div>
      </div>
      <div className="chart-grid">
        <div className="panel">
          <div className="panel-head"><h2>用户角色</h2><span className="muted">角色分布</span></div>
          <Chart option={roleOption} height={240} />
        </div>
        <div className="panel">
          <div className="panel-head"><h2>文档构成</h2><span className="muted">共享 / 个人</span></div>
          <Chart option={scopeOption} height={240} />
        </div>
      </div>
    </div>
  )
}

function SettingsPage() {
  const [form, setForm] = useState<AdminSettings | null>(null)
  const [catalog, setCatalog] = useState<ModelCatalogItem[]>([])
  const [apiKey, setApiKey] = useState('')
  const [draft, setDraft] = useState({ id: '', name: '', source: 'local' as ModelCatalogItem['source'], base_url: '' })
  const [modelQuery, setModelQuery] = useState('')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [confirmClear, setConfirmClear] = useState(false)
  const [busy, setBusy] = useState('')
  const [smtpPassword, setSmtpPassword] = useState('')
  const [testTo, setTestTo] = useState('')
  const [webhookUrl, setWebhookUrl] = useState('')

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  async function load() {
    const settings = await api.adminSettings()
    setForm(settings)
    setCatalog(catalogFromSettings(settings))
  }

  useEffect(() => {
    load().catch((err) => notify(err instanceof Error ? err.message : '配置加载失败', 'danger'))
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  if (!form) return <p className="muted">加载配置中...</p>

  const visibleModels = catalog.filter((item) => {
    const keyword = modelQuery.trim().toLowerCase()
    const hit = !keyword || `${item.id} ${item.name} ${item.base_url}`.toLowerCase().includes(keyword)
    return hit && (sourceFilter === 'all' || item.source === sourceFilter)
  })

  function updateCatalog(next: ModelCatalogItem[]) {
    setCatalog(next)
    const enabled = next.filter((item) => item.enabled).map((item) => item.id)
    const fallback = enabled[0] || form!.llm_model
    setForm({ ...form!, llm_models: enabled.length ? enabled : [fallback], llm_model: enabled.includes(form!.llm_model) ? form!.llm_model : fallback })
  }

  async function saveSmtp() {
    setBusy('smtp')
    try {
      const saved = await api.saveSettings({
        smtp_host: form!.smtp_host,
        smtp_port: form!.smtp_port,
        smtp_username: form!.smtp_username,
        smtp_password: smtpPassword,
        smtp_from: form!.smtp_from,
        smtp_security: form!.smtp_security,
      })
      setForm(saved)
      setSmtpPassword('')
      notify('邮件配置已保存，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function testSmtp() {
    setBusy('smtp-test')
    try {
      const result = await api.testEmail(testTo.trim())
      notify(`测试邮件已发送到 ${result.to}，请查收。`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试邮件发送失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function saveWebhook() {
    setBusy('webhook')
    try {
      const saved = await api.saveSettings({ webhook_url: webhookUrl.trim() })
      setForm(saved)
      setWebhookUrl('')
      notify('群机器人配置已保存，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function testWebhook() {
    setBusy('webhook-test')
    try {
      await api.testWebhook()
      notify('测试消息已发送到群，请查看群消息。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试推送失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function saveConfig() {
    setBusy('save')
    try {
      const enabled = catalog.filter((item) => item.enabled).map((item) => item.id)
      const saved = await api.saveSettings({
        llm_api_key: apiKey,
        llm_base_url: form!.llm_base_url,
        llm_model: form!.llm_model,
        llm_models: enabled.length ? enabled : [form!.llm_model],
        llm_model_catalog: catalog,
        llm_input_price_per_million: form!.llm_input_price_per_million,
        llm_output_price_per_million: form!.llm_output_price_per_million,
        llm_cached_input_price_per_million: form!.llm_cached_input_price_per_million,
        llm_cheap_model: form!.llm_cheap_model || '',
        llm_cheap_input_price_per_million: form!.llm_cheap_input_price_per_million,
        llm_cheap_output_price_per_million: form!.llm_cheap_output_price_per_million,
        llm_economy_tasks: form!.llm_economy_tasks || [],
        rag_hybrid_alpha: form!.rag_hybrid_alpha,
        rag_top_k: form!.rag_top_k,
        rag_min_score: form!.rag_min_score,
        agent_max_steps: form!.agent_max_steps,
        system_prompt: form!.system_prompt,
        site_name: form!.site_name,
        allow_registration: form!.allow_registration,
        embedding_provider: form!.embedding_provider || 'local',
        embedding_model: form!.embedding_model || '',
        embedding_base_url: form!.embedding_base_url || '',
        monthly_budget_yuan: form!.monthly_budget_yuan || 0,
        llm_retry_max: form!.llm_retry_max ?? 2,
      })
      setForm(saved)
      setCatalog(catalogFromSettings(saved))
      setApiKey('')
      notify('配置已保存到数据库，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead icon={<KeyRound size={22} />} title="模型与密钥" desc="密钥、默认模型和可用模型都保存在数据库。模型目录按表格维护，后续可继续接入本地模型。" />
      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>接入配置</h2>
            <p className="muted">当前状态：{form.llm_configured ? `已配置 ${form.llm_api_key_masked}` : '未配置，正在使用演示模型'}</p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>站点名称<Input value={form.site_name} onChange={(e) => setForm({ ...form, site_name: e.target.value })} /></label>
          <label>API Key（留空表示不修改）
            <Input.Password value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={form.llm_api_key_masked || '尚未配置'} />
          </label>
          <label>Base URL<Input value={form.llm_base_url} onChange={(e) => setForm({ ...form, llm_base_url: e.target.value })} /></label>
          <label>默认模型
            <SearchSelect
              value={form.llm_model}
              options={catalog.filter((item) => item.enabled || item.id === form.llm_model).map((item) => ({ value: item.id, label: item.name || item.id }))}
              onChange={(nextId) => {
                const next = catalog.map((item) => item.id === nextId ? { ...item, enabled: true } : item)
                setCatalog(next)
                setForm({ ...form, llm_model: nextId, llm_models: next.filter((item) => item.enabled).map((item) => item.id) })
                notify(`默认模型已切换为 ${nextId}，保存后生效。`)
              }}
            />
          </label>
          <label>输入单价 / 百万 token<Input type="number" step="0.001" value={form.llm_input_price_per_million} onChange={(e) => setForm({ ...form, llm_input_price_per_million: Number(e.target.value) })} /></label>
          <label>输出单价 / 百万 token<Input type="number" step="0.001" value={form.llm_output_price_per_million} onChange={(e) => setForm({ ...form, llm_output_price_per_million: Number(e.target.value) })} /></label>
          <label>命中缓存输入单价 / 百万 token<Input type="number" step="0.001" value={form.llm_cached_input_price_per_million} onChange={(e) => setForm({ ...form, llm_cached_input_price_per_million: Number(e.target.value) })} /></label>
          <label>便宜模型（省钱路由）
            <SearchSelect
              value={form.llm_cheap_model || ''}
              placeholder="不使用（全部走默认模型）"
              options={[
                { value: '', label: '不使用（全部走默认模型）' },
                ...catalog.filter((item) => item.enabled).map((item) => ({ value: item.id, label: item.name || item.id })),
              ]}
              onChange={(value) => setForm({ ...form, llm_cheap_model: value })}
            />
          </label>
          <label>便宜模型输入单价 / 百万 token<Input type="number" step="0.001" value={form.llm_cheap_input_price_per_million} onChange={(e) => setForm({ ...form, llm_cheap_input_price_per_million: Number(e.target.value) })} /></label>
          <label>便宜模型输出单价 / 百万 token<Input type="number" step="0.001" value={form.llm_cheap_output_price_per_million} onChange={(e) => setForm({ ...form, llm_cheap_output_price_per_million: Number(e.target.value) })} /></label>
          <label>混合检索语义权重（0-1）
            <Input type="number" step="0.05" min={0} max={1} value={form.rag_hybrid_alpha} onChange={(e) => setForm({ ...form, rag_hybrid_alpha: Number(e.target.value) })} />
          </label>
        </div>
        <div className="admin-economy-tasks">
          <span className="muted">以下任务改用便宜模型（其余仍走默认强模型）：</span>
          {Object.entries(form.economy_task_labels || {}).map(([key, label]) => {
            const active = (form.llm_economy_tasks || []).includes(key)
            return (
              <Checkbox
                key={key}
                className={`admin-task-check ${active ? 'active' : ''}`}
                checked={active}
                onChange={() => {
                  const current = form.llm_economy_tasks || []
                  setForm({ ...form, llm_economy_tasks: active ? current.filter((item) => item !== key) : [...current, key] })
                }}
              >
                {label}
              </Checkbox>
            )
          })}
        </div>
        <p className="muted">单价用于把每次调用的 token 用量折算成费用，单位是「元 / 百万 token」。默认值对应千帆 DeepSeek-V4-Pro 折后价（输入 3、缓存命中 0.025、输出 6）；换了模型或云厂商后请按实际账单单价修改，费用按 token 估算，最终以云厂商账单为准。混合检索权重是语义相似度占比，其余由关键词得分补齐（例如 0.65 表示语义 65% + 关键词 35%）。</p>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>模型目录</h2>
            <p className="muted">启用后的模型会出现在前台智能问答和知识问答中。本地模型可先登记接口地址。</p>
          </div>
          <Button disabled={busy === 'refresh'} onClick={async () => {
            setBusy('refresh')
            try {
              const result = await api.adminModels()
              let added = 0
              const next = [...catalog]
              for (const id of result.models) {
                if (!next.some((item) => item.id === id)) {
                  next.push({ id, name: id, source: 'cloud', base_url: form.llm_base_url, enabled: false })
                  added += 1
                }
              }
              setCatalog(next)
              notify(added ? `已刷新供应商列表，新增 ${added} 个模型，保存后生效。` : '供应商列表已是最新。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '模型列表加载失败', 'danger')
            } finally {
              setBusy('')
            }
          }}>刷新供应商列表</Button>
        </div>
        <div className="admin-toolbar">
          <Input value={modelQuery} onChange={(e) => setModelQuery(e.target.value)} placeholder="搜索模型标识、名称或接口地址" />
          <SearchSelect
            value={sourceFilter}
            options={[
              { value: 'all', label: '全部来源' },
              { value: 'cloud', label: '云端供应商' },
              { value: 'local', label: '本地模型' },
              { value: 'custom', label: '自定义' },
            ]}
            onChange={setSourceFilter}
          />
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>模型标识</th>
                <th>显示名称</th>
                <th>来源</th>
                <th>接口地址</th>
                <th>单价（输入 / 输出）</th>
                <th>启用</th>
                <th>默认</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleModels.length === 0 && <EmptyRow cols={8} text="没有匹配的模型" />}
              {visibleModels.map((item) => (
                <tr key={item.id}>
                  <td><code>{item.id}</code></td>
                  <td>{item.name || item.id}</td>
                  <td><span className={`status-pill ${item.source}`}>{SOURCE_LABEL[item.source] || item.source}</span></td>
                  <td className="admin-ellipsis">{item.base_url || form.llm_base_url || '-'}</td>
                  <td>
                    <div className="catalog-prices">
                      <Input type="number" step="0.001" size="small" value={item.input_price_per_million ?? ''} placeholder="输入价" onChange={(e) => updateCatalog(catalog.map((row) => row.id === item.id ? { ...row, input_price_per_million: e.target.value === '' ? null : Number(e.target.value) } : row))} />
                      <Input type="number" step="0.001" size="small" value={item.output_price_per_million ?? ''} placeholder="输出价" onChange={(e) => updateCatalog(catalog.map((row) => row.id === item.id ? { ...row, output_price_per_million: e.target.value === '' ? null : Number(e.target.value) } : row))} />
                    </div>
                  </td>
                  <td>
                    <Checkbox
                      className="admin-check"
                      checked={item.enabled}
                      onChange={(e) => {
                        if (!e.target.checked && item.id === form.llm_model) {
                          notify('默认模型不能停用，请先切换默认模型。', 'danger')
                          return
                        }
                        updateCatalog(catalog.map((row) => row.id === item.id ? { ...row, enabled: e.target.checked } : row))
                        notify(e.target.checked ? `已启用 ${item.id}，保存后前台可切换。` : `已停用 ${item.id}，保存后生效。`)
                      }}
                    >
                      {item.enabled ? '启用' : '停用'}
                    </Checkbox>
                  </td>
                  <td>{item.id === form.llm_model ? <span className="status-pill ok">默认</span> : '-'}</td>
                  <td className="admin-actions">
                    <Button disabled={item.id === form.llm_model} onClick={() => {
                      const next = catalog.map((row) => row.id === item.id ? { ...row, enabled: true } : row)
                      setCatalog(next)
                      setForm({ ...form, llm_model: item.id, llm_models: next.filter((row) => row.enabled).map((row) => row.id) })
                      notify(`已将 ${item.id} 设为默认模型，保存后生效。`)
                    }}>设为默认</Button>
                    <Button type="primary" danger   disabled={item.id === form.llm_model} onClick={() => {
                      updateCatalog(catalog.filter((row) => row.id !== item.id))
                      notify(`已从目录移除 ${item.id}，保存后生效。`)
                    }}>移除</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="admin-add-grid">
          <Input value={draft.id} onChange={(e) => setDraft({ ...draft, id: e.target.value })} placeholder="模型标识，如 qwen2.5:7b" />
          <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="显示名称" />
          <SearchSelect
            value={draft.source}
            options={[
              { value: 'cloud', label: '云端供应商' },
              { value: 'local', label: '本地模型' },
              { value: 'custom', label: '自定义' },
            ]}
            onChange={(value) => setDraft({ ...draft, source: value as ModelCatalogItem['source'] })}
          />
          <Input value={draft.base_url} onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} placeholder="接口地址，本地模型可填写" />
          <Button onClick={() => {
            const id = draft.id.trim()
            if (!id) {
              notify('请填写模型标识。', 'danger')
              return
            }
            if (catalog.some((item) => item.id === id)) {
              notify('该模型已在目录中。', 'danger')
              return
            }
            const next = [...catalog, {
              id,
              name: draft.name.trim() || id,
              source: draft.source,
              base_url: draft.base_url.trim() || form.llm_base_url,
              enabled: true,
            }]
            updateCatalog(next)
            setDraft({ id: '', name: '', source: 'local', base_url: '' })
            notify(`已添加模型 ${id}，保存后生效。`)
          }}>添加模型</Button>
        </div>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>检索与提示词</h2>
            <p className="muted">这些参数会影响知识问答召回和拒答。</p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>检索条数<Input type="number" value={form.rag_top_k} onChange={(e) => setForm({ ...form, rag_top_k: Number(e.target.value) })} /></label>
          <label>拒答阈值<Input type="number" step="0.01" value={form.rag_min_score} onChange={(e) => setForm({ ...form, rag_min_score: Number(e.target.value) })} /></label>
          <label>智能助手最大步数<Input type="number" value={form.agent_max_steps} onChange={(e) => setForm({ ...form, agent_max_steps: Number(e.target.value) })} /></label>
          <label>月度预算上限（元，0 为不限）<Input type="number" step="1" value={form.monthly_budget_yuan} onChange={(e) => setForm({ ...form, monthly_budget_yuan: Number(e.target.value) })} /></label>
          <label>模型瞬态重试次数（0-3）<Input type="number" min={0} max={3} value={form.llm_retry_max} onChange={(e) => setForm({ ...form, llm_retry_max: Number(e.target.value) })} /></label>
        </div>
        <div className="admin-form-grid">
          <label>语义向量服务<SearchSelect value={form.embedding_provider || 'local'} options={[{ value: 'local', label: '本地向量（不依赖外部服务）' }, { value: 'remote', label: '远程 Embedding（OpenAI 兼容 /embeddings）' }, { value: 'auto', label: '自动（有模型时走远程）' }]} onChange={(v) => setForm({ ...form, embedding_provider: v })} /></label>
          <label>Embedding 模型<Input value={form.embedding_model || ''} onChange={(e) => setForm({ ...form, embedding_model: e.target.value })} placeholder="例如 embedding-v1 / bge-large-zh-v1.5" /></label>
          <label>Embedding 接口地址<Input value={form.embedding_base_url || ''} onChange={(e) => setForm({ ...form, embedding_base_url: e.target.value })} placeholder="留空则沿用 LLM Base URL" /></label>
        </div>
        <p className="muted">当前向量配置：<code>{form.embedding_profile || 'local:hash-v1'}</code>。切换 Embedding 模型后请在「文档分类管理」里点击「重建过期向量索引」，或直接调用后台重建接口。</p>
        <label>系统提示词<Input.TextArea value={form.system_prompt} onChange={(e) => setForm({ ...form, system_prompt: e.target.value })} /></label>
        <div className="admin-form-grid">
          <div className="admin-check">
            <Checkbox checked={form.allow_registration} onChange={(e) => setForm({ ...form, allow_registration: e.target.checked })}>
              允许前台自助注册（默认关闭，账号由管理员统一开通）
            </Checkbox>
          </div>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'save'} onClick={saveConfig}>保存配置</Button>
          <Button disabled={busy === 'test'} onClick={async () => {
            setBusy('test')
            try {
              const result = await api.testSettings()
              notify(`${result.mock_llm ? '演示模型' : result.model} 连接成功 · ${result.preview} · ${result.latency_ms}ms`)
            } catch (err) {
              notify(err instanceof Error ? err.message : '测试失败', 'danger')
            } finally {
              setBusy('')
            }
          }}>测试连接</Button>
          <Button type="primary" danger   onClick={() => {
            setConfirmClear(true)
            notify('清空密钥需要二次确认。', 'danger')
          }}>清空密钥</Button>
        </div>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>邮件通知（SMTP）</h2>
            <p className="muted">
              当前状态：
              {form.smtp_configured
                ? `已配置 ${form.smtp_from || form.smtp_username}`
                : '未配置，智能助手暂时无法发送邮件或创建定时提醒'}
            </p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>SMTP 服务器<Input value={form.smtp_host} onChange={(e) => setForm({ ...form, smtp_host: e.target.value })} placeholder="smtp.qq.com" /></label>
          <label>端口<Input type="number" value={form.smtp_port} onChange={(e) => setForm({ ...form, smtp_port: Number(e.target.value) })} /></label>
          <label>加密方式
            <SearchSelect
              value={form.smtp_security}
              options={[
                { value: 'ssl', label: 'SSL（常用，端口 465）' },
                { value: 'starttls', label: 'STARTTLS（常用，端口 587）' },
                { value: 'none', label: '不加密（仅本地测试）' },
              ]}
              onChange={(value) => setForm({ ...form, smtp_security: value })}
            />
          </label>
          <label>发件人邮箱<Input value={form.smtp_from} onChange={(e) => setForm({ ...form, smtp_from: e.target.value })} placeholder="noreply@example.com" /></label>
          <label>SMTP 账号<Input value={form.smtp_username} onChange={(e) => setForm({ ...form, smtp_username: e.target.value })} placeholder="一般与发件人邮箱相同" /></label>
          <label>密码 / 授权码（留空表示不修改）
            <Input.Password value={smtpPassword} onChange={(e) => setSmtpPassword(e.target.value)} placeholder={form.smtp_password_masked || '尚未配置'} />
          </label>
          <label>测试收件邮箱（留空发给当前管理员）
            <Input value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="name@example.com" />
          </label>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'smtp'} onClick={saveSmtp}>保存邮件配置</Button>
          <Button disabled={busy === 'smtp-test'} onClick={testSmtp}>发送测试邮件</Button>
        </div>
        <p className="muted">QQ 邮箱、163 邮箱请填写邮箱设置里生成的 SMTP 授权码，而不是登录密码；保存后立即生效。定时提醒由后台每 10 秒检查一次并发送。</p>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>群机器人推送（企业微信 / 钉钉）</h2>
            <p className="muted">
              当前状态：
              {form.webhook_configured ? `已配置 ${form.webhook_url_masked}` : '未配置，定时提醒无法推送到群'}
            </p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>Webhook 地址（留空表示不修改）
            <Input
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={form.webhook_url_masked || 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...'} />
          </label>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'webhook'} onClick={saveWebhook}>保存群机器人配置</Button>
          <Button disabled={busy === 'webhook-test'} onClick={testWebhook}>发送测试消息</Button>
        </div>
        <p className="muted">在企业微信群或钉钉群里添加「群机器人」后复制其 Webhook 地址；保存后，助手的群提醒与待办到期通知都会推送到该群。</p>
      </section>

      {confirmClear && (
        <ConfirmDialog
          title="确认清空 API Key"
          body="清空后系统会立即切回演示模型，前台真实问答将不可用。此操作需要再次确认。"
          confirmText="确认清空"
          onCancel={() => {
            setConfirmClear(false)
            notify('已取消清空密钥。')
          }}
          onConfirm={async () => {
            try {
              const saved = await api.saveSettings({ clear_api_key: true })
              setForm(saved)
              setCatalog(catalogFromSettings(saved))
              setConfirmClear(false)
              notify('已清空 API Key，当前使用演示模型。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '清空失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}

const VISION_KIND_LABEL: Record<string, string> = {
  upload: '图片上传',
  detect: '图像识别',
  vision_chat: '图文问答',
  test: '连通性测试',
}
const VISION_ENGINE_LABEL: Record<string, string> = {
  baidu: '百度视觉',
  llm: '视觉大模型',
  oss: '对象存储',
  unconfigured: '未配置',
  vision: '视觉模型直读',
  context: '识别上下文',
  all: '全部',
}

const EMPTY_VISION_FORM = { vision_engine: 'auto', vision_model: '' }
const EMPTY_VISION_SECRETS = { baidu_vision_api_key: '', baidu_vision_secret_key: '' }
const EMPTY_STORAGE_FORM = { oss_bucket: '', oss_endpoint: '', oss_prefix: 'vision', oss_custom_domain: '' }
const EMPTY_STORAGE_SECRETS = { oss_access_key_id: '', oss_access_key_secret: '' }

function ServiceMonitor({
  stats,
  kpis,
  kpiClass,
  logTitle,
  logDesc,
}: {
  stats: VisionStats | null
  kpis: { label: string; value: string | number }[]
  kpiClass?: string
  logTitle: string
  logDesc: string
}) {
  const trendOption = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    tooltip: { ...CHART_TOOLTIP, trigger: 'axis' },
    legend: { data: ['调用次数', '平均耗时'], top: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: '#5b5f78', fontSize: 12 } },
    grid: { left: 40, right: 48, top: 40, bottom: 28 },
    xAxis: { type: 'category', data: stats?.trend.map((item) => item.date) || [], axisLine: CHART_AXIS_LINE, axisTick: { show: false }, axisLabel: CHART_AXIS_LABEL },
    yAxis: [
      { type: 'value', minInterval: 1, splitLine: CHART_SPLIT_LINE, axisLabel: CHART_AXIS_LABEL },
      { type: 'value', splitLine: { show: false }, axisLabel: CHART_AXIS_LABEL },
    ],
    series: [
      { name: '调用次数', type: 'line', smooth: true, symbolSize: 6, lineStyle: { width: 2.5 }, areaStyle: { opacity: 0.12 }, data: stats?.trend.map((item) => item.count) || [] },
      { name: '平均耗时', type: 'bar', yAxisIndex: 1, barWidth: 12, itemStyle: { borderRadius: [5, 5, 0, 0] }, data: stats?.trend.map((item) => item.latency_ms) || [] },
    ],
  }), [stats])

  const engineOption = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    tooltip: { ...CHART_TOOLTIP, trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#5b5f78', fontSize: 11.5 } },
    series: [{
      type: 'pie', radius: ['46%', '70%'], center: ['50%', '44%'],
      itemStyle: { borderColor: '#ffffff', borderWidth: 2, borderRadius: 6 }, label: { show: false },
      data: (stats?.by_engine || []).map((item) => ({ name: VISION_ENGINE_LABEL[item.name] || item.name, value: item.value })),
    }],
  }), [stats])

  return (
    <>
      <div className={`kpi ${kpiClass || ''}`}>
        {kpis.map((item) => (
          <div key={item.label} className="kpi-card"><div className="muted">{item.label}</div><strong>{item.value}</strong></div>
        ))}
      </div>

      <div className="chart-grid">
        <div className="panel">
          <div className="panel-head"><h2>近 7 日调用</h2><span className="muted">次数 / 平均耗时</span></div>
          <Chart option={trendOption} height={280} />
        </div>
        <div className="panel">
          <div className="panel-head"><h2>引擎分布</h2><span className="muted">按实际调用引擎</span></div>
          <Chart option={engineOption} height={280} />
        </div>
      </div>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div><h2>{logTitle}</h2><p className="muted">{logDesc}</p></div>
          <span className="chip">{stats?.errors ?? 0} 次失败</span>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr><th>时间</th><th>用户</th><th>类型</th><th>引擎</th><th>模型</th><th>状态</th><th>耗时</th><th>详情</th></tr>
            </thead>
            <tbody>
              {!stats?.recent.length && <EmptyRow cols={8} text="暂无调用记录" />}
              {stats?.recent.map((item) => (
                <tr key={item.id}>
                  <td>{formatTime(item.created_at)}</td>
                  <td>{item.email}</td>
                  <td>{VISION_KIND_LABEL[item.kind] || item.kind}</td>
                  <td>{VISION_ENGINE_LABEL[item.engine] || item.engine || '-'}</td>
                  <td className="admin-ellipsis">{item.model || '-'}</td>
                  <td><span className={`status-pill ${item.status === 'ok' ? 'ok' : 'disabled'}`}>{item.status === 'ok' ? '成功' : '失败'}</span></td>
                  <td>{item.latency_ms}ms</td>
                  <td className="admin-ellipsis">{item.detail || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function VisionAdminPage() {
  const [stats, setStats] = useState<VisionStats | null>(null)
  const [form, setForm] = useState(EMPTY_VISION_FORM)
  const [secrets, setSecrets] = useState(EMPTY_VISION_SECRETS)
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [busy, setBusy] = useState('')
  const [testResult, setTestResult] = useState<VisionTestResult | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  async function load() {
    const next = await api.adminVisionStats()
    setStats(next)
    setForm({
      vision_engine: String(next.settings.vision_engine || 'auto'),
      vision_model: String(next.settings.vision_model || ''),
    })
  }

  useEffect(() => {
    load().catch((err) => notify(err instanceof Error ? err.message : '视觉服务状态加载失败', 'danger'))
  }, [])

  async function saveConfig() {
    setBusy('save')
    try {
      await api.saveVisionConfig({ ...form, ...secrets })
      setSecrets(EMPTY_VISION_SECRETS)
      await load()
      notify('视觉识别服务配置已保存到数据库，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function testServices() {
    setBusy('test')
    try {
      const result = await api.testVisionServices()
      setTestResult(result)
      await load()
      notify(result.ok ? '视觉服务连通性测试通过。' : '视觉服务尚未就绪，请查看下方测试结果。', result.ok ? 'ok' : 'danger')
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  const capabilities = stats?.capabilities
  const settings = stats?.settings
  const masked = (key: string) => String(settings?.[key] ?? '')
  const engineChips = [
    { key: 'baidu', label: '百度视觉 API', ok: capabilities?.baidu_ready },
    { key: 'llm', label: '视觉大模型', ok: capabilities?.llm_ready },
  ]

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead
        icon={<Camera size={22} />}
        title="视觉识别服务"
        desc="识别引擎、视觉模型与百度视觉密钥保存在数据库；这里只监测图像识别与图文问答调用，图片存储见「图片存储」页。"
        extra={<Button disabled={busy === 'refresh'} onClick={async () => {
          setBusy('refresh')
          try { await load(); notify('已刷新运行状态。') } catch (err) { notify(err instanceof Error ? err.message : '刷新失败', 'danger') } finally { setBusy('') }
        }}><RefreshCw size={15} />刷新</Button>}
      />

      <div className="vision-status-row">
        {engineChips.map((item) => (
          <span key={item.key} className={`vision-engine-chip ${item.ok ? item.key : ''}`}>
            <i className="vision-engine-dot" />{item.label} · {item.ok ? '已就绪' : '未配置'}
          </span>
        ))}
        <span className="vision-engine-chip"><i className="vision-engine-dot" />当前识别引擎：{VISION_ENGINE_LABEL[capabilities?.active_engine || 'unconfigured'] || capabilities?.active_engine}</span>
      </div>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>识别引擎与密钥</h2>
            <p className="muted">
              百度视觉：{settings?.baidu_vision_configured ? `已配置 ${masked('baidu_vision_api_key_masked')}` : '未配置'} ·
              密钥留空表示不修改
            </p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>识别引擎
            <SearchSelect
              value={form.vision_engine}
              options={[
                { value: 'auto', label: '自动（百度视觉优先）' },
                { value: 'baidu', label: '百度视觉 API' },
                { value: 'llm', label: '多模态大模型' },
              ]}
              onChange={(value) => setForm({ ...form, vision_engine: value })}
            />
          </label>
          <label>视觉模型（VLM）
            <Input value={form.vision_model} onChange={(e) => setForm({ ...form, vision_model: e.target.value })} placeholder="如 qwen-vl-max" />
          </label>
          <label>百度视觉 API Key（留空不修改）
            <Input.Password value={secrets.baidu_vision_api_key} onChange={(e) => setSecrets({ ...secrets, baidu_vision_api_key: e.target.value })} placeholder={masked('baidu_vision_api_key_masked') || '尚未配置'} />
          </label>
          <label>百度视觉 Secret Key（留空不修改）
            <Input.Password value={secrets.baidu_vision_secret_key} onChange={(e) => setSecrets({ ...secrets, baidu_vision_secret_key: e.target.value })} placeholder={masked('baidu_vision_secret_key_masked') || '尚未配置'} />
          </label>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'save'} onClick={saveConfig}>保存配置</Button>
          <Button disabled={busy === 'test'} onClick={testServices}><Zap size={15} />测试连通性</Button>
          <Button type="primary" danger   onClick={() => setConfirmClear(true)}>清空视觉密钥</Button>
        </div>
        {testResult && (
          <div className="vision-test-grid single">
            {(['baidu', 'vision_model'] as const).map((key) => {
              const item = testResult[key]
              return (
                <div key={key} className={`vision-test-item ${item.ok ? 'ok' : 'fail'}`}>
                  <strong>{{ baidu: '百度视觉鉴权', vision_model: '视觉模型' }[key]}</strong>
                  <span className={`status-pill ${item.ok ? 'ok' : 'disabled'}`}>{item.ok ? '通过' : '未就绪'}</span>
                  <p className="muted">{item.ok ? `连通正常${'latency_ms' in item && item.latency_ms ? ` · ${item.latency_ms}ms` : ''}` : item.error || '未通过'}</p>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <ServiceMonitor
        stats={stats}
        kpiClass="kpi-5"
        kpis={[
          { label: '总调用', value: stats?.total ?? 0 },
          { label: '成功率', value: stats ? `${stats.success_rate}%` : '-' },
          { label: '平均耗时', value: stats ? `${stats.avg_latency_ms}ms` : '-' },
          { label: '图像识别', value: stats?.detect_count ?? 0 },
          { label: '图文问答', value: stats?.chat_count ?? 0 },
        ]}
        logTitle="最近识别调用"
        logDesc="图像识别、图文问答与视觉服务连通性测试的真实调用记录，最多显示 50 条。"
      />

      {confirmClear && (
        <ConfirmDialog
          title="确认清空视觉密钥"
          body="将清空百度视觉 API Key 与 Secret Key，清空后真实图像识别会停止，需要重新填写。图片存储的 OSS 配置不受影响。"
          confirmText="确认清空"
          onCancel={() => setConfirmClear(false)}
          onConfirm={async () => {
            try {
              await api.saveVisionConfig({ clear_vision_keys: true })
              setSecrets(EMPTY_VISION_SECRETS)
              await load()
              setConfirmClear(false)
              notify('视觉密钥已清空。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '清空失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}

function StorageAdminPage() {
  const [stats, setStats] = useState<VisionStats | null>(null)
  const [form, setForm] = useState(EMPTY_STORAGE_FORM)
  const [secrets, setSecrets] = useState(EMPTY_STORAGE_SECRETS)
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [busy, setBusy] = useState('')
  const [testResult, setTestResult] = useState<StorageTestResult | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  async function load() {
    const next = await api.adminStorageStats()
    setStats(next)
    setForm({
      oss_bucket: String(next.settings.oss_bucket || ''),
      oss_endpoint: String(next.settings.oss_endpoint || ''),
      oss_prefix: String(next.settings.oss_prefix || 'vision'),
      oss_custom_domain: String(next.settings.oss_custom_domain || ''),
    })
  }

  useEffect(() => {
    load().catch((err) => notify(err instanceof Error ? err.message : '图片存储状态加载失败', 'danger'))
  }, [])

  async function saveConfig() {
    setBusy('save')
    try {
      await api.saveStorageConfig({ ...form, ...secrets })
      setSecrets(EMPTY_STORAGE_SECRETS)
      await load()
      notify('图片存储配置已保存到数据库，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function testService() {
    setBusy('test')
    try {
      const result = await api.testStorageService()
      setTestResult(result)
      await load()
      notify(result.ok ? '对象存储连通性测试通过。' : '对象存储尚未就绪，请查看下方测试结果。', result.ok ? 'ok' : 'danger')
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  const capabilities = stats?.capabilities
  const settings = stats?.settings
  const masked = (key: string) => String(settings?.[key] ?? '')

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead
        icon={<HardDrive size={22} />}
        title="图片存储"
        desc="阿里云 OSS 配置保存在数据库，负责智能问答里的图片上传与访问；这里只监测上传调用，视觉识别配置见「视觉识别服务」页。"
        extra={<Button disabled={busy === 'refresh'} onClick={async () => {
          setBusy('refresh')
          try { await load(); notify('已刷新运行状态。') } catch (err) { notify(err instanceof Error ? err.message : '刷新失败', 'danger') } finally { setBusy('') }
        }}><RefreshCw size={15} />刷新</Button>}
      />

      <div className="vision-status-row">
        <span className={`vision-engine-chip ${capabilities?.oss_ready ? 'oss' : ''}`}>
          <i className="vision-engine-dot" />对象存储 OSS · {capabilities?.oss_ready ? '已就绪' : '未配置'}
        </span>
        <span className="vision-engine-chip"><i className="vision-engine-dot" />存储桶：{String(settings?.oss_bucket || '') || '未设置'}</span>
        <span className="vision-engine-chip"><i className="vision-engine-dot" />目录前缀：{String(settings?.oss_prefix || '') || 'vision'}</span>
      </div>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>阿里云 OSS 配置</h2>
            <p className="muted">
              OSS：{settings?.oss_configured ? `已配置 ${masked('oss_access_key_id_masked')}` : '未配置'} ·
              密钥留空表示不修改
            </p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>OSS AccessKey ID（留空不修改）
            <Input.Password value={secrets.oss_access_key_id} onChange={(e) => setSecrets({ ...secrets, oss_access_key_id: e.target.value })} placeholder={masked('oss_access_key_id_masked') || '尚未配置'} />
          </label>
          <label>OSS AccessKey Secret（留空不修改）
            <Input.Password value={secrets.oss_access_key_secret} onChange={(e) => setSecrets({ ...secrets, oss_access_key_secret: e.target.value })} placeholder={masked('oss_access_key_secret_masked') || '尚未配置'} />
          </label>
          <label>Bucket 名称<Input value={form.oss_bucket} onChange={(e) => setForm({ ...form, oss_bucket: e.target.value })} placeholder="如 doccite-vision" /></label>
          <label>Endpoint<Input value={form.oss_endpoint} onChange={(e) => setForm({ ...form, oss_endpoint: e.target.value })} placeholder="oss-cn-shanghai.aliyuncs.com" /></label>
          <label>存储目录前缀<Input value={form.oss_prefix} onChange={(e) => setForm({ ...form, oss_prefix: e.target.value })} placeholder="vision" /></label>
          <label>自定义域名（可选）<Input value={form.oss_custom_domain} onChange={(e) => setForm({ ...form, oss_custom_domain: e.target.value })} placeholder="https://cdn.example.com" /></label>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'save'} onClick={saveConfig}>保存配置</Button>
          <Button disabled={busy === 'test'} onClick={testService}><Zap size={15} />测试连通性</Button>
          <Button type="primary" danger   onClick={() => setConfirmClear(true)}>清空存储密钥</Button>
        </div>
        {testResult && (
          <div className="vision-test-grid single">
            <div className={`vision-test-item ${testResult.oss.ok ? 'ok' : 'fail'}`}>
              <strong>对象存储 OSS</strong>
              <span className={`status-pill ${testResult.oss.ok ? 'ok' : 'disabled'}`}>{testResult.oss.ok ? '通过' : '未就绪'}</span>
              <p className="muted">{testResult.oss.ok ? `写入正常${testResult.oss.latency_ms ? ` · ${testResult.oss.latency_ms}ms` : ''}` : testResult.oss.error || '未通过'}</p>
            </div>
          </div>
        )}
      </section>

      <ServiceMonitor
        stats={stats}
        kpis={[
          { label: '上传次数', value: stats?.total ?? 0 },
          { label: '成功率', value: stats ? `${stats.success_rate}%` : '-' },
          { label: '平均耗时', value: stats ? `${stats.avg_latency_ms}ms` : '-' },
          { label: '失败次数', value: stats?.errors ?? 0 },
        ]}
        logTitle="最近上传记录"
        logDesc="图片上传与对象存储连通性测试的真实调用记录，最多显示 50 条。"
      />

      {confirmClear && (
        <ConfirmDialog
          title="确认清空存储密钥"
          body="将清空阿里云 OSS 的 AccessKey ID 与 AccessKey Secret，清空后图片上传与识别读图都会停止，需要重新填写。视觉识别配置不受影响。"
          confirmText="确认清空"
          onCancel={() => setConfirmClear(false)}
          onConfirm={async () => {
            try {
              await api.saveStorageConfig({ clear_storage_keys: true })
              setSecrets(EMPTY_STORAGE_SECRETS)
              await load()
              setConfirmClear(false)
              notify('存储密钥已清空。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '清空失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}

function KnowledgeAdminPage() {
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [chunks, setChunks] = useState<ChunkItem[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [category, setCategory] = useState('共享资料')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [pendingDelete, setPendingDelete] = useState<DocumentItem | null>(null)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  async function refresh() {
    setDocs(await api.adminDocuments())
  }
  useEffect(() => { refresh().catch((err) => notify(err instanceof Error ? err.message : '文档加载失败', 'danger')) }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const categories = Array.from(new Set(docs.map((doc) => doc.category || '未分类')))
  const visible = docs.filter((doc) => {
    const keyword = query.trim().toLowerCase()
    const hit = !keyword || `${doc.filename} ${doc.owner_email || ''} ${doc.category || ''}`.toLowerCase().includes(keyword)
    return hit && (scope === 'all' || doc.scope === scope) && (categoryFilter === 'all' || (doc.category || '未分类') === categoryFilter)
  })
  const active = docs.find((doc) => doc.id === activeId) || null

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead icon={<BookOpen size={22} />} title="知识库管理" desc="维护共享文档和个人文档，支持按范围、分类和关键词筛选。" />
      <section className="panel admin-card stack">
        <div className="admin-toolbar">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索文件名、所有者或分类" />
          <SearchSelect
            value={scope}
            options={[
              { value: 'all', label: '全部范围' },
              { value: 'shared', label: '共享文档' },
              { value: 'personal', label: '个人文档' },
            ]}
            onChange={setScope}
          />
          <SearchSelect
            value={categoryFilter}
            options={[{ value: 'all', label: '全部分类' }, ...categories.map((item) => ({ value: item, label: item }))]}
            onChange={setCategoryFilter}
          />
          <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="上传分类" />
          <label className="file-pick admin-file">
            上传共享文档
            <input type="file" accept=".md,.txt,.pdf,.markdown" onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              try {
                await api.adminUpload(file, category.trim() || '共享资料')
                await refresh()
                notify(`已上传 ${file.name}`)
              } catch (err) {
                notify(err instanceof Error ? err.message : '上传失败', 'danger')
              }
            }} />
          </label>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>文件名</th>
                <th>范围</th>
                <th>分类</th>
                <th>所有者</th>
                <th>字数</th>
                <th>上传时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && <EmptyRow cols={7} text="没有匹配的文档" />}
              {visible.map((doc) => (
                <tr key={doc.id} className={activeId === doc.id ? 'active' : ''}>
                  <td>{doc.filename}</td>
                  <td><span className={`status-pill ${doc.scope || ''}`}>{SCOPE_LABEL[doc.scope || ''] || doc.scope || '-'}</span></td>
                  <td>{doc.category || '未分类'}</td>
                  <td>{doc.owner_email || '-'}</td>
                  <td>{doc.char_count}</td>
                  <td>{formatTime(doc.created_at)}</td>
                  <td className="admin-actions">
                    <Button onClick={async () => {
                      try {
                        setActiveId(doc.id)
                        setChunks(await api.adminChunks(doc.id))
                        notify(`已打开 ${doc.filename} 的切片。`)
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '切片加载失败', 'danger')
                      }
                    }}>查看切片</Button>
                    <Button onClick={async () => {
                      try {
                        await api.reindex(doc.id)
                        await refresh()
                        notify(`已重建 ${doc.filename} 的索引。`)
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '重建失败', 'danger')
                      }
                    }}>重建索引</Button>
                    <Button type="primary" danger   onClick={() => setPendingDelete(doc)}>删除</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">共 {visible.length} 条，全部文档 {docs.length} 条。</p>
      </section>
      {active && (
        <section className="panel admin-card stack">
          <div className="admin-card-head">
            <div>
              <h2>{active.filename}</h2>
              <p className="muted">{SCOPE_LABEL[active.scope || ''] || active.scope} · {active.category || '未分类'} · {chunks.length} 个切片</p>
            </div>
            <Button onClick={() => { setActiveId(null); setChunks([]); notify('已关闭切片预览。') }}>关闭预览</Button>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>序号</th><th>切片内容</th></tr></thead>
              <tbody>
                {chunks.length === 0 && <EmptyRow cols={2} text="暂无切片" />}
                {chunks.map((chunk) => (
                  <tr key={chunk.id}>
                    <td>#{chunk.chunk_index + 1}</td>
                    <td className="admin-chunk">{chunk.content}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {pendingDelete && (
        <ConfirmDialog
          title="确认删除文档"
          body={`删除后不可恢复：${pendingDelete.filename}`}
          confirmText="确认删除"
          onCancel={() => { setPendingDelete(null); notify('已取消删除。') }}
          onConfirm={async () => {
            try {
              await api.adminDeleteDocument(pendingDelete.id)
              if (activeId === pendingDelete.id) { setActiveId(null); setChunks([]) }
              setPendingDelete(null)
              await refresh()
              notify('文档已删除。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '删除失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}

function UsersPage() {
  const [users, setUsers] = useState<UserInfo[]>([])
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [createOpen, setCreateOpen] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [creating, setCreating] = useState(false)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  async function refresh() {
    setUsers(await api.adminUsers())
    setRoles(await api.adminRoles())
  }
  useEffect(() => { refresh().catch((err) => notify(err instanceof Error ? err.message : '用户加载失败', 'danger')) }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const roleOptions = roles.length ? roles : [
    { id: 1, code: 'user', name: '普通用户', description: '', builtin: true, permissions: [] },
    { id: 2, code: 'editor', name: '知识编辑', description: '', builtin: true, permissions: [] },
    { id: 3, code: 'admin', name: '管理员', description: '', builtin: true, permissions: [] },
  ]
  const visible = users.filter((user) => {
    const keyword = query.trim().toLowerCase()
    const label = `${user.username || ''} ${user.email || ''} ${user.phone || ''}`.toLowerCase()
    const hit = !keyword || label.includes(keyword)
    return hit && (roleFilter === 'all' || user.role === roleFilter) && (statusFilter === 'all' || user.status === statusFilter)
  })

  async function submitCreate() {
    if (creating) return
    setCreating(true)
    try {
      const created = await api.createUser(newEmail.trim(), newPassword)
      await refresh()
      notify(`已创建账号 ${created.username || created.email || created.phone}（初始角色：普通用户）。`)
      setCreateOpen(false)
      setNewEmail('')
      setNewPassword('')
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建失败', 'danger')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead icon={<Users size={22} />} title="用户管理" desc="按邮箱、角色和状态筛选用户，并调整角色或启用状态。" extra={<Button type="primary" onClick={() => setCreateOpen(true)}><UserPlus size={15} />新增用户</Button>} />
      <section className="panel admin-card stack">
        <div className="admin-toolbar">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索用户名 / 邮箱 / 手机号" />
          <SearchSelect
            value={roleFilter}
            options={[{ value: 'all', label: '全部角色' }, ...roleOptions.map((role) => ({ value: role.code, label: role.name }))]}
            onChange={setRoleFilter}
          />
          <SearchSelect
            value={statusFilter}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'active', label: '正常' },
              { value: 'disabled', label: '停用' },
            ]}
            onChange={setStatusFilter}
          />
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>账号</th>
                <th>角色</th>
                <th>状态</th>
                <th>调整角色</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && <EmptyRow cols={6} text="没有匹配的用户" />}
              {visible.map((user) => (
                <tr key={user.id}>
                  <td>{user.id}</td>
                  <td>
                    <div>{user.username || user.email || user.phone || `用户 ${user.id}`}</div>
                    {(user.phone || (user.username && user.email)) && (
                      <div className="muted">{[user.phone ? `手机 ${user.phone}` : '', user.username && user.email ? user.email : ''].filter(Boolean).join(' · ')}</div>
                    )}
                  </td>
                  <td><span className="status-pill">{roleOptions.find((role) => role.code === user.role)?.name || user.role}</span></td>
                  <td><span className={`status-pill ${user.status}`}>{STATUS_LABEL[user.status] || user.status}</span></td>
                  <td>
                    <SearchSelect
                      value={user.role}
                      options={roleOptions.map((role) => ({ value: role.code, label: role.name }))}
                      onChange={async (nextRole) => {
                        try {
                          await api.updateUser(user.id, { role: nextRole })
                          await refresh()
                          notify(`已将 ${user.username || user.email || user.phone} 的角色更新为 ${roleOptions.find((role) => role.code === nextRole)?.name || nextRole}。`)
                        } catch (err) {
                          notify(err instanceof Error ? err.message : '更新失败', 'danger')
                        }
                      }}
                    />
                  </td>
                  <td className="admin-actions">
                    <Button type={user.status === 'active' ? 'primary' : 'default'} danger={user.status === 'active'} onClick={async () => {
                      try {
                        const next = user.status === 'active' ? 'disabled' : 'active'
                        await api.updateUser(user.id, { status: next })
                        await refresh()
                        notify(next === 'disabled' ? `已停用 ${user.username || user.email || user.phone}。` : `已启用 ${user.username || user.email || user.phone}。`)
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '更新失败', 'danger')
                      }
                    }}>{user.status === 'active' ? '停用' : '启用'}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">共 {visible.length} 人，全部用户 {users.length} 人。</p>
      </section>
      {createOpen && (
        <Modal
          open
          title="新增用户"
          footer={null}
          onCancel={() => { if (!creating) setCreateOpen(false) }}
          width={440}
        >
          <div className="stack">
            <p className="muted">自助注册默认关闭，由管理员在这里开通账号；新账号初始角色为普通用户，创建后可在列表调整角色。</p>
            <label>邮箱<Input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="name@company.com" /></label>
            <label>初始密码<Input.Password value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="至少 6 位" /></label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button disabled={creating} onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="primary" disabled={creating || !newEmail.trim() || newPassword.length < 6} onClick={() => void submitCreate()}>
                {creating ? '创建中...' : '创建账号'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function RolesPage() {
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [permissions, setPermissions] = useState<PermissionItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [code, setCode] = useState('reviewer')
  const [name, setName] = useState('审核员')
  const [description, setDescription] = useState('可查看后台运营记录')
  const [checked, setChecked] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [pendingDelete, setPendingDelete] = useState<RoleItem | null>(null)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  const selected = roles.find((item) => item.id === selectedId) || null
  const groups = permissions.reduce<Record<string, PermissionItem[]>>((acc, item) => {
    acc[item.group_name] = acc[item.group_name] || []
    acc[item.group_name].push(item)
    return acc
  }, {})
  const visible = roles.filter((role) => {
    const keyword = query.trim().toLowerCase()
    const hit = !keyword || `${role.name} ${role.code} ${role.description}`.toLowerCase().includes(keyword)
    const typeOk = typeFilter === 'all' || (typeFilter === 'builtin' ? role.builtin : !role.builtin)
    return hit && typeOk
  })

  async function refresh(keepId = selectedId) {
    const [roleList, permList] = await Promise.all([api.adminRoles(), api.adminPermissions()])
    setRoles(roleList)
    setPermissions(permList)
    const current = roleList.find((item) => item.id === keepId) || roleList[0]
    if (current) loadRole(current)
  }

  function loadRole(role: RoleItem) {
    setSelectedId(role.id)
    setCode(role.code)
    setName(role.name)
    setDescription(role.description)
    setChecked(role.permissions)
  }

  useEffect(() => { refresh(null).catch((err) => notify(err instanceof Error ? err.message : '角色加载失败', 'danger')) }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  function toggle(codeValue: string) {
    setChecked((prev) => prev.includes(codeValue) ? prev.filter((item) => item !== codeValue) : [...prev, codeValue])
  }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead
        icon={<ShieldCheck size={22} />}
        title="角色与权限"
        desc="用表格查看角色，再配置对应权限。"
        extra={<Button type="primary"  onClick={() => {
          setSelectedId(null)
          setCode('reviewer')
          setName('审核员')
          setDescription('自定义角色')
          setChecked(['portal.home', 'admin.overview', 'admin.ops'])
          notify('已进入新建角色，填写后保存即可。')
        }}>新建角色</Button>}
      />
      <section className="panel admin-card stack">
        <div className="admin-toolbar">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索角色名称、编码或说明" />
          <SearchSelect
            value={typeFilter}
            options={[
              { value: 'all', label: '全部类型' },
              { value: 'builtin', label: '内置角色' },
              { value: 'custom', label: '自定义角色' },
            ]}
            onChange={setTypeFilter}
          />
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>角色名称</th>
                <th>编码</th>
                <th>类型</th>
                <th>权限数</th>
                <th>说明</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && <EmptyRow cols={6} text="没有匹配的角色" />}
              {visible.map((role) => (
                <tr key={role.id} className={selectedId === role.id ? 'active' : ''}>
                  <td>{role.name}</td>
                  <td><code>{role.code}</code></td>
                  <td><span className={`status-pill ${role.builtin ? 'cloud' : 'custom'}`}>{role.builtin ? '内置' : '自定义'}</span></td>
                  <td>{role.code === 'admin' ? permissions.length || role.permissions.length : role.permissions.length}</td>
                  <td>{role.description || '-'}</td>
                  <td className="admin-actions">
                    <Button onClick={() => { loadRole(role); notify(`正在配置 ${role.name}。`) }}>配置权限</Button>
                    {!role.builtin && <Button type="primary" danger   onClick={() => setPendingDelete(role)}>删除</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>{selected ? `配置角色：${selected.name}` : '新建角色'}</h2>
            <p className="muted">{selected?.code === 'admin' ? '管理员默认拥有全部权限。' : '勾选权限后保存。'}</p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>编码<Input value={code} disabled={Boolean(selected?.builtin)} onChange={(e) => setCode(e.target.value)} /></label>
          <label>名称<Input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>说明<Input value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>分组</th>
                <th>权限</th>
                <th>权限码</th>
                <th>授权</th>
              </tr>
            </thead>
            <tbody>
              {permissions.length === 0 && <EmptyRow cols={4} text="暂无权限定义" />}
              {Object.entries(groups).flatMap(([group, items]) => items.map((item) => (
                <tr key={item.code}>
                  <td>{group}</td>
                  <td>{item.name}</td>
                  <td><code>{item.code}</code></td>
                  <td>
                    <Checkbox
                      className="admin-check"
                      checked={selected?.code === 'admin' || checked.includes(item.code)}
                      disabled={selected?.code === 'admin'}
                      onChange={() => toggle(item.code)}
                    >
                      {selected?.code === 'admin' || checked.includes(item.code) ? '已授权' : '未授权'}
                    </Checkbox>
                  </td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  onClick={async () => {
            try {
              const payload = { code, name, description, permissions: selected?.code === 'admin' ? permissions.map((item) => item.code) : checked }
              const saved = selected ? await api.updateRole(selected.id, payload) : await api.createRole(payload)
              notify(selected ? '角色权限已更新。' : '新角色已创建。')
              await refresh(saved.id)
            } catch (err) {
              notify(err instanceof Error ? err.message : '保存失败', 'danger')
            }
          }}>保存角色</Button>
        </div>
      </section>

      {pendingDelete && (
        <ConfirmDialog
          title="确认删除角色"
          body={`删除后，使用该角色的用户需要重新分配。角色：${pendingDelete.name}`}
          confirmText="确认删除"
          onCancel={() => { setPendingDelete(null); notify('已取消删除。') }}
          onConfirm={async () => {
            try {
              await api.deleteRole(pendingDelete.id)
              setPendingDelete(null)
              notify('角色已删除。')
              await refresh(null)
            } catch (err) {
              notify(err instanceof Error ? err.message : '删除失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}

function AuditPage() {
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
              <thead><tr><th>ID</th><th>用户</th><th>标题</th><th>创建时间</th></tr></thead>
              <tbody>
                {visibleConversations.length === 0 && <EmptyRow cols={4} text="没有匹配的会话" />}
                {visibleConversations.map((item) => (
                  <tr key={item.id}>
                    <td>{item.id}</td>
                    <td>{item.email}</td>
                    <td>{item.title}</td>
                    <td>{formatTime(item.created_at)}</td>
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
                label: `#${item.id} [${item.status}] ${(item.goal || '').slice(0, 46)}`,
                text: `#${item.id} ${item.status} ${item.goal || ''}`,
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
        <p className="muted">
          {tab === 'conversations' ? `共 ${visibleConversations.length} 条会话` : tab === 'usage' ? `共 ${visibleUsage.length} 条调用` : tab === 'runs' ? `共 ${runs.length} 条助手任务` : `共 ${actionTotal} 条助手操作记录（全部用户）`}
        </p>
      </section>
    </div>
  )
}

function OpsPage() {
  const [runs, setRuns] = useState<AgentRun[]>([])
  const [badCases, setBadCases] = useState<BadCase[]>([])
  const [feedback, setFeedback] = useState<FeedbackItem[]>([])
  useEffect(() => {
    api.adminAgentRuns().then(setRuns).catch(() => undefined)
    api.adminBadCases().then(setBadCases).catch(() => undefined)
    api.adminFeedback().then(setFeedback).catch(() => undefined)
  }, [])
  return (
    <div className="admin-page">
      <PageHead icon={<Activity size={22} />} title="智能助手 / 坏例 / 反馈" desc="查看助手执行记录、坏例和问答反馈。" />
      <section className="panel admin-card stack">
        <h2>智能助手记录</h2>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>状态</th><th>目标</th></tr></thead>
            <tbody>
              {runs.length === 0 && <EmptyRow cols={2} text="暂无记录" />}
              {runs.map((item) => <tr key={item.id}><td>{item.status}</td><td>{item.goal}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel admin-card stack">
        <h2>坏例</h2>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>类型</th><th>问题</th><th>备注</th></tr></thead>
            <tbody>
              {badCases.length === 0 && <EmptyRow cols={3} text="暂无坏例" />}
              {badCases.map((item) => <tr key={item.id}><td>{item.kind}</td><td>{item.question}</td><td>{item.note}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel admin-card stack">
        <h2>问答反馈</h2>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>评价</th><th>问题</th></tr></thead>
            <tbody>
              {feedback.length === 0 && <EmptyRow cols={2} text="暂无反馈" />}
              {feedback.map((item) => <tr key={item.id}><td>{item.rating}</td><td>{item.question}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

function AnnouncePage() {
  const [items, setItems] = useState<Announcement[]>([])
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [toast, setToast] = useState('')
  async function refresh() { setItems(await api.adminAnnouncements()) }
  useEffect(() => { refresh().catch(() => undefined) }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])
  return (
    <div className="admin-page">
      <Toast text={toast} tone="ok" />
      <PageHead icon={<Megaphone size={22} />} title="公告" desc="发布前台可见的公告。" />
      <section className="panel admin-card stack">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="标题" />
        <Input.TextArea value={content} onChange={(e) => setContent(e.target.value)} placeholder="内容" />
        <Button type="primary" onClick={async () => {
          await api.createAnnouncement({ title, content, published: true })
          setTitle('')
          setContent('')
          await refresh()
          setToast('公告已发布。')
        }}>发布公告</Button>
      </section>
      <section className="panel admin-card">
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>标题</th><th>内容</th></tr></thead>
            <tbody>
              {items.length === 0 && <EmptyRow cols={2} text="暂无公告" />}
              {items.map((item) => <tr key={item.id}><td>{item.title}</td><td>{item.content}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

export function AdminApp({ user }: { user: UserInfo }) {
  const path = useLocation().pathname
  if (path.startsWith('/admin/logs/screen')) {
    return can(user, 'admin.ops') ? <LogScreen /> : <AdminShell user={user}><Denied code="admin.ops" /></AdminShell>
  }
  let page: ReactNode = <Denied code="admin.overview" />
  if (path.startsWith('/admin/settings')) page = can(user, 'admin.settings') ? <SettingsPage /> : <Denied code="admin.settings" />
  else if (path.startsWith('/admin/categories')) page = can(user, 'admin.settings') ? <CategoriesPage /> : <Denied code="admin.settings" />
  else if (path.startsWith('/admin/vision')) page = can(user, 'admin.vision') ? <VisionAdminPage /> : <Denied code="admin.vision" />
  else if (path.startsWith('/admin/storage')) page = can(user, 'admin.storage') ? <StorageAdminPage /> : <Denied code="admin.storage" />
  else if (path.startsWith('/admin/knowledge')) page = can(user, 'admin.knowledge') ? <KnowledgeAdminPage /> : <Denied code="admin.knowledge" />
  else if (path.startsWith('/admin/users')) page = can(user, 'admin.users') ? <UsersPage /> : <Denied code="admin.users" />
  else if (path.startsWith('/admin/roles')) page = can(user, 'admin.roles') ? <RolesPage /> : <Denied code="admin.roles" />
  else if (path.startsWith('/admin/audit')) page = can(user, 'admin.audit') ? <AuditPage /> : <Denied code="admin.audit" />
  else if (path.startsWith('/admin/ops')) page = can(user, 'admin.ops') ? <OpsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/admin/automations')) page = can(user, 'admin.ops') ? <AutomationsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/admin/logs')) page = can(user, 'admin.ops') ? <LogsPage /> : <Denied code="admin.ops" />
  else if (path.startsWith('/admin/announce')) page = can(user, 'admin.announce') ? <AnnouncePage /> : <Denied code="admin.announce" />
  else if (can(user, 'admin.overview')) page = <OverviewPage />
  else if (can(user, 'admin.knowledge')) page = <KnowledgeAdminPage />
  else if (can(user, 'admin.ops')) page = <OpsPage />
  else if (can(user, 'admin.vision')) page = <VisionAdminPage />
  else if (can(user, 'admin.storage')) page = <StorageAdminPage />
  return <AdminShell user={user}>{page}</AdminShell>
}
