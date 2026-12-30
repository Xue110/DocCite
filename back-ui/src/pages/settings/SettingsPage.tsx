import { useEffect, useState } from 'react'
import { Button, Checkbox, Input } from 'antd'
import { KeyRound } from 'lucide-react'
import { SearchSelect } from '@shared/components/SearchSelect'
import { ConfirmDialog, EmptyRow, PageHead, Toast } from '@/components/Parts'
import { api, type AdminSettings, type ModelCatalogItem } from '@shared/api'
import { SOURCE_LABEL } from '@/utils/labels'

export function catalogFromSettings(form: AdminSettings): ModelCatalogItem[] {
  if (form.llm_model_catalog?.length) return form.llm_model_catalog
  const ids = form.llm_models?.length ? form.llm_models : [form.llm_model].filter(Boolean)
  return ids.map((id) => ({
    id,
    name: id,
    source: 'cloud',
    base_url: form.llm_base_url,
    enabled: true,
  }))
}

export function SettingsPage() {
  const [form, setForm] = useState<AdminSettings | null>(null)
  const [catalog, setCatalog] = useState<ModelCatalogItem[]>([])
  const [apiKey, setApiKey] = useState('')
  const [draft, setDraft] = useState({ id: '', name: '', source: 'local' as ModelCatalogItem['source'], base_url: '' })
  const [modelQuery, setModelQuery] = useState('')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'ok' | 'danger'>('ok')
  const [confirmClear, setConfirmClear] = useState(false)
  const [busy, setBusy] = useState('')
  const [smtpPassword, setSmtpPassword] = useState('')
  const [testTo, setTestTo] = useState('')
  const [webhookUrl, setWebhookUrl] = useState('')

  function notify(text: string, nextTone: 'ok' | 'danger' = 'ok') {
    setTone(nextTone)
    setToast(text)
  }

  async function load() {
    const settings = await api.adminSettings()
    setForm(settings)
    setCatalog(catalogFromSettings(settings))
  }

  useEffect(() => {
    load().catch((err) => notify(err instanceof Error ? err.message : '配置加载失败', 'danger'))
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  if (!form) return <p className="muted">加载配置中...</p>

  const visibleModels = catalog.filter((item) => {
    const keyword = modelQuery.trim().toLowerCase()
    const hit = !keyword || `${item.id} ${item.name} ${item.base_url}`.toLowerCase().includes(keyword)
    return hit && (sourceFilter === 'all' || item.source === sourceFilter)
  })

  function updateCatalog(next: ModelCatalogItem[]) {
    setCatalog(next)
    const enabled = next.filter((item) => item.enabled).map((item) => item.id)
    const fallback = enabled[0] || form!.llm_model
    setForm({ ...form!, llm_models: enabled.length ? enabled : [fallback], llm_model: enabled.includes(form!.llm_model) ? form!.llm_model : fallback })
  }

  async function saveSmtp() {
    setBusy('smtp')
    try {
      const saved = await api.saveSettings({
        smtp_host: form!.smtp_host,
        smtp_port: form!.smtp_port,
        smtp_username: form!.smtp_username,
        smtp_password: smtpPassword,
        smtp_from: form!.smtp_from,
        smtp_security: form!.smtp_security,
      })
      setForm(saved)
      setSmtpPassword('')
      notify('邮件配置已保存，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function testSmtp() {
    setBusy('smtp-test')
    try {
      const result = await api.testEmail(testTo.trim())
      notify(`测试邮件已发送到 ${result.to}，请查收。`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试邮件发送失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function saveWebhook() {
    setBusy('webhook')
    try {
      const saved = await api.saveSettings({ webhook_url: webhookUrl.trim() })
      setForm(saved)
      setWebhookUrl('')
      notify('群机器人配置已保存，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function testWebhook() {
    setBusy('webhook-test')
    try {
      await api.testWebhook()
      notify('测试消息已发送到群，请查看群消息。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试推送失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function saveConfig() {
    setBusy('save')
    try {
      const enabled = catalog.filter((item) => item.enabled).map((item) => item.id)
      const saved = await api.saveSettings({
        llm_api_key: apiKey,
        llm_base_url: form!.llm_base_url,
        llm_model: form!.llm_model,
        llm_models: enabled.length ? enabled : [form!.llm_model],
        llm_model_catalog: catalog,
        llm_input_price_per_million: form!.llm_input_price_per_million,
        llm_output_price_per_million: form!.llm_output_price_per_million,
        llm_cached_input_price_per_million: form!.llm_cached_input_price_per_million,
        llm_cheap_model: form!.llm_cheap_model || '',
        llm_cheap_input_price_per_million: form!.llm_cheap_input_price_per_million,
        llm_cheap_output_price_per_million: form!.llm_cheap_output_price_per_million,
        llm_economy_tasks: form!.llm_economy_tasks || [],
        rag_hybrid_alpha: form!.rag_hybrid_alpha,
        rag_top_k: form!.rag_top_k,
        rag_min_score: form!.rag_min_score,
        agent_max_steps: form!.agent_max_steps,
        system_prompt: form!.system_prompt,
        site_name: form!.site_name,
        allow_registration: form!.allow_registration,
        embedding_provider: form!.embedding_provider || 'local',
        embedding_model: form!.embedding_model || '',
        embedding_base_url: form!.embedding_base_url || '',
        monthly_budget_yuan: form!.monthly_budget_yuan || 0,
        llm_retry_max: form!.llm_retry_max ?? 2,
      })
      setForm(saved)
      setCatalog(catalogFromSettings(saved))
      setApiKey('')
      notify('配置已保存到数据库，立即生效。')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'danger')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="admin-page">
      <Toast text={toast} tone={tone} />
      <PageHead icon={<KeyRound size={22} />} title="模型与密钥" desc="密钥、默认模型和可用模型都保存在数据库。模型目录按表格维护，后续可继续接入本地模型。" />
      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>接入配置</h2>
            <p className="muted">当前状态：{form.llm_configured ? `已配置 ${form.llm_api_key_masked}` : '未配置，正在使用演示模型'}</p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>站点名称<Input value={form.site_name} onChange={(e) => setForm({ ...form, site_name: e.target.value })} /></label>
          <label>API Key（留空表示不修改）
            <Input.Password value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={form.llm_api_key_masked || '尚未配置'} />
          </label>
          <label>Base URL<Input value={form.llm_base_url} onChange={(e) => setForm({ ...form, llm_base_url: e.target.value })} /></label>
          <label>默认模型
            <SearchSelect
              value={form.llm_model}
              options={catalog.filter((item) => item.enabled || item.id === form.llm_model).map((item) => ({ value: item.id, label: item.name || item.id }))}
              onChange={(nextId) => {
                const next = catalog.map((item) => item.id === nextId ? { ...item, enabled: true } : item)
                setCatalog(next)
                setForm({ ...form, llm_model: nextId, llm_models: next.filter((item) => item.enabled).map((item) => item.id) })
                notify(`默认模型已切换为 ${nextId}，保存后生效。`)
              }}
            />
          </label>
          <label>输入单价 / 百万 token<Input type="number" step="0.001" value={form.llm_input_price_per_million} onChange={(e) => setForm({ ...form, llm_input_price_per_million: Number(e.target.value) })} /></label>
          <label>输出单价 / 百万 token<Input type="number" step="0.001" value={form.llm_output_price_per_million} onChange={(e) => setForm({ ...form, llm_output_price_per_million: Number(e.target.value) })} /></label>
          <label>命中缓存输入单价 / 百万 token<Input type="number" step="0.001" value={form.llm_cached_input_price_per_million} onChange={(e) => setForm({ ...form, llm_cached_input_price_per_million: Number(e.target.value) })} /></label>
          <label>便宜模型（省钱路由）
            <SearchSelect
              value={form.llm_cheap_model || ''}
              placeholder="不使用（全部走默认模型）"
              options={[
                { value: '', label: '不使用（全部走默认模型）' },
                ...catalog.filter((item) => item.enabled).map((item) => ({ value: item.id, label: item.name || item.id })),
              ]}
              onChange={(value) => setForm({ ...form, llm_cheap_model: value })}
            />
          </label>
          <label>便宜模型输入单价 / 百万 token<Input type="number" step="0.001" value={form.llm_cheap_input_price_per_million} onChange={(e) => setForm({ ...form, llm_cheap_input_price_per_million: Number(e.target.value) })} /></label>
          <label>便宜模型输出单价 / 百万 token<Input type="number" step="0.001" value={form.llm_cheap_output_price_per_million} onChange={(e) => setForm({ ...form, llm_cheap_output_price_per_million: Number(e.target.value) })} /></label>
          <label>混合检索语义权重（0-1）
            <Input type="number" step="0.05" min={0} max={1} value={form.rag_hybrid_alpha} onChange={(e) => setForm({ ...form, rag_hybrid_alpha: Number(e.target.value) })} />
          </label>
        </div>
        <div className="admin-economy-tasks">
          <span className="muted">以下任务改用便宜模型（其余仍走默认强模型）：</span>
          {Object.entries(form.economy_task_labels || {}).map(([key, label]) => {
            const active = (form.llm_economy_tasks || []).includes(key)
            return (
              <Checkbox
                key={key}
                className={`admin-task-check ${active ? 'active' : ''}`}
                checked={active}
                onChange={() => {
                  const current = form.llm_economy_tasks || []
                  setForm({ ...form, llm_economy_tasks: active ? current.filter((item) => item !== key) : [...current, key] })
                }}
              >
                {label}
              </Checkbox>
            )
          })}
        </div>
        <p className="muted">单价用于把每次调用的 token 用量折算成费用，单位是「元 / 百万 token」。默认值对应千帆 DeepSeek-V4-Pro 折后价（输入 3、缓存命中 0.025、输出 6）；换了模型或云厂商后请按实际账单单价修改，费用按 token 估算，最终以云厂商账单为准。混合检索权重是语义相似度占比，其余由关键词得分补齐（例如 0.65 表示语义 65% + 关键词 35%）。</p>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>模型目录</h2>
            <p className="muted">启用后的模型会出现在前台智能问答和知识问答中。本地模型可先登记接口地址。</p>
          </div>
          <Button disabled={busy === 'refresh'} onClick={async () => {
            setBusy('refresh')
            try {
              const result = await api.adminModels()
              let added = 0
              const next = [...catalog]
              for (const id of result.models) {
                if (!next.some((item) => item.id === id)) {
                  next.push({ id, name: id, source: 'cloud', base_url: form.llm_base_url, enabled: false })
                  added += 1
                }
              }
              setCatalog(next)
              notify(added ? `已刷新供应商列表，新增 ${added} 个模型，保存后生效。` : '供应商列表已是最新。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '模型列表加载失败', 'danger')
            } finally {
              setBusy('')
            }
          }}>刷新供应商列表</Button>
        </div>
        <div className="admin-toolbar">
          <Input value={modelQuery} onChange={(e) => setModelQuery(e.target.value)} placeholder="搜索模型标识、名称或接口地址" />
          <SearchSelect
            value={sourceFilter}
            options={[
              { value: 'all', label: '全部来源' },
              { value: 'cloud', label: '云端供应商' },
              { value: 'local', label: '本地模型' },
              { value: 'custom', label: '自定义' },
            ]}
            onChange={setSourceFilter}
          />
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>模型标识</th>
                <th>显示名称</th>
                <th>来源</th>
                <th>接口地址</th>
                <th>单价（输入 / 输出）</th>
                <th>启用</th>
                <th>默认</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleModels.length === 0 && <EmptyRow cols={8} text="没有匹配的模型" />}
              {visibleModels.map((item) => (
                <tr key={item.id}>
                  <td><code>{item.id}</code></td>
                  <td>{item.name || item.id}</td>
                  <td><span className={`status-pill ${item.source}`}>{SOURCE_LABEL[item.source] || item.source}</span></td>
                  <td className="admin-ellipsis">{item.base_url || form.llm_base_url || '-'}</td>
                  <td>
                    <div className="catalog-prices">
                      <Input type="number" step="0.001" size="small" value={item.input_price_per_million ?? ''} placeholder="输入价" onChange={(e) => updateCatalog(catalog.map((row) => row.id === item.id ? { ...row, input_price_per_million: e.target.value === '' ? null : Number(e.target.value) } : row))} />
                      <Input type="number" step="0.001" size="small" value={item.output_price_per_million ?? ''} placeholder="输出价" onChange={(e) => updateCatalog(catalog.map((row) => row.id === item.id ? { ...row, output_price_per_million: e.target.value === '' ? null : Number(e.target.value) } : row))} />
                    </div>
                  </td>
                  <td>
                    <Checkbox
                      className="admin-check"
                      checked={item.enabled}
                      onChange={(e) => {
                        if (!e.target.checked && item.id === form.llm_model) {
                          notify('默认模型不能停用，请先切换默认模型。', 'danger')
                          return
                        }
                        updateCatalog(catalog.map((row) => row.id === item.id ? { ...row, enabled: e.target.checked } : row))
                        notify(e.target.checked ? `已启用 ${item.id}，保存后前台可切换。` : `已停用 ${item.id}，保存后生效。`)
                      }}
                    >
                      {item.enabled ? '启用' : '停用'}
                    </Checkbox>
                  </td>
                  <td>{item.id === form.llm_model ? <span className="status-pill ok">默认</span> : '-'}</td>
                  <td className="admin-actions">
                    <Button disabled={item.id === form.llm_model} onClick={() => {
                      const next = catalog.map((row) => row.id === item.id ? { ...row, enabled: true } : row)
                      setCatalog(next)
                      setForm({ ...form, llm_model: item.id, llm_models: next.filter((row) => row.enabled).map((row) => row.id) })
                      notify(`已将 ${item.id} 设为默认模型，保存后生效。`)
                    }}>设为默认</Button>
                    <Button type="primary" danger   disabled={item.id === form.llm_model} onClick={() => {
                      updateCatalog(catalog.filter((row) => row.id !== item.id))
                      notify(`已从目录移除 ${item.id}，保存后生效。`)
                    }}>移除</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="admin-add-grid">
          <Input value={draft.id} onChange={(e) => setDraft({ ...draft, id: e.target.value })} placeholder="模型标识，如 qwen2.5:7b" />
          <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="显示名称" />
          <SearchSelect
            value={draft.source}
            options={[
              { value: 'cloud', label: '云端供应商' },
              { value: 'local', label: '本地模型' },
              { value: 'custom', label: '自定义' },
            ]}
            onChange={(value) => setDraft({ ...draft, source: value as ModelCatalogItem['source'] })}
          />
          <Input value={draft.base_url} onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} placeholder="接口地址，本地模型可填写" />
          <Button onClick={() => {
            const id = draft.id.trim()
            if (!id) {
              notify('请填写模型标识。', 'danger')
              return
            }
            if (catalog.some((item) => item.id === id)) {
              notify('该模型已在目录中。', 'danger')
              return
            }
            const next = [...catalog, {
              id,
              name: draft.name.trim() || id,
              source: draft.source,
              base_url: draft.base_url.trim() || form.llm_base_url,
              enabled: true,
            }]
            updateCatalog(next)
            setDraft({ id: '', name: '', source: 'local', base_url: '' })
            notify(`已添加模型 ${id}，保存后生效。`)
          }}>添加模型</Button>
        </div>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>检索与提示词</h2>
            <p className="muted">这些参数会影响知识问答召回和拒答。</p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>检索条数<Input type="number" value={form.rag_top_k} onChange={(e) => setForm({ ...form, rag_top_k: Number(e.target.value) })} /></label>
          <label>拒答阈值<Input type="number" step="0.01" value={form.rag_min_score} onChange={(e) => setForm({ ...form, rag_min_score: Number(e.target.value) })} /></label>
          <label>智能助手最大步数<Input type="number" value={form.agent_max_steps} onChange={(e) => setForm({ ...form, agent_max_steps: Number(e.target.value) })} /></label>
          <label>月度预算上限（元，0 为不限）<Input type="number" step="1" value={form.monthly_budget_yuan} onChange={(e) => setForm({ ...form, monthly_budget_yuan: Number(e.target.value) })} /></label>
          <label>模型瞬态重试次数（0-3）<Input type="number" min={0} max={3} value={form.llm_retry_max} onChange={(e) => setForm({ ...form, llm_retry_max: Number(e.target.value) })} /></label>
        </div>
        <div className="admin-form-grid">
          <label>语义向量服务<SearchSelect value={form.embedding_provider || 'local'} options={[{ value: 'local', label: '本地向量（不依赖外部服务）' }, { value: 'remote', label: '远程 Embedding（OpenAI 兼容 /embeddings）' }, { value: 'auto', label: '自动（有模型时走远程）' }]} onChange={(v) => setForm({ ...form, embedding_provider: v })} /></label>
          <label>Embedding 模型<Input value={form.embedding_model || ''} onChange={(e) => setForm({ ...form, embedding_model: e.target.value })} placeholder="例如 embedding-v1 / bge-large-zh-v1.5" /></label>
          <label>Embedding 接口地址<Input value={form.embedding_base_url || ''} onChange={(e) => setForm({ ...form, embedding_base_url: e.target.value })} placeholder="留空则沿用 LLM Base URL" /></label>
        </div>
        <p className="muted">当前向量配置：<code>{form.embedding_profile || 'local:hash-v1'}</code>。切换 Embedding 模型后请在「文档分类管理」里点击「重建过期向量索引」，或直接调用后台重建接口。</p>
        <label>系统提示词<Input.TextArea value={form.system_prompt} onChange={(e) => setForm({ ...form, system_prompt: e.target.value })} /></label>
        <div className="admin-form-grid">
          <div className="admin-check">
            <Checkbox checked={form.allow_registration} onChange={(e) => setForm({ ...form, allow_registration: e.target.checked })}>
              允许前台自助注册（默认关闭，账号由管理员统一开通）
            </Checkbox>
          </div>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'save'} onClick={saveConfig}>保存配置</Button>
          <Button disabled={busy === 'test'} onClick={async () => {
            setBusy('test')
            try {
              const result = await api.testSettings()
              notify(`${result.mock_llm ? '演示模型' : result.model} 连接成功 · ${result.preview} · ${result.latency_ms}ms`)
            } catch (err) {
              notify(err instanceof Error ? err.message : '测试失败', 'danger')
            } finally {
              setBusy('')
            }
          }}>测试连接</Button>
          <Button type="primary" danger   onClick={() => {
            setConfirmClear(true)
            notify('清空密钥需要二次确认。', 'danger')
          }}>清空密钥</Button>
        </div>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>邮件通知（SMTP）</h2>
            <p className="muted">
              当前状态：
              {form.smtp_configured
                ? `已配置 ${form.smtp_from || form.smtp_username}`
                : '未配置，智能助手暂时无法发送邮件或创建定时提醒'}
            </p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>SMTP 服务器<Input value={form.smtp_host} onChange={(e) => setForm({ ...form, smtp_host: e.target.value })} placeholder="smtp.qq.com" /></label>
          <label>端口<Input type="number" value={form.smtp_port} onChange={(e) => setForm({ ...form, smtp_port: Number(e.target.value) })} /></label>
          <label>加密方式
            <SearchSelect
              value={form.smtp_security}
              options={[
                { value: 'ssl', label: 'SSL（常用，端口 465）' },
                { value: 'starttls', label: 'STARTTLS（常用，端口 587）' },
                { value: 'none', label: '不加密（仅本地测试）' },
              ]}
              onChange={(value) => setForm({ ...form, smtp_security: value })}
            />
          </label>
          <label>发件人邮箱<Input value={form.smtp_from} onChange={(e) => setForm({ ...form, smtp_from: e.target.value })} placeholder="noreply@example.com" /></label>
          <label>SMTP 账号<Input value={form.smtp_username} onChange={(e) => setForm({ ...form, smtp_username: e.target.value })} placeholder="一般与发件人邮箱相同" /></label>
          <label>密码 / 授权码（留空表示不修改）
            <Input.Password value={smtpPassword} onChange={(e) => setSmtpPassword(e.target.value)} placeholder={form.smtp_password_masked || '尚未配置'} />
          </label>
          <label>测试收件邮箱（留空发给当前管理员）
            <Input value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="name@example.com" />
          </label>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'smtp'} onClick={saveSmtp}>保存邮件配置</Button>
          <Button disabled={busy === 'smtp-test'} onClick={testSmtp}>发送测试邮件</Button>
        </div>
        <p className="muted">QQ 邮箱、163 邮箱请填写邮箱设置里生成的 SMTP 授权码，而不是登录密码；保存后立即生效。定时提醒由后台每 10 秒检查一次并发送。</p>
      </section>

      <section className="panel admin-card stack">
        <div className="admin-card-head">
          <div>
            <h2>群机器人推送（企业微信 / 钉钉）</h2>
            <p className="muted">
              当前状态：
              {form.webhook_configured ? `已配置 ${form.webhook_url_masked}` : '未配置，定时提醒无法推送到群'}
            </p>
          </div>
        </div>
        <div className="admin-form-grid">
          <label>Webhook 地址（留空表示不修改）
            <Input
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={form.webhook_url_masked || 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...'} />
          </label>
        </div>
        <div className="admin-actions-bar">
          <Button type="primary"  disabled={busy === 'webhook'} onClick={saveWebhook}>保存群机器人配置</Button>
          <Button disabled={busy === 'webhook-test'} onClick={testWebhook}>发送测试消息</Button>
        </div>
        <p className="muted">在企业微信群或钉钉群里添加「群机器人」后复制其 Webhook 地址；保存后，助手的群提醒与待办到期通知都会推送到该群。</p>
      </section>

      {confirmClear && (
        <ConfirmDialog
          title="确认清空 API Key"
          body="清空后系统会立即切回演示模型，前台真实问答将不可用。此操作需要再次确认。"
          confirmText="确认清空"
          onCancel={() => {
            setConfirmClear(false)
            notify('已取消清空密钥。')
          }}
          onConfirm={async () => {
            try {
              const saved = await api.saveSettings({ clear_api_key: true })
              setForm(saved)
              setCatalog(catalogFromSettings(saved))
              setConfirmClear(false)
              notify('已清空 API Key，当前使用演示模型。')
            } catch (err) {
              notify(err instanceof Error ? err.message : '清空失败', 'danger')
            }
          }}
        />
      )}
    </div>
  )
}
