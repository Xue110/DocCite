# DocCite

企业文档问答平台。前台给员工对话、检索、图片识别和执行任务；后台给管理员配置模型、视觉识别与图片存储服务，维护共享知识库、管理角色权限并审计运行情况。

## 最近更新（安全加固 · 可观测性 · 运维）

- **工程结构**：后端整理为 `api/`（`app/core`、`app/db`、`app/models` 包、`app/schemas` 包、`app/api/v1/endpoints`、`app/services`）；前端拆分为独立的前台 `front-ui/`（5173）与后台 `back-ui/`（5174），共享层放在 `shared/`，两端内部按 `assets / components / hooks / pages / utils` 规范组织，使用 npm workspaces 管理。
- **可观测性**：错误提示升级为「中文问题 + 异常类型 + 出错位置（文件:行号 函数）+ 处理建议 + 排查编号」；日志同时输出控制台与轮转文件 `api/logs/doccite.log`，4xx/5xx 统一入库 `system_logs`；后台新增「系统日志」页（筛选、统计、详情堆栈、原始日志）与全屏深色「监控大屏」。
- **登录与令牌**：移除内置默认签名密钥（未配置时自动生成并持久化，Docker 下强制显式配置）；访问令牌 30 分钟 + 刷新令牌轮换/重用吊销；新增改密、登出吊销与失败锁定、接口限流。
- **手机号验证码**：支持手机号 + 短信验证码注册/登录（阿里云号码认证 dypnsapi），密码登录支持邮箱 / 手机号 / 用户名；修改密码需绑定手机号验证码。
- **检索升级**：支持 OpenAI 兼容 Embedding 与本地 n-gram 降级、pgvector HNSW 索引与版本切换重建、按标题层级 / 页码 / 来源链接的结构化切片与精确引用。
- **调度与稳定性**：提醒、待办到期提醒与周期任务采用数据库原子抢占（多实例不重复发送）+ 指数退避重试 + 死信告警；配置修改通过 `config_version` 多 worker 热同步；模型调用带熔断、重试与月度预算，SSE 带心跳、断连停止与前端自动重连。
- **工程化**：Alembic 迁移（`0001`–`0006`）、SQLite 内存集成测试与端到端用例、备份与日志清理脚本、GitHub Actions CI、上传/出站请求安全基线（大小限制、分页上限、SSRF 逐跳校验）。
- **前端体验**：拆分后台页面与公共布局组件，全局 ErrorBoundary、统一空态/骨架屏、后台分类管理、周期任务与节假日可视化配置。

## 你将看到什么

1. **智能问答**：流式对话、回答耗时与逐条引用、划词/整句引用、消息复制与重新生成、从任意消息分支新对话；支持上传/拖拽/粘贴图片进行图文问答（自动调用视觉识别并把结果作为上下文）。
2. **视觉助手**：独立的上传检测页面。支持点击、拖拽、`Ctrl+V` 粘贴图片上传到 OSS，选择 8 类识别类型（通用、Logo、菜品、车型、动物、植物、果蔬、地标），展示置信度与检测框，并在每张结果卡片中折叠展示百度百科摘要、配图与词条链接，支持查看和删除识别历史。
3. **知识问答与个人文档**：共享知识库问答并回溯原文引用；个人文档相互隔离。
4. **智能助手、评测与费用**：用一句话描述目标，智能助手通过预设工具检索知识库、阅读文档生成摘要、提取行动项为待办、把整理结果生成可检索的新文档，也支持查看/重命名/删除文档、管理待办、发送邮件和创建定时邮件提醒；写操作（创建、更新、删除、发送邮件）会暂停等待人工确认，可连续执行多步并保留上下文。助手会按任务自行拆解步骤，缺少信息时先用工具查询再继续；在文档列表点选某篇文档后，可用快捷任务或自己的话描述要怎么处理它（Enter 直接发送）。同时提供效果评测和调用成本统计。
5. **后台管理**：
   - 模型与密钥：API Key / Base URL / 模型名配置，以及邮件通知（SMTP）配置与测试发送；
   - 视觉识别服务 `/admin/vision`：识别引擎（百度视觉 / 视觉模型 / 自动）、视觉模型与百度视觉密钥，监测图像识别、图文问答与连通性测试；
   - 图片存储 `/admin/storage`：阿里云 OSS 配置与上传监测；
   - 知识库、用户与角色权限、会话与调用审计、助手执行记录、坏例、反馈和公告。
6. **安全边界**：API Key、OSS / 百度视觉密钥与 SMTP 授权码只存在服务端数据库，接口只返回掩码；留空表示不修改，可分别单独清空。共享文档全员可检索，个人文档互相隔离；后台页面与接口按权限码控制。

