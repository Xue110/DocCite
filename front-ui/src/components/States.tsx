import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'

/** 统一空态：图标、标题、说明与可选操作。 */
export function EmptyState({
  title = '暂无内容',
  desc = '',
  action,
}: {
  title?: string
  desc?: string
  action?: ReactNode
}) {
  return (
    <div className="state-empty">
      <Inbox size={26} />
      <strong>{title}</strong>
      {desc && <p className="muted">{desc}</p>}
      {action}
    </div>
  )
}

/** 加载骨架屏：避免列表加载时布局跳动。 */
export function SkeletonList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="state-skeleton" aria-busy="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div className="state-skeleton-row" key={index}>
          <span className="skeleton-dot" />
          <span className="skeleton-bar" style={{ width: `${68 + (index % 3) * 10}%` }} />
        </div>
      ))}
    </div>
  )
}
