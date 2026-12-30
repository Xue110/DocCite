import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { EmptyRow, PageHead } from '@/components/Parts'
import { BAD_CASE_KIND_LABEL, FEEDBACK_RATING_LABEL } from '@/utils/labels'
import { api, type BadCase, type FeedbackItem } from '@shared/api'

/** 坏例反馈：坏例沉淀与用户问答反馈。 */
export function BadCasesPage() {
  const [badCases, setBadCases] = useState<BadCase[]>([])
  const [feedback, setFeedback] = useState<FeedbackItem[]>([])
  useEffect(() => {
    api.adminBadCases().then(setBadCases).catch(() => undefined)
    api.adminFeedback().then(setFeedback).catch(() => undefined)
  }, [])
  return (
    <div className="admin-page">
      <PageHead icon={<AlertTriangle size={22} />} title="坏例反馈" desc="查看坏例沉淀与用户问答反馈。" />
      <section className="panel admin-card stack">
        <h2>坏例</h2>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>类型</th><th>问题</th><th>备注</th></tr></thead>
            <tbody>
              {badCases.length === 0 && <EmptyRow cols={3} text="暂无坏例" />}
              {badCases.map((item) => <tr key={item.id}><td>{BAD_CASE_KIND_LABEL[item.kind] || item.kind}</td><td>{item.question}</td><td>{item.note}</td></tr>)}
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
              {feedback.map((item) => <tr key={item.id}><td>{FEEDBACK_RATING_LABEL[item.rating] || item.rating}</td><td>{item.question}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