更细的架构说明见 [docs/architecture.md](docs/architecture.md)。

## 视觉识别与图片存储

两项能力完全独立：各自拥有权限码（`admin.vision` / `admin.storage`）、配置接口、连通性测试、运行监测与后台页面。

- 图片**只存 OSS**，不落本地磁盘；支持私有 Bucket 与自定义域名。
- 视觉识别使用真实服务，不返回演示结果；未配置或上游失败会明确报错。
- 百度视觉识别会附带 `baike_num`，因此结果通常包含百科摘要、词条链接与配图；旧历史记录若当时未返回百科信息，会显示「暂无百科信息」。
- 图文问答并入智能问答（`/chat` 中的图片入口），视觉助手（`/vision`）只负责直接上传检测。

## 邮件通知与定时提醒

- 在后台「模型与密钥 → 邮件通知（SMTP）」填写 SMTP 服务器、端口、加密方式（SSL / STARTTLS / 不加密）、发件人、账号和密码/授权码，保存后立即生效，可发送测试邮件验证。
- 助手可以按你的任务直接写邮件并发送（如把文档摘要发到自己邮箱），也可以创建定时提醒（如“明天早上 9 点发邮件提醒我提交周报”）；相关工具为 `send_email`、`create_reminder`、`list_reminders`、`cancel_reminder`。
- 所有对外发送、创建或取消提醒都必须经过确认卡片才会执行；在助手输入框上方可以点「选择收件人」从系统人员（启用状态的用户邮箱）里多选，选好的人员会随任务一起告知助手作为邮件收件人。助手侧栏会列出待发送的提醒。后台调度器每 10 秒检查一次到点的提醒并发送，发送结果（已发送 / 发送失败及原因）会记录在提醒上。
- 提醒时间按北京时间（UTC+8）存储与展示；未配置 SMTP 时会明确提示需要管理员配置，不会假装发送成功。
- 提醒支持发送渠道：`email` 邮件、`webhook` 群机器人、`both` 两者都发；助手会根据“发到群里 / 企业微信 / 钉钉”等说法自动选择。

## 智能周期任务与节假日日历

- 助手可以按固定时间创建周期任务（如“每个工作日 19 点把最近文档汇总发给我”），对应工具 `create_automation`、`list_automations`、`cancel_automation`；执行时由模型结合知识库最近文档生成邮件主题与正文并发送给收件人，调度器每 30 秒检查一次，执行结果与下次执行时间记录在任务上。
- **频率**：`daily` 每天、`weekly` 每周（`weekdays` 可一次指定多个星期，如 `[0,1,2,3,4]` 表示周一到周五，无需拆成 5 条任务）、`monthly` 每月（`day_of_month`，超出当月天数自动取月末）、`yearly` 每年（`month_of_year` + `day_of_month`，2 月 29 日在平年取 2 月 28 日）、`workday` **每个工作日**、`holiday` **仅法定节假日**。
- **节假日策略**（任意频率可叠加 `holiday_policy`）：`ignore` 不判断、`skip_holiday` 跳过法定节假日、`shift_workday` 遇周末或节假日顺延到之后最近工作日、`only_holiday` 仅节假日执行。
- **工作日语义**：`workday` 会自动跳过周末与法定节假日，并在**调休上班的周末照常执行**；「仅工作日且不含节假日」用一条 `workday` 任务即可，不需要「周一至周五各一条」这种折中。
- 节假日数据由 `app/services/calendar_cn.py` 统一提供：内置 2026 年国务院办公厅节假日安排（含调休上班日）+ 可选依赖 `chinese-calendar` 官方数据（当前覆盖 2004–2027 年）；管理员可在后台维护**自定义覆盖日期**（额外放假日 / 调休上班日，存 `system_settings.calendar_overrides`），用于官方数据未发布的年份或企业特殊安排。普通周末不会被误判为法定节假日。
- 后台「周期任务与节假日」页（`admin.ops` 权限）可查看**全部用户**的周期任务、启停/编辑/删除、编辑时**预览未来 5 次执行时间**（含当天日历标签），并查看节假日分组、调休上班日与维护覆盖日期；`?tab=calendar` 可直达日历页签。接口：`GET /api/admin/automations`、`PATCH/DELETE /api/admin/automations/{id}`、`POST /api/admin/automations/preview`、`GET/PUT /api/admin/calendar`。
- 助手页侧栏会列出已启用的周期任务、完整调度描述与下次执行时间；`GET /api/agent/automations` 返回当前用户的周期任务，`GET /api/agent/automations/options` 返回频率、策略与日历覆盖范围。
- 周期任务、待办到期提醒的时间均按北京时间无时区存储，接口输出带 `+08:00`。

