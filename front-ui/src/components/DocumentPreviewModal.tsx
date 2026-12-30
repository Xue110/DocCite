import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Button, Modal } from 'antd'
import { api, type DocumentContent } from '@shared/api'
import { Markdown } from '@/components/Markdown'

export type PreviewTarget = { id: number; filename: string }

/**
 * 完整文档预览弹窗：按文档 id 拉取完整正文并以 Markdown 渲染。
 * 最近文档列表与「我的文档」表格共用。
 */
export function DocumentPreviewModal({
  doc,
  onClose,
}: {
  doc: PreviewTarget | null
  onClose: () => void
}) {
  const [detail, setDetail] = useState<DocumentContent | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!doc) {
      setDetail(null)
      setError('')
      setLoading(false)
      return
    }
    let cancelled = false
    setDetail(null)
    setError('')
    setLoading(true)
    api.documentContent(doc.id)
      .then((data) => {
        if (!cancelled) setDetail(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载文档内容失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [doc])

  return (
    <Modal
      open={Boolean(doc)}
      title={(
        <span className="doc-preview-modal-title">
          <span>{doc?.filename || '文档预览'}</span>
          {detail && (
            <small className="muted">
              {detail.category || '未分类'} · {detail.char_count} 字 · v{detail.version}
            </small>
          )}
        </span>
      )}
      onCancel={onClose}
      width={880}
      footer={<Button onClick={onClose}>关闭</Button>}
      styles={{ body: { maxHeight: '68vh', overflow: 'auto' } }}
      destroyOnHidden
    >
      {loading && (
        <div className="doc-preview-modal-state">
          <LoaderCircle size={18} className="spin" />
          <span>正在加载完整文档...</span>
        </div>
      )}
      {!loading && error && <p className="danger">{error}</p>}
      {!loading && !error && detail && (
        detail.content.trim()
          ? <div className="doc-preview-modal-body"><Markdown content={detail.content} /></div>
          : <p className="muted">这份文档没有可预览的正文内容。</p>
      )}
    </Modal>
  )
}
