import { useState } from 'react'
import type { RagAnswer } from '@shared/api'

type Citation = RagAnswer['citations'][number]

function formatScore(score: number) {
  return `${(Math.max(0, score) * 100).toFixed(1)}%`
}

export function References({
  items,
  onOpen,
}: {
  items: Citation[]
  onOpen?: (item: Citation) => void
}) {
  const [openId, setOpenId] = useState<number | null>(null)
  if (!items.length) return null

  return (
    <div className="references">
      <div className="references-title">参考文献</div>
      <ol>
        {items.map((item, index) => {
          const open = openId === item.chunk_id
          return (
            <li key={item.chunk_id}>
              <div className="reference-row">
                <button
                  type="button"
                  className="reference-link"
                  onClick={() => {
                    setOpenId(open ? null : item.chunk_id)
                    onOpen?.(item)
                  }}
                >
                  [{index + 1}] {item.label || `${item.filename} · 第${item.chunk_index + 1}段`}
                </button>
                <span className="reference-score">相似度 {formatScore(item.score)}</span>
              </div>
              {open && (
                <>
                  <p className="reference-quote">{item.quote}</p>
                  {item.source_url && <a className="reference-source" href={item.source_url} target="_blank" rel="noreferrer">查看原文链接 ↗</a>}
                </>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