## 待办指派与到期提醒

- 待办支持负责人（`assignee_email`，匹配系统用户时同时记录 `assignee_id`）和截止时间（`due_at`）；助手创建待办时可用消息里选择的收件人作为负责人，自动写入并显示在侧栏。
- 到截止时间仍未完成的待办，后台调度器会自动给负责人（没有则给创建人）发邮件提醒；配置了群机器人时同时推送群消息，结果记录在 `due_notified` / `due_error` 上。

## 群机器人推送（企业微信 / 钉钉）

- 后台「模型与密钥 → 群机器人推送」填写 Webhook 地址即可，密钥形态保存、页面只显示掩码，支持发送测试消息（`POST /api/admin/settings/test-webhook`）。
- 企业微信与钉钉群机器人都使用通用 `text` 消息格式；保存后，群提醒与待办到期通知会推送到该群。

## 文档分类与上传引导

- 内置 10 个标准分类：产品手册、制度规范、技术文档、项目方案、会议纪要、培训资料、客户案例、市场报告、合同与法务、常见问题；每个分类都有可检索的中文示例文档，启动时由 `seed_system` 按文件名幂等导入为共享文档（含 v1 版本与切片）。
- 「我的文档」点「上传文档」或「导入链接」会打开上传弹窗：第一步在彩色分类卡片里选分类（显示说明与已有文档数，可搜索筛选、可新建自定义分类），第二步选文件（点击或拖拽）或填网页链接，底部实时显示「将归入分类」。工具栏也有「上传分类：xxx」入口，可直接打开弹窗。
- 分类筛选下拉带文档数量，文档列表用按分类配色的标签显示分类；`GET /api/knowledge/categories` 返回标准分类、自定义分类与各自的可见文档数。
- 示例文档内容集中在 `api/app/services/document_catalog.py`，新增分类或文档后重启后端即可生效，重复启动不会产生重复数据。

## 网页链接入库

- 「我的文档」点「导入链接」，在上传弹窗的「网页链接」页签粘贴地址（`POST /api/knowledge/documents/url`），后端抓取 HTML 并抽取标题与正文，作为 Markdown 文档入库并切片检索；分类与文件上传共用同一套分类选择。
- 仅支持 http/https 公网地址，拒绝 localhost / 内网 IP；单个链接最多抓取 2MB、保留约 6 万字。

## 效率与安全扩展（九项）

- **多轮任务续问**：助手执行记录支持 `parent_id` 关联上一轮任务，任务完成后点「继续追问」即可基于上次目标与结果继续处理；续问时历史里会带上「之前的任务 / 上次的执行结果」。
- **常用任务存模板**：在助手页把当前目标「存为模板」，下次点模板 chip 一键复用；`GET/POST /api/agent/templates`、`DELETE /api/agent/templates/{id}`。
- **长期偏好记忆**：助手可用 `remember_preference` 工具（写操作，需确认）记住你的长期偏好（每人最多 20 条），之后每次对话/任务/审批续跑都会把偏好注入系统提示词；`GET/POST /api/agent/memories`、`DELETE /api/agent/memories/{id}`。
- **按任务选便宜/强模型省钱**：后台「模型与密钥」可指定一个便宜模型及其输入/输出单价，并勾选走便宜模型的任务（默认结构化抽取 `extract`、评测 `eval`、周期任务 `automation`）；对应类型调用按便宜单价记账，其余仍用强模型。
- **文档共享给指定人员**：文档所有者可在「我的文档」按邮箱把文档共享给指定用户（`GET/POST /api/knowledge/documents/{id}/shares`、`DELETE .../shares/{user_id}`）；接收方在共享区可见可检索，撤销后立即不可见。
- **文档版本与覆盖**：上传即 v1，每次「覆盖更新」生成新版本并保留历史正文（`POST /api/knowledge/documents/{id}/overwrite`，支持传正文或新文件）；可查看历史版本内容并「恢复为此版本」（`POST .../versions/{version}/restore`，实现为复制内容生成新版本，不改写历史）。
- **关键词 + 语义混合检索**：知识问答支持 `retrieval_mode = hybrid | semantic | keyword`，混合模式按 `rag_hybrid_alpha`（默认 0.65）加权融合向量分与关键词分；前端问答页可选检索模式。
- **坏例自动生成评测集**：评测页「用坏例生成评测用例」会读取坏例与点踩反馈，由便宜模型扩写为可复现的评测用例（最多 8 条，自动去重，`POST /api/evals/cases/generate`），并自动并入评测运行；`GET /api/evals/cases`、`DELETE /api/evals/cases/{id}`。
- **审计回放与敏感操作二次确认**：助手页与后台「审计 → 助手回放」可只读逐步回放任务每一步（不触发任何操作）；发送邮件、删除文档、删除待办等敏感工具在确认卡片上必须输入「确认执行」才能通过审批，接口侧同样校验 `second_confirm`。

