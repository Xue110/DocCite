import { useEffect, useMemo, useState } from 'react'
import type { EChartsOption } from 'echarts'
import { LayoutDashboard } from 'lucide-react'
import { Chart } from '@shared/components/Chart'
import { PageHead } from '@/components/Parts'
import { api, type AdminOverview } from '@shared/api'
import { KIND_LABEL, SCOPE_LABEL, ROLE_LABEL } from '@/utils/labels'
import { CHART_COLORS, CHART_TOOLTIP, CHART_AXIS_LABEL, CHART_SPLIT_LINE, CHART_AXIS_LINE } from '@/utils/chart'

export function OverviewPage() {
  const [data, setData] = useState<AdminOverview | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api.adminOverview().then(setData).catch((err) => setError(err.message)) }, [])

  const trendOption = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    tooltip: { ...CHART_TOOLTIP, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: '#cbc7ff', type: 'dashed' } } },
    legend: { data: ['调用次数', '费用'], top: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: '#5b5f78', fontSize: 12 } },
    grid: { left: 40, right: 48, top: 40, bottom: 28 },
    xAxis: { type: 'category', data: data?.usage_trend.map((item) => item.date) || [], axisLine: CHART_AXIS_LINE, axisTick: { show: false }, axisLabel: CHART_AXIS_LABEL },
    yAxis: [
      { type: 'value', minInterval: 1, splitLine: CHART_SPLIT_LINE, axisLabel: CHART_AXIS_LABEL },
      { type: 'value', splitLine: { show: false }, axisLabel: CHART_AXIS_LABEL },
    ],
    series: [
      {
        name: '调用次数', type: 'line', smooth: true, symbolSize: 6,
        lineStyle: { width: 2.5 },
        areaStyle: { opacity: 0.12 },
        data: data?.usage_trend.map((item) => item.count) || [],
      },
      {
        name: '费用', type: 'bar', yAxisIndex: 1, barWidth: 14,
        itemStyle: { borderRadius: [5, 5, 0, 0] },
        data: data?.usage_trend.map((item) => Number(item.cost.toFixed(6))) || [],
      },
    ],
  }), [data])

  const kindOption = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    tooltip: { ...CHART_TOOLTIP, trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#5b5f78', fontSize: 11.5 } },
    series: [{
      type: 'pie',
      radius: ['46%', '70%'],
      center: ['50%', '45%'],
      itemStyle: { borderColor: '#ffffff', borderWidth: 2, borderRadius: 6 },
      label: { show: false },
      data: (data?.usage_by_kind || []).map((item) => ({ name: KIND_LABEL[item.name] || item.name, value: item.value })),
    }],
  }), [data])

  const scopeOption = useMemo<EChartsOption>(() => ({
    color: ['#5b5bd6', '#d9d8d2'],
    tooltip: { ...CHART_TOOLTIP, trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#5b5f78', fontSize: 11.5 } },
    series: [{
      type: 'pie',
      radius: '66%',
      center: ['50%', '45%'],
      itemStyle: { borderColor: '#ffffff', borderWidth: 3 },
      label: { show: false },
      data: (data?.docs_by_scope || []).map((item) => ({ name: SCOPE_LABEL[item.name] || item.name, value: item.value })),
    }],
  }), [data])

  const roleOption = useMemo<EChartsOption>(() => {
    const values = (data?.users_by_role || []).map((item) => item.value)
    return {
      color: ['#5b5bd6'],
      tooltip: { ...CHART_TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 72, right: 16, top: 16, bottom: 24 },
      xAxis: { type: 'value', min: 0, max: Math.max(1, ...values), minInterval: 1, splitLine: CHART_SPLIT_LINE, axisLabel: CHART_AXIS_LABEL },
      yAxis: { type: 'category', data: (data?.users_by_role || []).map((item) => ROLE_LABEL[item.name] || item.name), axisLine: CHART_AXIS_LINE, axisTick: { show: false }, axisLabel: { ...CHART_AXIS_LABEL, fontSize: 12 } },
      series: [{ type: 'bar', barWidth: 14, itemStyle: { borderRadius: [0, 6, 6, 0] }, data: values }],
    }
  }, [data])

  return (
    <div className="admin-page">
      <PageHead icon={<LayoutDashboard size={22} />} title="总览" desc="查看用户、文档、会话和调用的整体情况。" extra={<span className="chip">{data?.mock_llm ? '演示模型' : '真实模型'}</span>} />
      {error && <p className="danger">{error}</p>}
      <div className="kpi kpi-6">
        <div className="kpi-card"><div className="muted">用户</div><strong>{data?.users ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">文档</div><strong>{data?.documents ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">共享文档</div><strong>{data?.shared_documents ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">会话</div><strong>{data?.conversations ?? 0}</strong></div>
        <div className="kpi-card"><div className="muted">调用</div><strong>{data?.usage_logs ?? 0}</strong></div>
        <div className="kpi-card" title="按每次调用的 token 用量 × 后台配置的单价估算，最终以云厂商账单为准"><div className="muted">费用（估算）</div><strong>{data ? data.cost.toFixed(4) : 0}</strong></div>
      </div>
      <div className="chart-grid">
        <div className="panel">
          <div className="panel-head"><h2>近 7 日调用</h2><span className="muted">调用次数 / 费用</span></div>
          <Chart option={trendOption} height={300} />
        </div>
        <div className="panel">
          <div className="panel-head"><h2>调用类型</h2><span className="muted">按业务场景</span></div>
          <Chart option={kindOption} height={300} />
        </div>
      </div>
      <div className="chart-grid">
        <div className="panel">
          <div className="panel-head"><h2>用户角色</h2><span className="muted">角色分布</span></div>
          <Chart option={roleOption} height={240} />
        </div>
        <div className="panel">
          <div className="panel-head"><h2>文档构成</h2><span className="muted">共享 / 个人</span></div>
          <Chart option={scopeOption} height={240} />
        </div>
      </div>
    </div>
  )
}
