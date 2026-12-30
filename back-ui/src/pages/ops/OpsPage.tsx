import { useEffect, useState } from 'react'
import { Activity } from 'lucide-react'
import { EmptyRow, PageHead } from '@/components/Parts'
import { api, type AgentRun, type BadCase, type FeedbackItem } from '@shared/api'

export function OpsPage() {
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