## 费用统计口径

- 每次真实模型调用都会写一条 `usage_logs`：知识问答（rag）、智能问答（chat）、结构化抽取（extract）、智能助手（agent，每一步都计）、周期任务（automation）、评测（eval，所有调用模型的用例）、视觉识别（vision）。
- 费用按 token 用量 × 后台「模型与密钥」里的单价折算：未命中缓存的输入、命中缓存的输入、输出三档分别计价；默认值对应 DeepSeek-V4-Pro 折后价（3 / 0.025 / 6 元每百万 token），以云厂商账单为准。
- 网关返回的 usage 里若带缓存命中字段（`prompt_tokens_details.cached_tokens` 或 `prompt_cache_hit_tokens`），会自动按缓存单价计算。
- 模型目录中的每条模型可单独填写「输入 / 缓存输入 / 输出」单价（元 / 百万 token）；`estimate_cost` 按实际调用模型查价，未填单价才回退到默认或便宜模型两档。后台「模型与密钥」可设置月度预算上限（0 为不限），达到上限后文本问答与助手调用返回 403 提示。
- 模型调用复用全局 `httpx.AsyncClient` 连接池，对超时与 429/5xx 做有限退避重试；连续失败 5 次触发 30 秒熔断，避免雪崩。

## 智能助手操作记录

- 助手的每一次动作都会写一条 `agent_action_logs`：发起任务、每次工具调用及其结果、等待/通过/拒绝审批、任务完成/失败/中止；字段包含用户、所属任务、操作名与中文名、分类、风险、状态、任务目标以及参数/结果详情（超长内容自动截断）。
- 与 `agent_steps` 的逐步回放互补：操作记录是扁平的全局流水，刻意不设外键，任务或用户删除后审计记录仍保留；服务启动时会把已有 `agent_steps` 历史自动回填一次。
- 后台「会话与调用 → 助手操作记录」默认展示**全部用户**的记录，支持按用户、操作、状态、类型（工具/审批/任务）、风险、时间范围与关键词（任务目标 / 操作 / 用户邮箱）组合筛选，服务端分页；点「查看」可看该次操作的参数与结果 JSON。
- 接口 `GET /api/admin/agent-actions`（`admin.audit` 权限）返回 `items / total / limit / offset / filters`，筛选项（用户、操作、状态、类型、风险）随响应一并返回。

## 界面组件（Ant Design）

- 全站统一使用 antd，`main.tsx` 根部以 `ConfigProvider` 注入中文语言包与主题令牌（主色 `#5b5bd6`、圆角 11px、控件高度 40px、字号 13.5px），与页面自定义设计变量观感一致。
- **下拉框全部支持搜索**：统一使用 `shared/components/SearchSelect.tsx`（封装 antd `Select`），输入关键词按选项文本做不区分大小写的包含匹配（中文、英文、编号均可搜），下拉宽度随内容自适应；「助手回放」的任务选择还能搜到被省略号截断的完整任务目标。全站已无原生 `<select>`。
- 其余表单与操作控件同步替换为 antd：`Input`、`Input.Password`（带显隐切换）、`Input.TextArea`、`Checkbox`、`Button`（primary / default / danger）、`Modal`（坏例记录、文档共享、版本管理、后台二次确认）、`Segmented`（登录入口、对话模式、后台页签）。
- 导航菜单、文档行、标签 chip、聊天气泡内图标按钮与隐藏的文件选择框等布局/装饰性交互保留原生写法。
- 全局 `input / textarea / select` 基础样式已限定 `:not([class*="ant-"])`，避免影响 antd 内部元素。

## 错误提示

