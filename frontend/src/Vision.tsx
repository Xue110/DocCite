import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  BookOpen,
  Camera,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  ImagePlus,
  Layers,
  LoaderCircle,
  RotateCcw,
  Trash2,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react'
import {
  api,
  type VisionConfig,
  type VisionItem,
  type VisionLocation,
  type VisionRecordItem,
  type VisionResult,
} from './api'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|bmp|gif)$/i
const EXTRA_LABELS: Record<string, string> = {
  calorie: '热量',
  year: '年份',
  color: '颜色',
}

function isImageFile(file: File) {
  return file.type.startsWith('image/') || IMAGE_EXT_RE.test(file.name)
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

function engineLabel(config: VisionConfig | null) {
  if (!config) return '正在加载...'
  if (config.active_engine === 'unconfigured') return '识别服务暂不可用'
  return '识别服务已就绪'
}

function secondsText(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  return `${(Math.round(ms / 100) / 10).toFixed(1)}s`
}

function boxStyle(
  location: VisionLocation | null | undefined,
  natural: { width: number; height: number },
): CSSProperties | null {
  if (!location) return null
  const values = [location.left, location.top, location.width, location.height].map(Number)
  if (values.some((value) => !Number.isFinite(value))) return null
  let [left, top, width, height] = values
  const normalized = Math.max(...values.map((value) => Math.abs(value))) <= 1.5
  if (normalized) {
    left *= 100
    top *= 100
    width *= 100
    height *= 100
  } else if (natural.width > 0 && natural.height > 0) {
    left = (left / natural.width) * 100
    top = (top / natural.height) * 100
    width = (width / natural.width) * 100
    height = (height / natural.height) * 100
  } else {
    return null
  }
  if (width < 0) {
    left += width
    width = -width
  }
  if (height < 0) {
    top += height
    height = -height
  }
  left = Math.max(0, Math.min(100, left))
  top = Math.max(0, Math.min(100, top))
  width = Math.min(width, 100 - left)
  height = Math.min(height, 100 - top)
  if (width <= 0 || height <= 0) return null
  return {
    left: `${left}%`,
    top: `${top}%`,
    width: `${width}%`,
    height: `${height}%`,
  }
}

function extraText(item: VisionItem) {
  return Object.entries(item.extra || {})
    .filter(([, value]) => value !== '' && value !== null && value !== undefined)
    .map(([key, value]) => `${EXTRA_LABELS[key] || key}：${value}`)
    .join(' · ')
}

function hasBaike(item: VisionItem) {
  return Boolean(item.description?.trim() || item.baike_url?.trim() || item.baike_image?.trim())
}

/** 百度百科配图常按 Referer 防盗链，不带来源时部分图才能加载；失败时退回原链接。 */
function BaikeCover({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <a className="vision-baike-cover-fallback" href={src} target="_blank" rel="noreferrer">
        配图受站点防盗链限制，点击查看
      </a>
    )
  }
  return (
    <img
      className="vision-baike-cover"
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

export default function VisionPage() {
  const location = useLocation()
  const [initialRecordId] = useState<number | undefined>(() => (location.state as { recordId?: number } | null)?.recordId)
  const [config, setConfig] = useState<VisionConfig | null>(null)
  const [detectType, setDetectType] = useState('ADVANCED_GENERAL')
  const [imageUrl, setImageUrl] = useState('')
  const [imageName, setImageName] = useState('')
  const [imageSize, setImageSize] = useState(0)
  const [natural, setNatural] = useState({ width: 0, height: 0 })
  const [result, setResult] = useState<VisionResult | null>(null)
  const [restored, setRestored] = useState(false)
  const [history, setHistory] = useState<VisionRecordItem[]>([])
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [uploading, setUploading] = useState(false)
  const [detecting, setDetecting] = useState(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [openBaike, setOpenBaike] = useState<Set<string>>(() => new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let alive = true
    Promise.all([api.visionConfig(), api.visionHistory()])
      .then(([cfg, rows]) => {
        if (!alive) return
        setConfig(cfg)
        setHistory(rows)
        if (cfg.types.length && !cfg.types.some((item) => item.code === 'ADVANCED_GENERAL')) {
          setDetectType(cfg.types[0].code)
        }
        if (initialRecordId) {
          const target = rows.find((row) => row.id === initialRecordId)
          if (target) {
            setImageUrl(target.image_url)
            setImageName(decodeURIComponent(target.image_url.split('/').pop()?.split('?')[0] || ''))
            setImageSize(0)
            setNatural({ width: 0, height: 0 })
            setDetectType(target.detect_type)
            setResult({
              id: target.id,
              image_url: target.image_url,
              detect_type: target.detect_type,
              engine: target.engine,
              items: target.items,
              log_id: '',
              latency_ms: 0,
              created_at: target.created_at,
            })
            setRestored(true)
          }
        }
      })
      .catch((err) => {
        if (alive) setError(errorText(err, '视觉助手加载失败'))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [initialRecordId])

  const busy = uploading || detecting
  const uploadDisabled = busy || !config || !config.oss_ready
  const selectedType = config?.types.find((item) => item.code === detectType)
  const recentHistory = history.slice(0, 5)
  const detectDisabled = !imageUrl || busy || !config || config.active_engine === 'unconfigured'

  function toggleBaike(key: string) {
    setOpenBaike((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function handleFile(file: File) {
    if (uploading || detecting) return
    if (!config) return
    if (!config.oss_ready) {
      setError('图片上传服务暂不可用，请联系管理员')
      return
    }
    if (!isImageFile(file)) {
      setError('请选择图片文件（JPG / PNG / WEBP / BMP / GIF）')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('图片不能超过 10MB')
      return
    }
    setUploading(true)
    setError('')
    setActiveIndex(null)
    setOpenBaike(new Set())
    try {
      const uploaded = await api.uploadVisionImage(file)
      setImageUrl(uploaded.url)
      setImageName(uploaded.filename)
      setImageSize(uploaded.size)
      setNatural({ width: 0, height: 0 })
      setResult(null)
      setRestored(false)
    } catch (err) {
      setError(errorText(err, '图片上传失败'))
    } finally {
      setUploading(false)
    }
  }

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return
      const file = Array.from(event.clipboardData?.files || []).find(isImageFile)
      if (!file) return
      event.preventDefault()
      void handleFile(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })

  function openPicker() {
    if (uploadDisabled) return
    fileRef.current?.click()
  }

  function selectType(code: string) {
    if (busy || code === detectType) return
    setDetectType(code)
    setResult(null)
    setRestored(false)
    setActiveIndex(null)
    setOpenBaike(new Set())
    setError('')
  }

  async function runDetect() {
    if (detectDisabled || !imageUrl) return
    setDetecting(true)
    setError('')
    setResult(null)
    setRestored(false)
    setActiveIndex(null)
    setOpenBaike(new Set())
    try {
      const data = await api.detectVision({ image_url: imageUrl, detect_type: detectType })
      setResult(data)
      try {
        setHistory(await api.visionHistory())
      } catch {
        /* 历史刷新失败不影响本次检测结果展示 */
      }
    } catch (err) {
      setError(errorText(err, '识别失败'))
    } finally {
      setDetecting(false)
    }
  }

  function restoreRecord(item: VisionRecordItem) {
    if (busy) return
    const filename = decodeURIComponent(item.image_url.split('/').pop()?.split('?')[0] || '')
    setImageUrl(item.image_url)
    setImageName(filename)
    setImageSize(0)
    setNatural({ width: 0, height: 0 })
    setDetectType(item.detect_type)
    setResult({
      id: item.id,
      image_url: item.image_url,
      detect_type: item.detect_type,
      engine: item.engine,
      items: item.items,
      log_id: '',
      latency_ms: 0,
      created_at: item.created_at,
    })
    setRestored(true)
    setActiveIndex(null)
    setOpenBaike(new Set())
    setError('')
  }

  function clearImage() {
    if (busy) return
    setImageUrl('')
    setImageName('')
    setImageSize(0)
    setNatural({ width: 0, height: 0 })
    setResult(null)
    setRestored(false)
    setActiveIndex(null)
    setOpenBaike(new Set())
    setError('')
    if (fileRef.current) fileRef.current.value = ''
  }

  async function removeRecord(id: number) {
    if (deletingId !== null) return
    setDeletingId(id)
    setError('')
    try {
      await api.deleteVisionRecord(id)
      setHistory((prev) => prev.filter((item) => item.id !== id))
    } catch (err) {
      setError(errorText(err, '删除历史记录失败'))
    } finally {
      setDeletingId(null)
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    if (uploadDisabled) return
    const file = event.dataTransfer.files?.[0]
    if (file) void handleFile(file)
  }

  function handleDropKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      openPicker()
    }
  }

  return (
    <div className="page page-scroll vision-page">
      <header className="page-banner">
        <div>
          <p className="eyebrow">Vision Workspace</p>
          <h1 className="page-title"><Camera size={22} />视觉助手</h1>
          <p className="banner-desc">上传图片直接检测物体、品牌、菜品、车型等，查看真实识别结果与历史记录。</p>
        </div>
        <div className="vision-banner-side">
          <span className={`vision-engine-chip ${config?.active_engine || 'unconfigured'}`}>
            <span className="vision-engine-dot" />
            {engineLabel(config)}
          </span>
          <Link className="text-link" to="/chat"><ImagePlus size={14} />图文问答</Link>
        </div>
      </header>

      <div className="vision-layout">
        <div className="vision-left">
          <section className="panel vision-panel">
            <div className="vision-panel-head">
              <h2><ImagePlus size={16} />上传与检测</h2>
              <span className="vision-type-count">{config?.types.length || 8} 种识别类型</span>
            </div>

            {config && !config.oss_ready && (
              <p className="vision-notice">图片上传服务暂不可用，暂时无法上传图片，请联系管理员。</p>
            )}
            {config?.active_engine === 'unconfigured' && (
              <p className="vision-notice">图片识别服务暂不可用，暂时无法识别图片，请联系管理员。</p>
            )}
            {loading && (
              <p className="muted vision-loading-line"><LoaderCircle size={14} className="spin" />正在加载...</p>
            )}

            <div className="vision-types" role="group" aria-label="识别类型">
              {(config?.types || []).map((item) => (
                <button
                  type="button"
                  key={item.code}
                  className={`vision-type-pill ${detectType === item.code ? 'active' : ''}`}
                  disabled={busy}
                  aria-pressed={detectType === item.code}
                  onClick={() => selectType(item.code)}
                >{item.name}</button>
              ))}
            </div>

            <div
              className={`vision-dropzone ${dragging ? 'dragging' : ''} ${imageUrl ? 'has-image' : ''} ${busy ? 'busy' : ''} ${uploadDisabled ? 'disabled' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={uploadDisabled ? '图片上传当前不可用' : imageUrl ? '点击更换图片，也可以拖拽或粘贴图片' : '点击上传图片，也可以拖拽或粘贴图片'}
              aria-disabled={uploadDisabled}
              aria-busy={busy}
              onClick={openPicker}
              onKeyDown={handleDropKeyDown}
              onDragEnter={(event) => {
                event.preventDefault()
                if (!uploadDisabled) setDragging(true)
              }}
              onDragOver={(event) => {
                event.preventDefault()
                if (!uploadDisabled) setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
            >
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/bmp,image/gif"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void handleFile(file)
                  event.target.value = ''
                }}
              />
              {uploading ? (
                <span className="vision-drop-hint">
                  <LoaderCircle size={24} className="spin" />
                  <strong>正在上传图片...</strong>
                  <span>上传完成后即可开始识别</span>
                </span>
              ) : imageUrl ? (
                <div className="vision-canvas">
                  <img
                    src={imageUrl}
                    alt={imageName || '待检测图片'}
                    onLoad={(event) => {
                      const image = event.currentTarget
                      setNatural({ width: image.naturalWidth, height: image.naturalHeight })
                    }}
                  />
                  {!detecting && result?.items.map((item, index) => {
                    const style = boxStyle(item.location, natural)
                    if (!style) return null
                    return (
                      <span
                        key={`${item.name}-${index}`}
                        className={`vision-box ${activeIndex === index ? 'active' : ''} ${parseFloat(style.top as string) < 7 ? 'top-edge' : ''}`}
                        style={style}
                      >
                        <em>{index + 1}. {item.name}</em>
                      </span>
                    )
                  })}
                  {detecting && (
                    <span className="vision-scan-overlay">
                      <LoaderCircle size={20} className="spin" />
                      正在识别图片...
                    </span>
                  )}
                </div>
              ) : (
                <span className="vision-drop-hint">
                  <UploadCloud size={26} />
                  <strong>点击、拖拽或 Ctrl+V 粘贴图片</strong>
                  <span>支持 JPG / PNG / WEBP / BMP / GIF，最大 10MB</span>
                </span>
              )}
            </div>

            <div className="vision-toolbar">
              <button className="btn" type="button" disabled={detectDisabled} onClick={() => void runDetect()}>
                {detecting ? <LoaderCircle size={15} className="spin" /> : <Zap size={15} />}
                {detecting ? '识别中...' : '识别图片'}
              </button>
              <button className="btn secondary" type="button" disabled={uploadDisabled} onClick={openPicker}>
                <ImagePlus size={15} />{imageUrl ? '更换图片' : '选择图片'}
              </button>
              {imageUrl && (
                <button className="text-link vision-clear" type="button" disabled={busy} onClick={clearImage}>
                  <X size={14} />清除
                </button>
              )}
              {detecting && <span className="vision-toolbar-meta muted">正在识别，请稍候</span>}
            </div>
            {imageName && (
              <p className="vision-filename">
                {imageName}{imageSize > 0 ? ` · ${(imageSize / 1024).toFixed(1)} KB` : ''}
              </p>
            )}
            {error && <p className="danger vision-error" role="alert">{error}</p>}
          </section>

          <section className="panel vision-panel">
            <div className="vision-panel-head">
              <h2><Layers size={16} />识别历史</h2>
              <Link className="vision-more-link" to="/vision/history">更多<ChevronRight size={14} /></Link>
            </div>
            {history.length === 0 ? (
              <p className="vision-empty muted">还没有识别记录，上传图片开始第一次检测。</p>
            ) : (
              <div className="vision-history-list">
                {recentHistory.map((item) => (
                  <div className="vision-history-item" key={item.id}>
                    <button type="button" onClick={() => restoreRecord(item)}>
                      <img src={item.image_url} alt="" />
                      <span>
                        <strong>{item.items[0]?.name || item.detect_type}</strong>
                        <small>{item.created_at.slice(5, 16).replace('T', ' ')} · {item.items.length} 条</small>
                      </span>
                    </button>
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
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="vision-right">
          <section className="panel vision-panel">
            <div className="vision-panel-head">
              <h2><Camera size={16} />识别结果</h2>
              {result && (
                <span className="vision-result-meta">
                  {result.latency_ms > 0 ? `耗时 ${secondsText(result.latency_ms)}` : '历史记录'}
                </span>
              )}
            </div>

            {detecting ? (
              <div className="vision-empty vision-loading">
                <LoaderCircle size={26} className="spin" />
                <strong>正在识别图片...</strong>
                <p>正在分析图片内容，请稍候。</p>
              </div>
            ) : result ? (
              result.items.length === 0 ? (
                <div className="vision-empty">
                  <span className="vision-empty-icon"><Camera size={24} /></span>
                  <strong>没有检测到明确目标</strong>
                  <p>可以更换识别类型或图片后重新检测。</p>
                  <button className="btn secondary" type="button" onClick={() => void runDetect()}><RotateCcw size={14} />重新识别</button>
                </div>
              ) : (
                <>
                  <p className="vision-result-summary muted">
                    {selectedType?.name || result.detect_type} · 共 {result.items.length} 条结果
                    {restored ? ' · 来自历史记录' : ''}
                  </p>
                  <div className="vision-result-list">
                    {result.items.map((item, index) => {
                      const hasBox = Boolean(boxStyle(item.location, natural))
                      const extra = extraText(item)
                      const baikeKey = `${index}-${item.name}`
                      const baikeOpen = openBaike.has(baikeKey)
                      const baikeAvailable = hasBaike(item)
                      return (
                        <article
                          key={`${item.name}-${index}`}
                          className={`vision-result-card ${activeIndex === index ? 'active' : ''} ${hasBox ? 'has-box' : ''}`}
                          onMouseEnter={() => { if (hasBox) setActiveIndex(index) }}
                          onMouseLeave={() => { if (hasBox) setActiveIndex(null) }}
                          onClick={() => { if (hasBox) setActiveIndex((value) => value === index ? null : index) }}
                        >
                          <div className="vision-result-top">
                            <span className="vision-rank">#{index + 1}</span>
                            <strong>{item.name}</strong>
                            {item.root && <span className="vision-root">{item.root}</span>}
                            <span className="vision-score">{Math.round(item.score * 1000) / 10}%</span>
                          </div>
                          <div className="vision-bar">
                            <i style={{ width: `${Math.max(2, Math.round(item.score * 100))}%` }} />
                          </div>
                          {extra && <p className="vision-extra">{extra}</p>}
                          {baikeAvailable ? (
                            <div className={`vision-baike ${baikeOpen ? 'open' : ''}`}>
                              <button
                                type="button"
                                className="vision-baike-toggle"
                                aria-expanded={baikeOpen}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  toggleBaike(baikeKey)
                                }}
                              >
                                <span><BookOpen size={13} />百度百科</span>
                                <span className="vision-baike-toggle-hint">{baikeOpen ? '收起' : '展开'}<ChevronDown size={14} /></span>
                              </button>
                              {baikeOpen && (
                                <div className="vision-baike-body" onClick={(event) => event.stopPropagation()}>
                                  {item.baike_image?.trim() && <BaikeCover src={item.baike_image.trim()} alt={item.name} />}
                                  <div className="vision-baike-text">
                                    {item.description?.trim() ? (
                                      <p className="vision-baike-desc">{item.description.trim()}</p>
                                    ) : (
                                      <p className="vision-baike-desc muted">该词条暂无摘要，可前往百度百科查看完整内容。</p>
                                    )}
                                    {item.baike_url?.trim() && (
                                      <a className="vision-link" href={item.baike_url.trim()} target="_blank" rel="noreferrer">
                                        <ExternalLink size={12} />查看百度百科词条
                                      </a>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          ) : (
                            <p className="vision-no-baike">暂无百科信息</p>
                          )}
                        </article>
                      )
                    })}
                  </div>
                </>
              )
            ) : (
              <div className="vision-empty">
                <span className="vision-empty-icon"><Camera size={24} /></span>
                <strong>等待检测</strong>
                <p>选择识别类型并上传一张图片，点击「识别图片」后在这里查看结果。</p>
                <p>需要围绕图片继续提问？请到 <Link to="/chat">智能问答</Link> 上传图片。</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
