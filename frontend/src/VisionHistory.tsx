import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  Filter,
  Layers,
  LoaderCircle,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react'
import { api, type VisionConfig, type VisionRecordItem } from './api'

const PAGE_SIZE = 10
const TYPE_FALLBACK: Record<string, string> = {
  ADVANCED_GENERAL: '通用识别',
  LOGO_SEARCH: 'Logo 识别',
  DISH: '菜品识别',
  CAR: '车型识别',
  ANIMAL: '动物识别',
  PLANT: '植物识别',
  INGREDIENT: '果蔬识别',
  LANDMARK: '地标识别',
}

type Query = { keyword: string; detect_type: string; start_date: string; end_date: string }
const EMPTY_QUERY: Query = { keyword: '', detect_type: '', start_date: '', end_date: '' }

function formatTime(value: string) {
  if (!value) return '-'
  return value.slice(0, 16).replace('T', ' ')
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

export default function VisionHistoryPage() {
  const [config, setConfig] = useState<VisionConfig | null>(null)
  const [items, setItems] = useState<VisionRecordItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [detectType, setDetectType] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [query, setQuery] = useState<Query>(EMPTY_QUERY)
  const [page, setPage] = useState(1)
  const [deletingId, setDeletingId] = useState<number | null>(null)

  useEffect(() => {
    api.visionConfig().then(setConfig).catch(() => undefined)
  }, [])

  useEffect(() => {
    let alive = true
    api.visionHistory({ ...query, limit: 200 })
      .then((rows) => {
        if (!alive) return
        setItems(rows)
        setError('')
      })
      .catch((err) => {
        if (!alive) return
        setItems([])
        setError(errorText(err, '识别历史加载失败'))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [query])

  const types = useMemo(() => {
    if (config?.types?.length) return config.types.map((item) => ({ code: item.code, name: item.name }))
    return Object.entries(TYPE_FALLBACK).map(([code, name]) => ({ code, name }))
  }, [config])

  function typeName(code: string) {
    return types.find((item) => item.code === code)?.name || code
  }

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const visible = items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  function applyFilters(event: FormEvent) {
    event.preventDefault()
    if (startDate && endDate && startDate > endDate) {
      setError('开始日期不能晚于结束日期')
      return
    }
    setPage(1)
    setLoading(true)
    setQuery({ keyword: keyword.trim(), detect_type: detectType, start_date: startDate, end_date: endDate })
  }

  function resetFilters() {
    setKeyword('')
    setDetectType('')
    setStartDate('')
    setEndDate('')
    setPage(1)
    setError('')
    setLoading(true)
    setQuery({ ...EMPTY_QUERY })
  }

  async function removeRecord(id: number) {
    if (deletingId !== null) return
    setDeletingId(id)
    setError('')
    try {
      await api.deleteVisionRecord(id)
      const next = items.filter((row) => row.id !== id)
      setItems(next)
      setPage(Math.min(currentPage, Math.max(1, Math.ceil(next.length / PAGE_SIZE))))
    } catch (err) {
      setError(errorText(err, '删除历史记录失败'))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="page page-scroll vision-page vision-history-page">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Vision History</p>
          <h1 className="page-title"><Layers size={22} />识别历史</h1>
          <p className="banner-desc">查看全部图片识别记录，可按名称、识别类型和日期筛选。</p>
        </div>
        <div className="vision-banner-side">
          <Link className="btn secondary" to="/vision"><ArrowLeft size={15} />返回视觉助手</Link>
        </div>
      </header>

      <section className="panel vision-panel">
        <form className="vision-history-filters" onSubmit={applyFilters}>
          <label className="vision-filter-field vision-filter-keyword">
            <span>关键词</span>
            <div className="vision-filter-input">
              <Search size={14} />
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜索识别结果或文件名"
                aria-label="关键词"
              />
            </div>
          </label>
          <label className="vision-filter-field">
            <span>识别类型</span>
            <select value={detectType} onChange={(event) => setDetectType(event.target.value)} aria-label="识别类型">
              <option value="">全部类型</option>
              {types.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          <label className="vision-filter-field">
            <span>开始日期</span>
            <input
              type="date"
              value={startDate}
              max={endDate || undefined}
              onChange={(event) => setStartDate(event.target.value)}
              aria-label="开始日期"
            />
          </label>
          <label className="vision-filter-field">
            <span>结束日期</span>
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={(event) => setEndDate(event.target.value)}
              aria-label="结束日期"
            />
          </label>
          <div className="vision-filter-actions">
            <button className="btn" type="submit" disabled={loading}>
              {loading ? <LoaderCircle size={14} className="spin" /> : <Filter size={14} />}筛选
            </button>
            <button className="btn secondary" type="button" onClick={resetFilters} disabled={loading}>
              <RotateCcw size={14} />重置
            </button>
          </div>
        </form>

        {error && <p className="danger vision-error" role="alert">{error}</p>}

        <div className="vision-history-meta">
          <span className="muted">共 {items.length} 条记录</span>
          {items.length > PAGE_SIZE && <span className="muted">第 {currentPage} / {totalPages} 页</span>}
        </div>

        <div className="admin-table-wrap">
          <table className="admin-table vision-history-table">
            <thead>
              <tr>
                <th>图片</th>
                <th>识别结果</th>
                <th>识别类型</th>
                <th>置信度</th>
                <th>识别时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="admin-empty">
                    <LoaderCircle size={16} className="spin" /> 正在加载识别历史...
                  </td>
                </tr>
              ) : visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className="admin-empty">
                    {items.length === 0 ? '暂无符合条件的识别记录' : '本页暂无记录'}
                  </td>
                </tr>
              ) : (
                visible.map((item) => {
                  const top = item.items[0]
                  return (
                    <tr key={item.id}>
                      <td>
                        <img className="vision-history-thumb" src={item.image_url} alt="" loading="lazy" />
                      </td>
                      <td>
                        <strong className="vision-history-name">{top?.name || '未识别到明确目标'}</strong>
                        <span className="vision-history-sub">
                          {item.items.length > 0 ? `共 ${item.items.length} 条结果` : '无结果'}
                        </span>
                      </td>
                      <td><span className="vision-root">{typeName(item.detect_type)}</span></td>
                      <td>{top ? `${Math.round(top.score * 1000) / 10}%` : '-'}</td>
                      <td className="vision-history-time">{formatTime(item.created_at)}</td>
                      <td>
                        <div className="admin-actions">
                          <Link className="vision-history-view" to="/vision" state={{ recordId: item.id }}>
                            <Eye size={14} />查看
                          </Link>
                          <button
                            className="icon-btn"
                            type="button"
                            title="删除记录"
                            aria-label="删除记录"
                            disabled={deletingId === item.id}
                            onClick={() => void removeRecord(item.id)}
                          >
                            {deletingId === item.id ? <LoaderCircle size={13} className="spin" /> : <Trash2 size={13} />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {items.length > PAGE_SIZE && (
          <div className="vision-history-pagination">
            <button
              className="btn secondary"
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(Math.max(1, currentPage - 1))}
            >
              <ChevronLeft size={14} />上一页
            </button>
            <span>第 {currentPage} / {totalPages} 页</span>
            <button
              className="btn secondary"
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
            >
              下一页<ChevronRight size={14} />
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