- 后端统一异常处理：`LLMError` 按原状态码返回 JSON（如 `504 {"detail": "模型请求超时，请稍后重试"}`）；业务异常保留 `detail` 明细；参数校验（422）翻译为「字段名：缺少必填字段 / 类型不正确」等中文说明。未预期异常返回 `500`，`detail` 直接说明「什么问题（异常类型 + 原始报错）+ 出错位置（文件:行号 函数）+ 处理建议 + 排查编号」，例如 `服务端处理数据类型不匹配：TypeError: ...；出错位置 app/routers/knowledge.py:64 doc_payloads；建议：...（排查编号 9c89bdcd0e3b）`，完整堆栈只写入日志文件与后台日志详情。所有响应都带 `X-Request-ID` 头，前端错误提示会附带排查编号。
- 助手任务执行中出现异常（如模型超时）时，该任务会被标记为 `failed`，`result` 记为「执行失败：<原因>」，不会留下一直「执行中」的记录。
- 前端 `request()` 与流式对话统一解析错误体：优先取后端 `detail`，其次解析 422 字段校验错误，最后退回原始响应文本，按「真实原因（HTTP 状态码）」展示；页面内错误区域与 `message.error` 弹窗同时显示（相同文案自动去重）。连不上后端时提示「无法连接后端服务」。
- 模型请求超时时间由 `system_settings.llm_timeout_seconds` 控制（默认 45 秒）。

## 系统日志与监控大屏

- **日志落盘**：后端日志同时输出到控制台与轮转文件 `api/logs/doccite.log`（单文件 5MB、保留 5 份，可用环境变量 `DOCCITE_LOG_DIR` 调整目录），包含访问日志、慢请求告警、uvicorn 启动日志与异常堆栈。
- **结构化日志表**：所有 `4xx`（登录失败的 401、业务 400/403/409/413/422/429 等，探测性质 401/404 不记）写为 `warning`，`5xx` 写为 `error`，流式问答中途失败与后台事件也会入库到 `system_logs`；每条包含级别、分类、排查编号、请求方法与路径、状态码、可读问题、报错明细、处理建议、出错位置、完整堆栈、耗时与客户端 IP。
- **后台「系统日志」页**（`/admin/logs`，需要 `admin.ops`）：顶部统计卡片（近 24 小时错误/警告/总量、日志文件大小与最近写入），支持按级别、分类、时间范围、关键字（问题/报错/路径/出错位置）与排查编号筛选、分页、每 5 秒自动刷新；点击任意一条打开详情弹窗查看「问题原因 / 处理建议 / 完整堆栈」，可一键复制排查编号；也可直接查看后端原始日志文件末尾内容。
- **监控大屏**（`/admin/logs/screen`）：全屏深色大屏，每 5 秒自动刷新，展示近 24 小时 / 7 天 / 30 天的错误与警告趋势、日志分类分布、TOP 出错接口、TOP 错误原因与实时日志流，适合挂在值班屏上观察。
- **接口**：`GET /api/admin/logs`（筛选分页）、`GET /api/admin/logs/summary?days=1`（统计汇总）、`GET /api/admin/logs/{id}`（详情含堆栈）、`GET /api/admin/logs/raw?lines=200`（原始日志文件尾部）。

## 手机号验证码注册与登录

- **三种登录方式**（`/login` 前台）：
  - **手机号 + 短信验证码登录**（默认方式）：输入 11 位手机号，点「获取验证码」，60 秒倒计时后可重发；
  - **密码登录**：账号框支持 **邮箱 / 手机号 / 用户名** 任意一种 + 密码（旧接口 `{email, password}` 仍兼容）；
  - **手机号注册**：手机号 + 验证码 + **用户名**（2-30 位中英文/数字/下划线）+ 登录密码（至少 6 位），注册成功自动登录并生成个人手册文档。自助注册需管理员在后台「模型与密钥 → 允许前台自助注册」开启。
