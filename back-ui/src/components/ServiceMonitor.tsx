import { useMemo } from 'react'
import type { EChartsOption } from 'echarts'
import { Chart } from '@shared/components/Chart'
import { EmptyRow } from '@/components/Parts'
import { type VisionStats } from '@shared/api'
import { CHART_COLORS, CHART_TOOLTIP, CHART_AXIS_LABEL, CHART_SPLIT_LINE, CHART_AXIS_LINE } from '@/utils/chart'
import { formatTime } from '@/utils/format'
import { VISION_KIND_LABEL, VISION_ENGINE_LABEL } from '@/utils/labels'

export function ServiceMonitor({
  stats,
  kpis,
  kpiClass,
  logTitle,
  logDesc,
}: {
  stats: VisionStats | null
  kpis: { label: string; value: string | number }[]
  kpiClass?: string
  logTitle: string
  logDesc: string
}) {
  const trendOption = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    tooltip: { ...CHART_TOOLTIP, trigger: 'axis' },
    legend: { data: ['调用次数', '平均耗时'], top: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: '#5b5f78', fontSize: 12 } },
    grid: { left: 40, right: 48, top: 40, bottom: 28 },
    xAxis: { type: 'category', data: stats?.trend.map((item) => item.date) || [], axisLine: CHART_AXIS_LINE, axisTick: { show: false }, axisLabel: CHART_AXIS_LABEL },
    yAxis: [
      { type: 'value', minInterval: 1, splitLine: CHART_SPLIT_LINE, axisLabel: CHART_AXIS_LABEL },
      { type: 'value', splitLine: { show: false }, axisLabel: CHART_AXIS_LABEL },
    ],
    series: [
      { name: '调用次数', type: 'line', smooth: true, symbolSize: 6, lineStyle: { width: 2.5 }, areaStyle: { opacity: 0.12 }, data: stats?.trend.map((item) => item.count) || [] },
      { name: '平均耗时', type: 'bar', yAxisIndex: 1, barWidth: 12, itemStyle: { borderRadius: [5, 5, 0, 0] }, data: stats?.trend.map((item) => item.latency_ms) || [] },
    ],
  }), [stats])

  const engineOption = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    tooltip: { ...CHART_TOOLTIP, trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#5b5f78', fontSize: 11.5 } },
    series: [{
      type: 'pie', radius: ['46%', '70%'], center: ['50%', '44%'],
      itemStyle: { borderColor: '#ffffff', borderWidth: 2, borderRadius: 6 }, label: { show: false },
      data: (stats?.by_engine || []).map((item) => ({ name: VISION_ENGINE_LABEL[item.name] || item.name, value: item.value })),
    }],
  }), [stats])

  return (
    <>
      <div className={`kpi ${kpiClass || ''}`}>
        {kpis.map((item) => (
          <div key={item.label} className="kpi-card"><div className="muted">{item.label}</div><strong>{item.value}</strong></div>
        ))}
      </div>

      <div className="chart-grid">
        <div className="panel">
          <div className="panel-head"><h2>近 7 日调用</h2><span className="muted">次数 / 平均耗时</span></div>
          <Chart option={trendOption} height={280} />
        </div>
        <div className="panel">
          <div className="panel-head"><h2>引擎分布</h2><span className="muted">按实际调用引擎</span></div>
          <Chart option={engineOption} height={280} />
        </div>
      </div>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div><h2>{logTitle}</h2><p className="muted">{logDesc}</p></div>
          <span className="chip">{stats?.errors ?? 0} 次失败</span>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr><th>时间</th><th>用户</th><th>类型</th><th>引擎</th><th>模型</th><th>状态</th><th>耗时</th><th>详情</th></tr>
            </thead>
            <tbody>
              {!stats?.recent.length && <EmptyRow cols={8} text="暂无调用记录" />}
              {stats?.recent.map((item) => (
                <tr key={item.id}>
                  <td>{formatTime(item.created_at)}</td>
                  <td>{item.email}</td>
                  <td>{VISION_KIND_LABEL[item.kind] || item.kind}</td>
                  <td>{VISION_ENGINE_LABEL[item.engine] || item.engine || '-'}</td>
                  <td className="admin-ellipsis">{item.model || '-'}</td>
                  <td><span className={`status-pill ${item.status === 'ok' ? 'ok' : 'disabled'}`}>{item.status === 'ok' ? '成功' : '失败'}</span></td>
                  <td>{item.latency_ms}ms</td>
                  <td className="admin-ellipsis">{item.detail || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
