import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Button, Checkbox, Input, Modal, Segmented } from 'antd'
import { CalendarClock, RefreshCw } from 'lucide-react'
import {
  api,
  type AutomationAdminItem,
  type AutomationAdminResult,
  type SchedulePreview,
} from '@shared/api'
import { SearchSelect } from '@shared/components/SearchSelect'
import { ConfirmDialog, EmptyRow, PageHead, Toast } from '@/components/Parts'

type AutoDraft = {
  title: string
  task: string
  frequency: string
  time_of_day: string
  weekdays: number[]
  day_of_month: string
  month_of_year: string
  holiday_policy: string
  recipients: string
  enabled: boolean
}

const EMPTY_DRAFT: AutoDraft = {
  title: '', task: '', frequency: 'workday', time_of_day: '19:00', weekdays: [0, 1, 2, 3, 4],
  day_of_month: '1', month_of_year: '1', holiday_policy: 'ignore', recipients: '', enabled: true,
}

export function AutomationsPage() {
  const location = useLocation()
  const [data, setData] = useState<AutomationAdminResult | null>(null)
  const [tab, setTab] = useState<'tasks' | 'calendar'>(() =>
    new URLSearchParams(location.search).get('tab') === 'calendar' ? 'calendar' : 'tasks',
  )
  const [toast, setToast] = useState({ text: '', tone: 'ok' as 'ok' | 'danger' })
  const [editing, setEditing] = useState<AutomationAdminItem | null>(null)
  const [draft, setDraft] = useState<AutoDraft>(EMPTY_DRAFT)
  const [preview, setPreview] = useState<SchedulePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [holidayText, setHolidayText] = useState('')
  const [workdayText, setWorkdayText] = useState('')
  const [removing, setRemoving] = useState<AutomationAdminItem | null>(null)

  function notify(text: string, tone: 'ok' | 'danger' = 'ok') { setToast({ text, tone }) }

  async function refresh(keepToast = false) {
    try {
      const next = await api.adminAutomations()
      setData(next)
      setHolidayText(next.calendar.overrides.holidays.join('\n'))
      setWorkdayText(next.calendar.overrides.workdays.join('\n'))
      if (!keepToast) setToast({ text: '', tone: 'ok' })
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载失败', 'danger')
    }
  }

  useEffect(() => { void refresh() }, [])

  function openEdit(item: AutomationAdminItem) {
    setEditing(item)
    setPreview(null)
    setDraft({
      title: item.title,
      task: item.task,
      frequency: item.frequency,
      time_of_day: item.time_of_day,
      weekdays: (item.weekdays || '').split(',').filter(Boolean).map(Number),
      day_of_month: String(item.day_of_month || 1),
      month_of_year: String(item.month_of_year || 1),
      holiday_policy: item.holiday_policy || 'ignore',
      recipients: item.recipients,
      enabled: item.enabled,
    })
  }

  function draftPayload(): Record<string, string | number | boolean | number[] | null> {
    return {
      title: draft.title,
      task: draft.task,
      frequency: draft.frequency,
      time_of_day: draft.time_of_day,
      weekdays: draft.weekdays,
      day_of_month: Number(draft.day_of_month) || null,
      month_of_year: Number(draft.month_of_year) || null,
      holiday_policy: draft.holiday_policy,
      recipients: draft.recipients,
      enabled: draft.enabled,
    }
  }

  async function doPreview() {
    setBusy(true)
    try {
      const payload = draftPayload()
      delete payload.title
      delete payload.task
      delete payload.recipients
      delete payload.enabled
      setPreview(await api.previewSchedule(payload))
    } catch (err) {
      notify(err instanceof Error ? err.message : '预览失败', 'danger')
    } finally {
      setBusy(false)
    }
  }

  async function saveEdit() {
    if (!editing) return
    setBusy(true)
    try {
      await api.updateAdminAutomation(editing.id, draftPayload())
      setEditing(null)
      await refresh(true)
      notify('周期任务已更新，下次执行时间已按新周期重新计算。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy(false)
    }
  }

  async function toggleEnabled(item: AutomationAdminItem) {
    try {
      await api.updateAdminAutomation(item.id, { enabled: !item.enabled })
      await refresh(true)
      notify(item.enabled ? `已停用「${item.title}」` : `已启用「${item.title}」`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '操作失败', 'danger')
    }
  }

  async function removeItem() {
    if (!removing) return
    try {
      await api.deleteAdminAutomation(removing.id)
      setRemoving(null)
      await refresh(true)
      notify('周期任务已删除。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'danger')
    }
  }

  function parseDates(text: string): string[] {
    return [...new Set(text.split(/[,，;\s]+/).map((item) => item.trim()).filter((item) => /^\d{4}-\d{1,2}-\d{1,2}$/.test(item))
      .map((item) => { const [y, m, d] = item.split('-'); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` }))].sort()
  }

  async function saveCalendar() {
    setBusy(true)
    try {
      await api.saveAdminCalendar({ holidays: parseDates(holidayText), workdays: parseDates(workdayText) })
      await refresh(true)
      notify('节假日覆盖日期已保存，周期任务将按新日历判断。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const options = data?.options
  const calendar = data?.calendar
  const frequencyOptions = (options?.frequencies || calendar?.frequencies || []).map((item) => ({ value: item.value, label: item.label }))
  const policyOptions = (options?.holiday_policies || calendar?.holiday_policies || []).map((item) => ({ value: item.value, label: item.label }))

  return (
    <div className="admin-page">
      <PageHead
        icon={<CalendarClock size={22} />}
        title="周期任务与节假日日历"
        desc="每天 / 每周 / 每月 / 每年 / 每个工作日 / 仅法定节假日；系统内置法定节假日与调休日历，可自动跳过节假日。"
        extra={<Button onClick={() => void refresh()}><RefreshCw size={15} />刷新</Button>}
      />
      <Toast text={toast.text} tone={toast.tone} />
      <Segmented
        className="admin-tabs"
        value={tab}
        onChange={(value) => setTab(value as 'tasks' | 'calendar')}
        options={[{ value: 'tasks', label: '周期任务' }, { value: 'calendar', label: '节假日日历' }]}
      />

      {tab === 'tasks' && (
        <section className="panel admin-card stack">
          <div className="admin-section-head">
            <h2>全部周期任务（{data?.items.length ?? 0} 条）</h2>
            <span className="muted">工作日周期会自动跳过法定节假日，调休上班日照常执行</span>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table admin-automation-table">
              <thead><tr><th>ID</th><th>任务 / 说明</th><th>所属用户</th><th>周期</th><th>收件人</th><th>状态</th><th>下次执行</th><th>上次结果</th><th>操作</th></tr></thead>
              <tbody>
                {!data?.items.length && <EmptyRow cols={9} text="暂无周期任务，可在智能助手里说「每个工作日 19 点汇总文档发到我邮箱」" />}
                {data?.items.map((item) => (
                  <tr key={item.id}>
                    <td>#{item.id}</td>
                    <td><strong>{item.title}</strong><span className="muted admin-action-code">{item.task}</span></td>
                    <td>{item.owner_email || `用户 ${item.user_id}`}</td>
                    <td><span className="status-pill">{item.schedule_text}</span></td>
                    <td>{item.recipients}</td>
                    <td><span className={`status-pill ${item.enabled ? '' : 'danger'}`}>{item.enabled ? '启用' : '停用'}</span></td>
                    <td>{item.next_run_text || '待执行'}</td>
                    <td>{item.last_result || '—'}</td>
                    <td>
                      <div className="admin-actions">
                        <Button onClick={() => openEdit(item)}>编辑</Button>
                        <Button onClick={() => void toggleEnabled(item)}>{item.enabled ? '停用' : '启用'}</Button>
                        <Button danger onClick={() => setRemoving(item)}>删除</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'calendar' && calendar && (
        <>
          <section className="panel admin-card stack">
            <h2>日历数据来源</h2>
            <p className="muted">今天是 {calendar.today} · {calendar.today_label}；数据覆盖 {calendar.min_year}–{calendar.max_year} 年。</p>
            <div className="admin-calendar-sources">{calendar.sources.map((item) => <span key={item} className="status-pill">{item}</span>)}</div>
            {calendar.status?.warning && <p className="admin-toast danger">{calendar.status.warning}</p>}
            {calendar.next_holiday && <p className="muted">下一个法定节假日：{calendar.next_holiday.date}（{calendar.next_holiday.weekday}）{calendar.next_holiday.name}</p>}
          </section>
          <section className="panel admin-card stack">
            <h2>法定节假日（未来 400 天）</h2>
            <div className="admin-calendar-groups">
              {calendar.holiday_groups.map((group) => (
                <div key={`${group.start}-${group.name}`} className="admin-calendar-group">
                  <strong>{group.name}</strong>
                  <span className="muted">{group.start} ~ {group.end} · {group.days} 天</span>
                </div>
              ))}
            </div>
            <h2>调休上班日（周末但需执行工作日任务）</h2>
            <div className="admin-calendar-groups">
              {calendar.makeup_workdays.map((row) => (
                <div key={row.date} className="admin-calendar-group">
                  <strong>{row.date}</strong><span className="muted">{row.weekday} · {row.name}</span>
                </div>
              ))}
            </div>
          </section>
          <section className="panel admin-card stack">
            <h2>自定义覆盖日期</h2>
            <p className="muted">用于官方数据尚未发布的年份或企业特殊安排。填写 YYYY-MM-DD，多个日期用换行、逗号或空格分隔；放假日会跳过工作日任务，调休上班日会照常执行。</p>
            <div className="admin-form-grid admin-calendar-editor">
              <label>额外放假日 / 强制跳过<Input.TextArea rows={4} value={holidayText} onChange={(e) => setHolidayText(e.target.value)} placeholder={'2028-01-01\n2028-01-02'} /></label>
              <label>额外调休上班日<Input.TextArea rows={4} value={workdayText} onChange={(e) => setWorkdayText(e.target.value)} placeholder="2028-01-08" /></label>
            </div>
            <div className="admin-actions"><Button type="primary" disabled={busy} onClick={() => void saveCalendar()}>保存覆盖日期</Button></div>
          </section>
        </>
      )}

      <Modal
        open={editing !== null}
        title={`编辑周期任务 #${editing?.id ?? ''}`}
        onCancel={() => setEditing(null)}
        footer={null}
        width={680}
        destroyOnHidden
      >
        <div className="admin-form-grid admin-automation-form">
          <label>任务标题<Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
          <label>执行时间（北京时间 HH:MM）<Input value={draft.time_of_day} onChange={(e) => setDraft({ ...draft, time_of_day: e.target.value })} /></label>
          <label>执行频率
            <SearchSelect value={draft.frequency} options={frequencyOptions} onChange={(value) => { setDraft({ ...draft, frequency: value }); setPreview(null) }} />
          </label>
          <label>节假日策略
            <SearchSelect value={draft.holiday_policy} options={policyOptions} onChange={(value) => { setDraft({ ...draft, holiday_policy: value }); setPreview(null) }} />
          </label>
          {draft.frequency === 'weekly' && (
            <label className="admin-automation-wide">每周执行的星期
              <Checkbox.Group
                options={(options?.weekday_labels || ['周一', '周二', '周三', '周四', '周五', '周六', '周日']).map((label, index) => ({ label, value: index }))}
                value={draft.weekdays}
                onChange={(values) => { setDraft({ ...draft, weekdays: values as number[] }); setPreview(null) }}
              />
            </label>
          )}
          {(draft.frequency === 'monthly' || draft.frequency === 'yearly') && (
            <label>每月/每年几号（1-31）<Input value={draft.day_of_month} onChange={(e) => setDraft({ ...draft, day_of_month: e.target.value })} /></label>
          )}
          {draft.frequency === 'yearly' && (
            <label>每年几月（1-12）<Input value={draft.month_of_year} onChange={(e) => setDraft({ ...draft, month_of_year: e.target.value })} /></label>
          )}
          <label className="admin-automation-wide">任务说明<Input.TextArea rows={3} value={draft.task} onChange={(e) => setDraft({ ...draft, task: e.target.value })} /></label>
          <label className="admin-automation-wide">收件邮箱（逗号分隔）<Input value={draft.recipients} onChange={(e) => setDraft({ ...draft, recipients: e.target.value })} /></label>
          <label className="admin-automation-wide"><Checkbox checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}>启用该周期任务</Checkbox></label>
        </div>
        <div className="admin-automation-preview">
          <Button disabled={busy} onClick={() => void doPreview()}>预览未来 5 次执行</Button>
          {preview && (
            <div className="admin-calendar-groups">
              {preview.runs.map((row) => (
                <div key={row.at} className="admin-calendar-group"><strong>{row.text}</strong><span className="muted">{row.label}</span></div>
              ))}
            </div>
          )}
        </div>
        <div className="admin-actions admin-automation-save">
          <Button onClick={() => setEditing(null)}>取消</Button>
          <Button type="primary" disabled={busy} onClick={() => void saveEdit()}>保存并重算下次执行</Button>
        </div>
      </Modal>

      {removing && (
        <ConfirmDialog
          title="删除周期任务"
          body={`确定删除「${removing.title}」吗？删除后不会再执行，历史邮件与调用记录不受影响。`}
          confirmText="删除"
          onCancel={() => setRemoving(null)}
          onConfirm={() => void removeItem()}
        />
      )}
    </div>
  )
}