- **修改密码必须短信验证码**：侧边栏「改密」会向当前账号**绑定的手机号**发送 `change_password` 场景验证码，校验通过并设置新密码后，其他设备登录态立即失效；原密码为选填（填了会一并校验）。未绑定手机号的历史账号（如演示邮箱账号）沿用原密码校验。
- **验证码安全规则**：按场景隔离（注册 / 登录 / 改密），5 分钟有效、一次性消费、最多尝试 5 次；同一手机号 60 秒内不可重复发送、每日最多 10 次；发送与校验同时受 IP 限流（10 分钟 20 次）；`change_password` 场景只允许已登录用户向自己的绑定手机号发送。错误提示均为中文可读文案（如「发送过于频繁，请 N 秒后再试」「该手机号尚未注册，请先注册」「验证码不正确或已过期」）。
- **短信通道**：对接阿里云**号码认证服务**（dypnsapi）`SendSmsVerifyCode` / `CheckSmsVerifyCode`，由云端生成与校验验证码，模板参数为 `{"code":"##code##","min":"5"}`，与毕设「智能视觉助手」项目使用同一套接口与参数。后端用 RPC 签名（HMAC-SHA1）直接调用，无需安装阿里云 SDK。
- **配置**（服务端 `.env`，不要提交到仓库）：`SMS_ACCESS_KEY_ID`、`SMS_ACCESS_KEY_SECRET`、`SMS_SIGN_NAME`、`SMS_TEMPLATE_CODE`、`SMS_TEMPLATE_PARAM`（默认 `{"code":"##code##","min":"5"}`）、`SMS_ENDPOINT`（默认 `https://dypnsapi.aliyuncs.com/`）。本地开发可设 `SMS_STUB_ENABLED=true`：不真实发短信，固定验证码 `123456`（界面会提示测试验证码）；未配置时接口返回「短信服务未配置…」的明确提示而不是假装成功。
- **数据模型**：`users` 新增 `phone`（唯一）、`username`（唯一），`email` 改为可空以支持纯手机号账号；`sms_codes` 表记录发送场景、哈希、过期时间、尝试次数与消费状态。登录返回的 `email` 可能为空，前端展示名统一取「用户名 → 邮箱 → 手机号」，后台用户管理页可按用户名 / 邮箱 / 手机号搜索。
- **接口**：`POST /api/auth/sms/send`（`{phone, scene}`）、`POST /api/auth/phone/register`、`POST /api/auth/phone/login`、`POST /api/auth/login`（`{identifier, password}`）、`POST /api/auth/change-password`（`{new_password, sms_code, old_password?}`）、`POST /api/auth/profile`（修改用户名）；`GET /api/auth/me` 返回 `username / phone / email`。

## 安全基线

- **签名密钥**：不再内置可预测的默认 `SECRET_KEY`；未配置时自动生成 48 字节随机密钥并保存到本机 `LOCALAPPDATA/knowledge-workbench/doccite_secret.key`（权限 0600），重启后复用。设置 `REQUIRE_SECRET_KEY=true` 可强制要求通过环境变量配置至少 32 字节的随机密钥（Docker Compose 已默认强制）。
- **登录与注册**：自助注册默认关闭，由管理员在「用户管理 → 新增用户」开通账号；可在「模型与密钥 → 允许前台自助注册」决定是否开放。登录按邮箱与 IP 双维度限流，连续失败 5 次锁定 5 分钟；注册、刷新、改密均有频率限制。
- **令牌与登出**：访问令牌有效期 30 分钟，刷新令牌随机生成、数据库仅存 SHA-256 哈希、14 天有效且每次刷新轮换；检测到旧刷新令牌被重用会吊销该用户全部令牌。侧边栏提供「改密」（改密后其他设备登录态全部失效）与「退出」（服务端吊销当前刷新令牌）；前端在 401 时自动刷新重试，彻底失效时清态跳登录页。
- **上传与出站请求**：文档/图片上传流式分块读取，单文件上限 10MB，PDF 最多 200 页且拒绝加密文件；网页链接入库与群机器人 Webhook 都经过逐跳 SSRF 校验（DNS 解析全部 A/AAAA 记录，拒绝私网、回环、链路本地、元数据地址及 80/443 以外端口，重定向最多 3 跳）。

## 当前时间与消息展示

- 智能问答、知识问答、智能助手的 system prompt 都由 `services/clock.py` 注入当前北京时间（UTC+8，含星期），并明确要求模型据此回答日期、时间、星期几以及「今天/明天/下周几」等相对时间换算，不再出现「无法获取实时时间」。
- 聊天消息气泡只显示回答用时，不显示本次 token 消耗；token 用量仍完整写入 `usage_logs`，后台「评测与费用」与统计口径不受影响。

## 检索、稳定性与运维

