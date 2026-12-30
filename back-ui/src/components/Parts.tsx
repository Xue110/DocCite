import type { ReactNode } from 'react'
import { Modal } from 'antd'

export const CATEGORY_TONES = ['indigo', 'violet', 'blue', 'teal', 'amber', 'rose', 'cyan', 'orange', 'slate', 'green']

export function PageHead({ icon, title, desc, extra }: { icon: ReactNode; title: string; desc: string; extra?: ReactNode }) {
  return (
    <div className="admin-page-head">
      <div>
        <h1 className="page-title">{icon}{title}</h1>
        <p className="muted">{desc}</p>
      </div>
      {extra}
    </div>
  )
}

export function Toast({ text, tone }: { text: string; tone: 'ok' | 'danger' }) {
  if (!text) return null
  return <div className={`admin-toast ${tone}`} role="status">{text}</div>
}

export function ConfirmDialog({
  title,
  body,
  confirmText,
  onCancel,
  onConfirm,
}: {
  title: string
  body: string
  confirmText: string
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Modal
      open
      centered
      title={title}
      onCancel={onCancel}
      onOk={onConfirm}
      okText={confirmText}
      cancelText="取消"
      okButtonProps={{ danger: true }}
    >
      <p className="muted">{body}</p>
    </Modal>
  )
}

export function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return <tr><td colSpan={cols} className="admin-empty">{text}</td></tr>
}
