import { useEffect, useState } from 'react'
import { Bot } from 'lucide-react'
import { EmptyRow, PageHead } from '@/components/Parts'
import { AGENT_RUN_STATUS_LABEL } from '@/utils/labels'
import { api, type AgentRun } from '@shared/api'

/** 智能助手：只展示助手执行记录。 */
export function AgentRunsPage() {
  const [runs, setRuns] = useState<AgentRun[]>([])
  useEffect(() => {
    api.adminAgentRuns().then(setRuns).catch(() => undefined)
  }, [])
  return (
    <div className="admin-page">
      <PageHead icon={<Bot size={22} />} title="智能助手" desc="查看智能助手的执行记录与运行状态。" />
      <section className="panel admin-card stack">
        <h2>执行记录</h2>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>状态</th><th>目标</th></tr></thead>
            <tbody>
              {runs.length === 0 && <EmptyRow cols={2} text="暂无记录" />}
              {runs.map((item) => <tr key={item.id}><td><span className={`status-pill ${item.status}`}>{AGENT_RUN_STATUS_LABEL[item.status] || item.status}</span></td><td>{item.goal}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