- **真实语义检索**：后台「模型与密钥 → 检索与提示词」可配置 `embedding_provider`（local / remote / auto）、`embedding_model` 与 `embedding_base_url`；配置了模型与 API Key 后批量调用 OpenAI 兼容的 `/embeddings` 接口，失败自动降级本地向量。本地向量升级为 n-gram 词频加权，相似度计算用 numpy 批量矩阵完成；PostgreSQL 下维护 `embedding_vec` 列与 pgvector HNSW 索引做候选召回。切换模型后 `chunks.embedding_profile` 会标记过期，服务启动自动重建或在「文档分类管理 → 重建过期向量索引」手动触发（`POST /api/admin/reindex-embeddings`）。
- **结构化切片与精确引用**：Markdown 按 `#` 标题层级记录 `heading_path`，PDF 逐页记录 `page_no`，网页入库记录 `source_url`；引用列表显示「文件名 / 标题路径 / 页码 / 段落号」，可展开原文与来源链接。
- **分类管理**：后台「文档分类管理」支持新建分类、改名（自动同步已有文档）、配色、排序、合并与删除空分类；前台「我的文档」上传弹窗与分类筛选实时读取同一套目录。
- **调度互斥与重试**：提醒、待办到期提醒与周期任务采用数据库原子条件更新抢占，多实例部署不会重复发送；执行失败按 1/2/4 分钟指数退避重试，超过 3 次重试标记死信并向群机器人发告警（若已配置）。
- **配置热同步**：`system_settings.config_version` 随后台保存递增，每个 worker 每 5 秒检测版本变化并重载运行时配置，不再只在一个进程里生效。
- **流式问答可靠性**：SSE 每 15 秒发送心跳注释行，服务端检测客户端断连即关闭上游流并停止落库与计费；前端在连接中断时自动以 `retry=true` 重连一次（不会重复插入用户消息），并全局包裹 ErrorBoundary、统一空态与骨架屏。
- **数据库迁移**：`api/alembic.ini` + `api/migrations/` 统一管理表结构变更，已执行到 `0006_phone_auth`；`bootstrap.prepare_schema` 仍保留幂等补列以兼容直接启动。日常迁移命令：`cd api && python -m alembic upgrade head`。
- **健康检查与可观测性**：`GET /api/health` 检查数据库、调度器、模型、向量配置与节假日覆盖范围；所有响应带 `X-Request-ID` 与 `X-Response-Time-Ms`，服务端记录结构化访问日志，超过 1.5 秒的请求自动告警。
- **备份与清理**：`python scripts/backup_db.py` 调用 mysqldump/pg_dump 压缩归档并保留最近 14 份；`python scripts/cleanup_logs.py --days 180` 统计过期日志，加 `--apply` 才删除 `usage_logs` / `agent_action_logs` / `vision_events` / `system_logs`。节假日官方库覆盖到 2027 年，剩余不足 90 天时 /api/health 与后台日历页显示更新提醒。
- **CI**：`.github/workflows/ci.yml` 在 push / PR 时运行 pytest（含 SQLite 内存集成测试）与前端 lint + build。

## 本地启动（Windows，无需 Docker）

本项目连接本机 MySQL：`localhost:3306`。先在 Navicat 或命令行创建数据库 `doccite`，并确认 `.env` 里的账号密码能登录。

```sql
CREATE DATABASE IF NOT EXISTS doccite DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

复制环境变量（仓库里已有示例）：

```powershell
copy .env.example .env
```

确认 `.env` 中：

```
DATABASE_URL=mysql+asyncmy://root:password@127.0.0.1:3306/doccite?charset=utf8mb4
USE_EMBEDDED_POSTGRES=false
```

启动后端：

```powershell
cd D:\后端\python
.\.venv\Scripts\python.exe -m pip install -r knowledge-workbench\api\requirements.txt

cd knowledge-workbench\api
$env:PYTHONPATH = (Get-Location).Path
D:\后端\python\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

另开终端安装工作区依赖并启动前台：

```powershell
cd D:\后端\python\knowledge-workbench
npm install
npm run dev:front        # 前台用户端 http://127.0.0.1:5173
```

再开一个终端启动后台管理端：

```powershell
cd D:\后端\python\knowledge-workbench
npm run dev:back         # 后台管理端 http://127.0.0.1:5174
```

浏览器打开：
- 前台用户端：http://127.0.0.1:5173 （前台演示账号 `demo@example.com` / `demo1234`，知识编辑 `editor@example.com` / `editor1234`）
- 后台管理端：http://127.0.0.1:5174 （后台演示账号 `admin@example.com` / `admin1234`）

前台侧边栏的「管理后台」、登录页的「后台登录」以及后台侧边栏的「返回前台」会在 http://127.0.0.1:5173 与 http://127.0.0.1:5174 之间跳转；如需改地址，构建时设置环境变量 `VITE_BACK_UI_URL` / `VITE_FRONT_UI_URL`。两端使用各自域名下的登录态，进入后台需用管理员账号登录。

编辑账号可以进入后台总览、知识库管理和运营记录，但不能改模型密钥、视觉识别配置、图片存储配置或角色权限。

文本对话在未配置 LLM API Key 时会使用本地演示模型保证流程可走通；视觉助手与图文问答的图片上传、识别不走演示数据，需要管理员在后台完成真实配置：

- 「视觉识别服务」：选择识别引擎（如百度视觉），填写百度视觉 API Key / Secret Key；
- 「图片存储」：填写阿里云 OSS AccessKey ID / Secret、Bucket、Endpoint 与上传前缀。

两项配置保存到数据库后立即生效，无需重启后端。

## Docker Compose

本机安装 Docker 后：

