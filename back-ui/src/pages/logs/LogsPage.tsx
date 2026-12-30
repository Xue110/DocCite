import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Checkbox, Input, Modal, message } from 'antd'
import { Bug, Copy, FileText, Monitor, RefreshCw, ScrollText, Search } from 'lucide-react'
import { api, type RawLogFile, type SystemLogItem, type SystemLogResult, type SystemLogSummary } from '@shared/api'
import { SearchSelect } from '@shared/components/SearchSelect'
import { EmptyRow, PageHead, Toast } from '@/components/Parts'

const LEVEL_LABEL: Record<string, string> = { error: '错误', warning: '警告', info: '信息' }
const DAY_OPTIONS = [
  { value: 1, label: '近 1 天' },
  { value: 3, label: '近 3 天' },
  { value: 7, label: '近 7 天' },
  { value: 30, label: '近 30 天' },
  { value: 0, label: '全部时间' },
]
const PAGE_SIZE = 50

function formatTime(value?: string) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.replace('T', ' ').slice(0, 19)
  return date.toLocaleString('zh-CN', { hour12: false })
}

function formatBytes(size = 0) {
  if (!size) return '0 B'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(2)} MB`
}

function levelLabel(level: string) {
  return LEVEL_LABEL[level] || level
}

export function LogsPage() {
  const navigate = useNavigate()
  const [data, setData] = useState<SystemLogResult | null>(null)
  const [summary, setSummary] = useState<SystemLogSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [level, setLevel] = useState('')
  const [category, setCategory] = useState('')
  const [days, setDays] = useState(7)
  const [keywordDraft, setKeywordDraft] = useState('')
  const [keyword, setKeyword] = useState('')
  const [requestDraft, setRequestDraft] = useState('')
  const [requestId, setRequestId] = useState('')
  const [offset, setOffset] = useState(0)
  const [auto, setAuto] = useState(false)
  const [detail, setDetail] = useState<SystemLogItem | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [rawOpen, setRawOpen] = useState(false)
  const [raw, setRaw] = useState<RawLogFile | null>(null)
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')

  const notify = useCallback((text: string, nextTone: 'ok' | 'danger' = 'ok') => {
    setTone(nextTone)
    setToast(text)
    window.setTimeout(() => setToast(''), 2600)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [logs, overview] = await Promise.all([
        api.adminLogs({ level, category, keyword, request_id: requestId, days, limit: PAGE_SIZE, offset }),
        api.adminLogSummary(1),
      ])
      setData(logs)
      setSummary(overview)
    } catch (err) {
      notify(err instanceof Error ? err.message : '日志加载失败', 'danger')
    } finally {
      setLoading(false)
    }
  }, [level, category, keyword, requestId, days, offset, notify])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!auto) return
    const timer = window.setInterval(() => { void load() }, 5000)
    return () => window.clearInterval(timer)
  }, [auto, load])

  function applySearch() {
    setOffset(0)
    setKeyword(keywordDraft.trim())
    setRequestId(requestDraft.trim())
  }

  function resetFilters() {
    setLevel('')
    setCategory('')
    setDays(7)
    setKeywordDraft('')
    setKeyword('')
    setRequestDraft('')
    setRequestId('')
    setOffset(0)
  }

  async function openDetail(id: number) {
    setDetailLoading(true)
    try {
      setDetail(await api.adminLogDetail(id))
    } catch (err) {
      notify(err instanceof Error ? err.message : '日志详情加载失败', 'danger')
    } finally {
      setDetailLoading(false)
    }
  }

  async function openRaw() {
    try {
      setRaw(await api.adminRawLogs(300))
      setRawOpen(true)
    } catch (err) {
      notify(err instanceof Error ? err.message : '原始日志读取失败', 'danger')
    }
  }

  async function copyRequestId(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      message.success(`已复制排查编号 ${text}`)
    } catch {
      message.warning('复制失败，请手动选择文本复制')
    }
  }

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const categories = data?.filters.categories ?? []
  const totals = summary?.totals
  const fileInfo = summary?.log_file

  return (
    <div className="admin-page log-page">
      <Toast text={toast} tone={tone} />
      <PageHead
        icon={<ScrollText size={22} />}
        title="系统日志"
        desc="集中查看接口报错、模型调用失败与业务异常：问题是什么、在哪出错、怎么处理，并可直接打开大屏实时监控。"
        extra={(
          <div className="row log-head-actions">
            <Button onClick={() => void load()} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'spin' : ''} />刷新
            </Button>
            <Button onClick={() => void openRaw()}><FileText size={15} />原始日志文件</Button>
            <Button type="primary" onClick={() => navigate('/logs/screen')}><Monitor size={15} />大屏显示</Button>
          </div>
        )}
      />

      <section className="log-kpi-grid">
        <div className="log-kpi error">
          <span className="log-kpi-label"><Bug size={14} />近 24 小时错误</span>
          <strong>{totals?.error ?? 0}</strong>
          <em>今日错误 {summary?.today.error ?? 0} 条{summary?.last_error_at ? ` · 最近 ${formatTime(summary.last_error_at)}` : ''}</em>
        </div>
        <div className="log-kpi warning">
          <span className="log-kpi-label">近 24 小时警告</span>
          <strong>{totals?.warning ?? 0}</strong>
          <em>今日警告 {summary?.today.warning ?? 0} 条</em>
        </div>
        <div className="log-kpi info">
          <span className="log-kpi-label">近 24 小时总记录</span>
          <strong>{totals?.total ?? 0}</strong>
          <em>今日共 {summary?.today.total ?? 0} 条</em>
        </div>
        <div className="log-kpi file">
          <span className="log-kpi-label">日志文件</span>
          <strong>{formatBytes(fileInfo?.size ?? 0)}</strong>
          <em title={fileInfo?.path}>{fileInfo?.exists ? `最近写入 ${formatTime(fileInfo.updated_at)}` : '尚未生成日志文件'}</em>
        </div>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-toolbar log-toolbar">
          <Input
            value={keywordDraft}
            onChange={(e) => setKeywordDraft(e.target.value)}
            onPressEnter={applySearch}
            placeholder="搜索问题描述 / 报错内容 / 路径 / 出错位置"
            allowClear
          />
          <SearchSelect
            value={level || 'all'}
            options={[{ value: 'all', label: '全部级别' }, ...(data?.filters.levels ?? []).map((item) => ({ value: item.value, label: item.label }))]}
            onChange={(value) => { setOffset(0); setLevel(value === 'all' ? '' : String(value)) }}
          />
          <SearchSelect
            value={category || 'all'}
            options={[{ value: 'all', label: '全部分类' }, ...categories.map((item) => ({ value: item.value, label: item.label }))]}
            onChange={(value) => { setOffset(0); setCategory(value === 'all' ? '' : String(value)) }}
          />
          <SearchSelect
            value={days}
            options={DAY_OPTIONS}
            onChange={(value) => { setOffset(0); setDays(Number(value) || 0) }}
          />
          <Input
            value={requestDraft}
            onChange={(e) => setRequestDraft(e.target.value)}
            onPressEnter={applySearch}
            placeholder="按排查编号精确查"
            allowClear
          />
        </div>
        <div className="log-toolbar-foot">
          <div className="row">
            <Button type="primary" onClick={applySearch}><Search size={15} />查询</Button>
            <Button onClick={resetFilters}>重置</Button>
          </div>
          <div className="row">
            <Checkbox checked={auto} onChange={(e) => setAuto(e.target.checked)}>每 5 秒自动刷新</Checkbox>
            <span className="muted">共 {total} 条日志 · 第 {Math.floor(offset / PAGE_SIZE) + 1} / {Math.max(1, Math.ceil(total / PAGE_SIZE))} 页{loading ? ' · 加载中…' : ''}</span>
            <Button disabled={loading || offset <= 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>上一页</Button>
            <Button disabled={loading || offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>下一页</Button>
          </div>
        </div>

        <div className="admin-table-wrap">
          <table className="admin-table log-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>级别</th>
                <th>分类</th>
                <th>问题描述</th>
                <th>请求</th>
                <th>状态码</th>
                <th>耗时</th>
                <th>排查编号</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && <EmptyRow cols={9} text={loading ? '正在加载日志…' : '暂无符合条件的日志，说明系统运行正常'} />}
              {items.map((item) => (
                <tr key={item.id} className="log-row" onClick={() => void openDetail(item.id)}>
                  <td className="log-time">{formatTime(item.created_at)}</td>
                  <td><span className={`log-badge ${item.level}`}>{levelLabel(item.level)}</span></td>
                  <td>{item.category_label}</td>
                  <td className="log-summary">
                    <strong>{item.summary || '未知问题'}</strong>
                    {item.location && <em>出错位置 {item.location}</em>}
                  </td>
                  <td className="log-path">{item.method ? `${item.method} ${item.path}` : (item.path || '-')}</td>
                  <td>{item.status_code ?? '-'}</td>
                  <td>{item.latency_ms !== null && item.latency_ms !== undefined ? `${item.latency_ms} ms` : '-'}</td>
                  <td>
                    {item.request_id ? (
                      <code className="log-rid" title={item.request_id}>{item.request_id}</code>
                    ) : '-'}
                  </td>
                  <td>
                    <Button size="small" onClick={(e) => { e.stopPropagation(); void openDetail(item.id) }}>详情</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Modal
        open={!!detail || detailLoading}
        title="日志详情"
        footer={null}
        width={820}
        onCancel={() => setDetail(null)}
      >
        {detailLoading && !detail && <p className="muted">正在加载日志详情…</p>}
        {detail && (
          <div className="log-detail">
            <div className="log-detail-top">
              <span className={`log-badge ${detail.level}`}>{levelLabel(detail.level)}</span>
              <span className="status-pill">{detail.category_label}</span>
              <span className="muted">{formatTime(detail.created_at)}</span>
              {detail.request_id && (
                <Button size="small" onClick={() => void copyRequestId(detail.request_id)}>
                  <Copy size={13} />复制编号 {detail.request_id}
                </Button>
              )}
            </div>
            <h3 className="log-detail-title">{detail.summary || '未知问题'}</h3>
            <div className="log-detail-meta">
              <div><span>请求</span><code>{detail.method ? `${detail.method} ${detail.path}` : (detail.path || '-')}</code></div>
              <div><span>状态码</span><strong>{detail.status_code ?? '-'}</strong></div>
              <div><span>耗时</span><strong>{detail.latency_ms !== null && detail.latency_ms !== undefined ? `${detail.latency_ms} ms` : '-'}</strong></div>
              <div><span>客户端</span><strong>{detail.client_ip || '-'}</strong></div>
              <div><span>出错位置</span><strong>{detail.location || '-'}</strong></div>
              <div><span>排查编号</span><strong>{detail.request_id || '-'}</strong></div>
            </div>
            <div className="log-detail-block">
              <h4>问题原因</h4>
              <pre className="log-detail-pre">{detail.detail || detail.summary || '无更多说明'}</pre>
            </div>
            {detail.hint && (
              <div className="log-detail-block hint">
                <h4>处理建议</h4>
                <p>{detail.hint}</p>
              </div>
            )}
            <div className="log-detail-block">
              <h4>完整堆栈（仅后台可见，已写入日志文件）</h4>
              <pre className="log-stack">{detail.stack || '该日志类型没有堆栈信息'}</pre>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={rawOpen}
        title="后端原始日志文件"
        footer={null}
        width={900}
        onCancel={() => setRawOpen(false)}
      >
        {raw && (
          <div className="stack">
            <p className="muted">
              文件：<code>{raw.path}</code> · {raw.exists ? `${formatBytes(raw.size)} · 最近写入 ${formatTime(raw.updated_at)}` : '文件不存在'}
            </p>
            <pre className="log-stack log-raw">{raw.lines.length ? raw.lines.join('') : '（暂无日志内容）'}</pre>
          </div>
        )}
      </Modal>
    </div>
  )
}
