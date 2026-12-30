import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { EChartsOption } from 'echarts'
import { Button, Segmented } from 'antd'
import { Activity, ArrowLeft, Clock3, Monitor, Radio, RefreshCw, Siren } from 'lucide-react'
import { Chart } from '@shared/components/Chart'
import { api, type SystemLogItem, type SystemLogSummary } from '@shared/api'

const LEVEL_LABEL: Record<string, string> = { error: '错误', warning: '警告', info: '信息' }

function formatTime(value?: string) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.replace('T', ' ').slice(0, 19)
  return date.toLocaleString('zh-CN', { hour12: false })
}

function formatClock(date: Date) {
  const week = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()]
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')} 星期${week}`
}

function formatBytes(size = 0) {
  if (!size) return '0 B'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(2)} MB`
}

const AXIS_LABEL = { color: '#8791b8', fontSize: 11 }
const SPLIT_LINE = { lineStyle: { color: 'rgba(139, 147, 184, 0.16)' } }
const TOOLTIP = {
  backgroundColor: 'rgba(13, 17, 38, 0.94)',
  borderColor: 'rgba(120, 140, 255, 0.35)',
  borderWidth: 1,
  padding: [8, 12] as [number, number],
  textStyle: { color: '#eef1ff', fontSize: 12 },
}
export function LogScreen() {
  const navigate = useNavigate()
  const [days, setDays] = useState(1)
  const [summary, setSummary] = useState<SystemLogSummary | null>(null)
  const [clock, setClock] = useState(() => new Date())
  const [loading, setLoading] = useState(false)
  const [lastUpdated, setLastUpdated] = useState('')
  const [now, setNow] = useState(() => new Date())

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setSummary(await api.adminLogSummary(days))
      setLastUpdated(formatTime(new Date().toISOString()))
    } catch {
      // 大屏自动重试，不打断展示；下一次轮询会补上
    } finally {
      setLoading(false)
    }
  }, [days])

  useEffect(() => {
    void load()
    const poll = window.setInterval(() => { void load() }, 5000)
    return () => window.clearInterval(poll)
  }, [load])

  useEffect(() => {
    const timer = window.setInterval(() => { setClock(new Date()); setNow(new Date()) }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  const trendOption = useMemo<EChartsOption>(() => {
    const points = summary?.trend ?? []
    return {
      backgroundColor: 'transparent',
      color: ['#ff5d7a', '#ffb454', '#5ec8ff'],
      tooltip: { ...TOOLTIP, trigger: 'axis' },
      legend: { data: ['错误', '警告', '信息'], right: 8, top: 0, textStyle: { color: '#a7b0d4', fontSize: 11 }, itemWidth: 10, itemHeight: 8 },
      grid: { left: 36, right: 16, top: 34, bottom: 24 },
      xAxis: {
        type: 'category',
        data: points.map((item) => item.label),
        axisLabel: { ...AXIS_LABEL, interval: days > 1 ? 0 : 2 },
        axisLine: { lineStyle: { color: 'rgba(139,147,184,0.28)' } },
        axisTick: { show: false },
      },
      yAxis: { type: 'value', minInterval: 1, axisLabel: AXIS_LABEL, splitLine: SPLIT_LINE },
      series: [
        {
          name: '错误', type: 'line', smooth: true, symbol: 'circle', symbolSize: 5,
          data: points.map((item) => item.error),
          lineStyle: { width: 2, color: '#ff5d7a' },
          itemStyle: { color: '#ff5d7a' },
          areaStyle: { color: 'rgba(255, 93, 122, 0.22)' },
        },
        {
          name: '警告', type: 'line', smooth: true, symbol: 'circle', symbolSize: 4,
          data: points.map((item) => item.warning),
          lineStyle: { width: 1.6, color: '#ffb454' },
          itemStyle: { color: '#ffb454' },
          areaStyle: { color: 'rgba(255, 180, 84, 0.12)' },
        },
        {
          name: '信息', type: 'line', smooth: true, symbol: 'none',
          data: points.map((item) => item.info),
          lineStyle: { width: 1.4, color: '#5ec8ff', type: 'dashed' },
          itemStyle: { color: '#5ec8ff' },
        },
      ],
    }
  }, [summary, days])

  const categoryOption = useMemo<EChartsOption>(() => {
    const rows = [...(summary?.categories ?? [])].sort((a, b) => b.value - a.value)
    // 只展示占比靠前的分类，其余合并为「其他」，保证每个扇区都能带出数据标签
    const top = rows.slice(0, 6)
    const restTotal = rows.slice(6).reduce((sum, item) => sum + item.value, 0)
    const data = restTotal > 0 ? [...top, { name: '其他', value: restTotal }] : top
    const hasData = data.some((item) => item.value > 0)
    return {
      backgroundColor: 'transparent',
      color: ['#6b7bff', '#ff5d7a', '#ffb454', '#3fd6a8', '#5ec8ff', '#b58cff', '#8a94b8'],
      tooltip: hasData ? { ...TOOLTIP, trigger: 'item', formatter: '{b}<br/>{c} 条（{d}%）' } : { show: false },
      series: [
        {
          type: 'pie',
          radius: ['42%', '66%'],
          center: ['50%', '50%'],
          minAngle: 4,
          avoidLabelOverlap: true,
          itemStyle: { borderColor: '#0f1430', borderWidth: 2, borderRadius: 4 },
          // 关闭重叠隐藏，确保每个扇区都展示数据标签
          labelLayout: { hideOverlap: false },
          label: {
            show: hasData,
            position: 'outer',
            alignTo: 'labelLine',
            bleedMargin: 4,
            color: '#e2e7ff',
            fontSize: 11,
            lineHeight: 15,
            formatter: '{b}\n{c} 条 · {d}%',
          },
          labelLine: {
            show: hasData,
            length: 10,
            length2: 10,
            smooth: 0.2,
            lineStyle: { color: 'rgba(167,176,212,0.5)', width: 1 },
          },
          data: hasData ? data : [{ name: '暂无日志', value: 1 }],
        },
      ],
    }
  }, [summary])

  const totals = summary?.totals ?? { total: 0, error: 0, warning: 0, info: 0 }
  const today = summary?.today ?? { total: 0, error: 0, warning: 0 }
  const recent: SystemLogItem[] = summary?.recent ?? []
  const maxPathCount = Math.max(1, ...(summary?.top_paths ?? []).map((item) => item.count))
  const daysLabel = days <= 1 ? '24 小时' : `${days} 天`

  return (
    <div className="log-screen">
      <header className="log-screen-head">
        <div className="log-screen-brand">
          <span className="log-screen-logo"><Monitor size={22} /></span>
          <div>
            <h1>DocCite 系统日志监控大屏</h1>
            <p><span className={`log-live-dot ${loading ? 'busy' : ''}`} />实时采集中 · 每 5 秒自动刷新 · 最近刷新 {lastUpdated || '-'}</p>
          </div>
        </div>
        <div className="log-screen-clock"><Clock3 size={16} />{formatClock(clock)}</div>
        <div className="log-screen-actions">
          <Segmented
            className="log-screen-seg"
            value={days}
            onChange={(value) => setDays(Number(value) || 1)}
            options={[{ value: 1, label: '近 24 小时' }, { value: 7, label: '近 7 天' }, { value: 30, label: '近 30 天' }]}
          />
          <Button onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''} />刷新</Button>
          <Button onClick={() => navigate('/')}><ArrowLeft size={15} />返回首页</Button>
        </div>
      </header>

      <section className="log-screen-kpis">
        <div className="screen-kpi error">
          <span><Siren size={15} />近 {daysLabel}错误</span>
          <strong>{totals.error}</strong>
          <em>今日错误 {today.error} 条</em>
        </div>
        <div className="screen-kpi warning">
          <span>近 {daysLabel}警告</span>
          <strong>{totals.warning}</strong>
          <em>今日警告 {today.warning} 条</em>
        </div>
        <div className="screen-kpi info">
          <span><Activity size={15} />近 {daysLabel}日志总量</span>
          <strong>{totals.total}</strong>
          <em>今日共 {today.total} 条</em>
        </div>
        <div className="screen-kpi file">
          <span>日志文件大小</span>
          <strong>{formatBytes(summary?.log_file.size ?? 0)}</strong>
          <em>{summary?.log_file.exists ? `最近写入 ${formatTime(summary?.log_file.updated_at)}` : '尚未生成日志文件'}</em>
        </div>
        <div className="screen-kpi last">
          <span>最近一次错误</span>
          <strong className="small">{summary?.last_error_at ? formatTime(summary.last_error_at) : '暂无错误'}</strong>
          <em>{now.toLocaleTimeString('zh-CN', { hour12: false })}</em>
        </div>
      </section>

      <section className="log-screen-charts">
        <div className="screen-panel trend">
          <div className="screen-panel-title">错误 / 警告趋势（按{summary?.days && summary.days > 1 ? '天' : '小时'}）</div>
          <Chart option={trendOption} height={268} />
        </div>
        <div className="screen-panel category">
          <div className="screen-panel-title">日志分类分布 <em>标签显示条数与占比</em></div>
          <Chart option={categoryOption} height={268} />
        </div>
      </section>

      <section className="log-screen-lists">
        <div className="screen-panel">
          <div className="screen-panel-title">TOP 出错接口</div>
          <div className="screen-bar-list">
            {(summary?.top_paths ?? []).length === 0 && <p className="screen-empty">近 {daysLabel}没有 4xx / 5xx 接口记录</p>}
            {(summary?.top_paths ?? []).map((item) => (
              <div className="screen-bar-row" key={item.path}>
                <div className="screen-bar-label">
                  <code>{item.path}</code>
                  <b>{item.count}</b>
                </div>
                <div className="screen-bar-track">
                  <span style={{ width: `${Math.max(8, (item.count / maxPathCount) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="screen-panel">
          <div className="screen-panel-title">TOP 错误原因</div>
          <div className="screen-message-list">
            {(summary?.top_messages ?? []).length === 0 && <p className="screen-empty">近 {daysLabel}没有错误记录</p>}
            {(summary?.top_messages ?? []).map((item, index) => (
              <div className="screen-message-row" key={`${item.summary}-${index}`}>
                <span className="screen-rank">{index + 1}</span>
                <p>{item.summary}</p>
                <b>{item.count}</b>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="screen-panel screen-stream">
        <div className="screen-panel-title">
          <span><Radio size={14} />实时日志流</span>
          <em>最新 {recent.length} 条 · 自动滚动更新</em>
        </div>
        <div className="screen-stream-table">
          <div className="screen-stream-head">
            <span>时间</span><span>级别</span><span>分类</span><span>接口</span><span>问题描述</span><span>排查编号</span>
          </div>
          <div className="screen-stream-body">
            {recent.length === 0 && <p className="screen-empty">暂无日志记录，系统运行平稳</p>}
            {recent.map((item) => (
              <div className={`screen-stream-row ${item.level}`} key={item.id}>
                <span className="time">{formatTime(item.created_at)}</span>
                <span><i className={`log-badge ${item.level}`}>{LEVEL_LABEL[item.level] || item.level}</i></span>
                <span>{item.category_label}</span>
                <span className="path" title={item.path}>{item.method ? `${item.method} ` : ''}{item.path || '-'}</span>
                <span className="summary" title={item.summary}>{item.summary}</span>
                <span className="rid">{item.request_id || '-'}</span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