```powershell
cd D:\后端\python\knowledge-workbench
copy .env.example .env
# Docker Compose 要求显式设置 SECRET_KEY 与 POSTGRES_PASSWORD，例如：
# powershell: (openssl rand -hex 32) 或在 .env 中写入 SECRET_KEY=<至少32字节随机字符串>
#             POSTGRES_PASSWORD=<数据库密码>
docker compose up --build
```

前台用户端：http://localhost:8080  
后台管理端：http://localhost:8081  
后端 API：http://localhost:8000

## 演示脚本

后端启动后：

```powershell
cd D:\后端\python\knowledge-workbench
powershell -File .\scripts\demo.ps1
```

## 请求路径

浏览器 -> Vite/Nginx -> FastAPI 鉴权 -> MySQL / 模型接口 / 百度视觉 / 阿里云 OSS -> SSE 或 JSON 返回前端。

## 目录结构

```
api/                        FastAPI 后端（按后端分层规范组织）
  app/main.py               应用入口：生命周期、中间件、异常处理、/api/health
  app/core/                 config.py（配置）、security.py（鉴权与权限）、logging.py（日志落盘）
  app/db/                   __init__.py（引擎/会话/Base）、bootstrap.py（启动补表补列）、seed.py（种子数据）
  app/models/               ORM 模型包：user.py、chat.py、document.py、agent.py、vision.py、system.py
  app/schemas/              Pydantic 模型包：auth.py、chat.py、document.py、agent.py、admin.py、vision.py
  app/api/v1/router.py      v1 路由聚合，统一挂载到 main.py
  app/api/v1/endpoints/     auth、chat、knowledge、admin、agent、automation_admin、category_admin、
                            log_admin、evals、vision、sse
  app/services/             业务服务：llm、llm_guard、http_client、embeddings、vector_index、reindex、
                            category_service、scheduler_lock、scheduler_retry、system_logs、vision、oss、
                            rbac、runtime、automations、calendar_cn、agent_audit、sms、notify 等
  migrations/               Alembic 迁移版本（0001-0006）
  tests/                    pytest 测试
  evals/                    评测数据集
front-ui/                   前台用户端（React + TypeScript + Vite，端口 5173）
  src/assets/               静态资源（logo 等）
  src/components/           前台通用组件（Markdown、References、States）
  src/components/layout/    前台外壳 AppShell（侧边栏、改密弹窗）
  src/hooks/                自定义 hooks（useAbortController 等）
  src/pages/                页面模块：auth（登录/注册）、home、chat、vision、knowledge、docs、agent、evals
  src/utils/                工具函数（format 时间格式、env 站点地址）
  src/App.tsx               路由表
  src/main.tsx              入口（主题、路由容器、错误边界）
back-ui/                    后台管理端（React + TypeScript + Vite，端口 5174）
  src/assets/               静态资源
  src/components/           后台公共组件（Parts、ServiceMonitor）
  src/components/layout/    后台外壳 AdminShell 与无权限提示
  src/pages/                页面模块：login、overview、settings、vision、storage、knowledge、users、roles、
                            audit、ops、announce、automations、categories、logs（列表与大屏）
  src/utils/                工具函数（format、labels、chart、env）
  src/App.tsx               登录态校验 + 后台路由分发
shared/                     两端共享层（通过 @shared/* 别名引用）
  api.ts                    统一 API 客户端（请求封装、令牌刷新、类型定义）
  theme.ts                  antd 主题令牌
  components/               跨端组件（ErrorBoundary、SearchSelect、Chart）
  styles/index.css          全站样式与设计令牌
docs/                       架构文档
scripts/                    演示、启动、备份与日志清理脚本
.github/workflows/          CI（api pytest + front-ui/back-ui lint/build）
```

前端工程使用 npm workspaces（根 `package.json`），通用命令：

```powershell
npm install                 # 安装两端依赖（提升到根 node_modules）
npm run dev:front           # 启动前台（5173）
npm run dev:back            # 启动后台（5174）
npm run lint                # 两端 oxlint
npm run build               # 两端 typecheck + 生产构建
```

## 测试

```powershell
cd D:\后端\python\knowledge-workbench\api
$env:PYTHONPATH = (Get-Location).Path
D:\后端\python\.venv\Scripts\python.exe -m pytest -q
```

前端检查（仓库根目录）：

```powershell
npm run lint
npm run build
# 或只检查单个应用
npm run build --workspace front-ui
npm run build --workspace back-ui
```

## 作品集怎么讲

每个作品都按同一结构讲：解决什么问题、架构、亲自做的难点、效果怎么衡量。
