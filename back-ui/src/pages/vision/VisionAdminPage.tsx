import { useEffect, useState } from 'react'
import { Button, Input } from 'antd'
import { Camera, RefreshCw, Zap } from 'lucide-react'
import { SearchSelect } from '@shared/components/SearchSelect'
import { ConfirmDialog, PageHead, Toast } from '@/components/Parts'
import { api, type VisionStats, type VisionTestResult } from '@shared/api'
import { VISION_ENGINE_LABEL } from '@/utils/labels'
import { ServiceMonitor } from '@/components/ServiceMonitor'

export const EMPTY_VISION_FORM = { vision_engine: 'auto', vision_model: '' }

export const EMPTY_VISION_SECRETS = { baidu_vision_api_key: '', baidu_vision_secret_key: '' }

export function VisionAdminPage() {
  const [stats, setStats] = useState<VisionStats | null>(null)
  const [form, setForm] = useState(EMPTY_VISION_FORM)
  const [secrets, setSecrets] = useState(EMPTY_VISION_SECRETS)
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [busy, setBusy] = useState('')
  const [testResult, setTestResult] = useState<VisionTestResult | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  async function load() {
    const next = await api.adminVisionStats()
    setStats(next)
    setForm({
      vision_engine: String(next.settings.vision_engine || 'auto'),
      vision_model: String(next.settings.vision_model || ''),
    })
  }

  useEffect(() => {
    load().catch((err) => notify(err instanceof Error ? err.message : '视觉服务状态加载失败', 'danger'))
  }, [])

  async function saveConfig() {
    setBusy('save')
    try {
      await api.saveVisionConfig({ ...form, ...secrets })
      setSecrets(EMPTY_VISION_SECRETS)
      await load()
      notify('视觉识别服务配置已保存到数据库，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function testServices() {
    setBusy('test')
    try {
      const result = await api.testVisionServices()
      setTestResult(result)
      await load()
      notify(result.ok ? '视觉服务连通性测试通过。' : '视觉服务尚未就绪，请查看下方测试结果。', result.ok ? 'ok' : 'danger')
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  const capabilities = stats?.capabilities
  const settings = stats?.settings
  const masked = (key: string) => String(settings?.[key] ?? '')
  const engineChips = [
    { key: 'baidu', label: '百度视觉 API', ok: capabilities?.baidu_ready },
    { key: 'llm', label: '视觉大模型', ok: capabilities?.llm_ready },
  ]

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead
        icon={<Camera size={22} />}
        title="视觉识别服务"
        desc="识别引擎、视觉模型与百度视觉密钥保存在数据库；这里只监测图像识别与图文问答调用，图片存储见「图片存储」页。"
        extra={<Button disabled={busy === 'refresh'} onClick={async () => {
          setBusy('refresh')
          try { await load(); notify('已刷新运行状态。') } catch (err) { notify(err instanceof Error ? err.message : '刷新失败', 'danger') } finally { setBusy('') }
        }}><RefreshCw size={15} />刷新</Button>}
      />

      <div className="vision-status-row">
        {engineChips.map((item) => (
          <span key={item.key} className={`vision-engine-chip ${item.ok ? item.key : ''}`}>
            <i className="vision-engine-dot" />{item.label} · {item.ok ? '已就绪' : '未配置'}
          </span>
        ))}
        <span className="vision-engine-chip"><i className="vision-engine-dot" />当前识别引擎：{VISION_ENGINE_LABEL[capabilities?.active_engine || 'unconfigured'] || capabilities?.active_engine}</span>
      </div>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>识别引擎与密钥</h2>
            <p className="muted">
              百度视觉：{settings?.baidu_vision_configured ? `已配置 ${masked('baidu_vision_api_key_masked')}` : '未配置'} ·
              密钥留空表示不修改
            </p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>识别引擎
            <SearchSelect
              value={form.vision_engine}
              options={[
                { value: 'auto', label: '自动（百度视觉优先）' },
                { value: 'baidu', label: '百度视觉 API' },
                { value: 'llm', label: '多模态大模型' },
              ]}
              onChange={(value) => setForm({ ...form, vision_engine: value })}
            />
          </label>
          <label>视觉模型（VLM）
            <Input value={form.vision_model} onChange={(e) => setForm({ ...form, vision_model: e.target.value })} placeholder="如 qwen-vl-max" />
          </label>
          <label>百度视觉 API Key（留空不修改）
            <Input.Password value={secrets.baidu_vision_api_key} onChange={(e) => setSecrets({ ...secrets, baidu_vision_api_key: e.target.value })} placeholder={masked('baidu_vision_api_key_masked') || '尚未配置'} />
          </label>
          <label>百度视觉 Secret Key（留空不修改）
            <Input.Password value={secrets.baidu_vision_secret_key} onChange={(e) => setSecrets({ ...secrets, baidu_vision_secret_key: e.target.value })} placeholder={masked('baidu_vision_secret_key_masked') || '尚未配置'} />
          </label>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'save'} onClick={saveConfig}>保存配置</Button>
          <Button disabled={busy === 'test'} onClick={testServices}><Zap size={15} />测试连通性</Button>
          <Button type="primary" danger   onClick={() => setConfirmClear(true)}>清空视觉密钥</Button>
        </div>
        {testResult && (
          <div className="vision-test-grid single">
            {(['baidu', 'vision_model'] as const).map((key) => {
              const item = testResult[key]
              return (
                <div key={key} className={`vision-test-item ${item.ok ? 'ok' : 'fail'}`}>
                  <strong>{{ baidu: '百度视觉鉴权', vision_model: '视觉模型' }[key]}</strong>
                  <span className={`status-pill ${item.ok ? 'ok' : 'disabled'}`}>{item.ok ? '通过' : '未就绪'}</span>
                  <p className="muted">{item.ok ? `连通正常${'latency_ms' in item && item.latency_ms ? ` · ${item.latency_ms}ms` : ''}` : item.error || '未通过'}</p>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <ServiceMonitor
        stats={stats}
        kpiClass="kpi-5"
        kpis={[
          { label: '总调用', value: stats?.total ?? 0 },
          { label: '成功率', value: stats ? `${stats.success_rate}%` : '-' },
          { label: '平均耗时', value: stats ? `${stats.avg_latency_ms}ms` : '-' },
          { label: '图像识别', value: stats?.detect_count ?? 0 },
          { label: '图文问答', value: stats?.chat_count ?? 0 },
        ]}
        logTitle="最近识别调用"
        logDesc="图像识别、图文问答与视觉服务连通性测试的真实调用记录，最多显示 50 条。"
      />

      {confirmClear && (
        <ConfirmDialog
          title="确认清空视觉密钥"
          body="将清空百度视觉 API Key 与 Secret Key，清空后真实图像识别会停止，需要重新填写。图片存储的 OSS 配置不受影响。"
          confirmText="确认清空"
          onCancel={() => setConfirmClear(false)}
          onConfirm={async () => {
            try {
              await api.saveVisionConfig({ clear_vision_keys: true })
              setSecrets(EMPTY_VISION_SECRETS)
              await load()
              setConfirmClear(false)
              notify('视觉密钥已清空。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '清空失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}
