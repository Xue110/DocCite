import { useEffect, useState } from 'react'
import { Button, Input } from 'antd'
import { HardDrive, RefreshCw, Zap } from 'lucide-react'
import { ConfirmDialog, PageHead, Toast } from '@/components/Parts'
import { api, type StorageTestResult, type VisionStats } from '@shared/api'
import { ServiceMonitor } from '@/components/ServiceMonitor'

export const EMPTY_STORAGE_FORM = { oss_bucket: '', oss_endpoint: '', oss_prefix: 'vision', oss_custom_domain: '' }

export const EMPTY_STORAGE_SECRETS = { oss_access_key_id: '', oss_access_key_secret: '' }

export function StorageAdminPage() {
  const [stats, setStats] = useState<VisionStats | null>(null)
  const [form, setForm] = useState(EMPTY_STORAGE_FORM)
  const [secrets, setSecrets] = useState(EMPTY_STORAGE_SECRETS)
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [busy, setBusy] = useState('')
  const [testResult, setTestResult] = useState<StorageTestResult | null>(null)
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
    const next = await api.adminStorageStats()
    setStats(next)
    setForm({
      oss_bucket: String(next.settings.oss_bucket || ''),
      oss_endpoint: String(next.settings.oss_endpoint || ''),
      oss_prefix: String(next.settings.oss_prefix || 'vision'),
      oss_custom_domain: String(next.settings.oss_custom_domain || ''),
    })
  }

  useEffect(() => {
    load().catch((err) => notify(err instanceof Error ? err.message : '图片存储状态加载失败', 'danger'))
  }, [])

  async function saveConfig() {
    setBusy('save')
    try {
      await api.saveStorageConfig({ ...form, ...secrets })
      setSecrets(EMPTY_STORAGE_SECRETS)
      await load()
      notify('图片存储配置已保存到数据库，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function testService() {
    setBusy('test')
    try {
      const result = await api.testStorageService()
      setTestResult(result)
      await load()
      notify(result.ok ? '对象存储连通性测试通过。' : '对象存储尚未就绪，请查看下方测试结果。', result.ok ? 'ok' : 'danger')
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  const capabilities = stats?.capabilities
  const settings = stats?.settings
  const masked = (key: string) => String(settings?.[key] ?? '')

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead
        icon={<HardDrive size={22} />}
        title="图片存储"
        desc="阿里云 OSS 配置保存在数据库，负责智能问答里的图片上传与访问；这里只监测上传调用，视觉识别配置见「视觉识别服务」页。"
        extra={<Button disabled={busy === 'refresh'} onClick={async () => {
          setBusy('refresh')
          try { await load(); notify('已刷新运行状态。') } catch (err) { notify(err instanceof Error ? err.message : '刷新失败', 'danger') } finally { setBusy('') }
        }}><RefreshCw size={15} />刷新</Button>}
      />

      <div className="vision-status-row">
        <span className={`vision-engine-chip ${capabilities?.oss_ready ? 'oss' : ''}`}>
          <i className="vision-engine-dot" />对象存储 OSS · {capabilities?.oss_ready ? '已就绪' : '未配置'}
        </span>
        <span className="vision-engine-chip"><i className="vision-engine-dot" />存储桶：{String(settings?.oss_bucket || '') || '未设置'}</span>
        <span className="vision-engine-chip"><i className="vision-engine-dot" />目录前缀：{String(settings?.oss_prefix || '') || 'vision'}</span>
      </div>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>阿里云 OSS 配置</h2>
            <p className="muted">
              OSS：{settings?.oss_configured ? `已配置 ${masked('oss_access_key_id_masked')}` : '未配置'} ·
              密钥留空表示不修改
            </p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>OSS AccessKey ID（留空不修改）
            <Input.Password value={secrets.oss_access_key_id} onChange={(e) => setSecrets({ ...secrets, oss_access_key_id: e.target.value })} placeholder={masked('oss_access_key_id_masked') || '尚未配置'} />
          </label>
          <label>OSS AccessKey Secret（留空不修改）
            <Input.Password value={secrets.oss_access_key_secret} onChange={(e) => setSecrets({ ...secrets, oss_access_key_secret: e.target.value })} placeholder={masked('oss_access_key_secret_masked') || '尚未配置'} />
          </label>
          <label>Bucket 名称<Input value={form.oss_bucket} onChange={(e) => setForm({ ...form, oss_bucket: e.target.value })} placeholder="如 doccite-vision" /></label>
          <label>Endpoint<Input value={form.oss_endpoint} onChange={(e) => setForm({ ...form, oss_endpoint: e.target.value })} placeholder="oss-cn-shanghai.aliyuncs.com" /></label>
          <label>存储目录前缀<Input value={form.oss_prefix} onChange={(e) => setForm({ ...form, oss_prefix: e.target.value })} placeholder="vision" /></label>
          <label>自定义域名（可选）<Input value={form.oss_custom_domain} onChange={(e) => setForm({ ...form, oss_custom_domain: e.target.value })} placeholder="https://cdn.example.com" /></label>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'save'} onClick={saveConfig}>保存配置</Button>
          <Button disabled={busy === 'test'} onClick={testService}><Zap size={15} />测试连通性</Button>
          <Button type="primary" danger   onClick={() => setConfirmClear(true)}>清空存储密钥</Button>
        </div>
        {testResult && (
          <div className="vision-test-grid single">
            <div className={`vision-test-item ${testResult.oss.ok ? 'ok' : 'fail'}`}>
              <strong>对象存储 OSS</strong>
              <span className={`status-pill ${testResult.oss.ok ? 'ok' : 'disabled'}`}>{testResult.oss.ok ? '通过' : '未就绪'}</span>
              <p className="muted">{testResult.oss.ok ? `写入正常${testResult.oss.latency_ms ? ` · ${testResult.oss.latency_ms}ms` : ''}` : testResult.oss.error || '未通过'}</p>
            </div>
          </div>
        )}
      </section>

      <ServiceMonitor
        stats={stats}
        kpis={[
          { label: '上传次数', value: stats?.total ?? 0 },
          { label: '成功率', value: stats ? `${stats.success_rate}%` : '-' },
          { label: '平均耗时', value: stats ? `${stats.avg_latency_ms}ms` : '-' },
          { label: '失败次数', value: stats?.errors ?? 0 },
        ]}
        logTitle="最近上传记录"
        logDesc="图片上传与对象存储连通性测试的真实调用记录，最多显示 50 条。"
      />

      {confirmClear && (
        <ConfirmDialog
          title="确认清空存储密钥"
          body="将清空阿里云 OSS 的 AccessKey ID 与 AccessKey Secret，清空后图片上传与识别读图都会停止，需要重新填写。视觉识别配置不受影响。"
          confirmText="确认清空"
          onCancel={() => setConfirmClear(false)}
          onConfirm={async () => {
            try {
              await api.saveStorageConfig({ clear_storage_keys: true })
              setSecrets(EMPTY_STORAGE_SECRETS)
              await load()
              setConfirmClear(false)
              notify('存储密钥已清空。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '清空失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}
