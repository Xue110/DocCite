# DocCite

企业文档问答平台。前台给员工对话、检索、图片识别和执行任务；后台给管理员配置模型、视觉识别与图片存储服务，维护共享知识库、管理角色权限并审计运行情况。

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

## 周期自动化任务

- 助手可以按「每天 / 每周 / 每月 + 固定时间」创建周期任务（如“每周一早上 9 点把最近文档汇总发给我”），对应工具 `create_automation`、`list_automations`、`cancel_automation`。
- 每条周期任务保存标题、任务说明、频率、时间、星期/日期与收件人；后台调度器每 30 秒检查一次，到点后由模型结合知识库最近文档生成邮件主题与正文并发送给收件人，执行结果（成功/失败及摘要）与下次执行时间记录在任务上。
- 助手页侧栏会列出已启用的周期任务、调度规则与下次执行时间；`GET /api/agent/automations` 返回当前用户的周期任务。
- 周期任务、待办到期提醒的时间均按北京时间无时区存储，接口输出带 `+08:00`。

## 待办指派与到期提醒

- 待办支持负责人（`assignee_email`，匹配系统用户时同时记录 `assignee_id`）和截止时间（`due_at`）；助手创建待办时可用消息里选择的收件人作为负责人，自动写入并显示在侧栏。
- 到截止时间仍未完成的待办，后台调度器会自动给负责人（没有则给创建人）发邮件提醒；配置了群机器人时同时推送群消息，结果记录在 `due_notified` / `due_error` 上。

## 群机器人推送（企业微信 / 钉钉）

- 后台「模型与密钥 → 群机器人推送」填写 Webhook 地址即可，密钥形态保存、页面只显示掩码，支持发送测试消息（`POST /api/admin/settings/test-webhook`）。
- 企业微信与钉钉群机器人都使用通用 `text` 消息格式；保存后，群提醒与待办到期通知会推送到该群。

## 网页链接入库

- 「我的文档」页工具栏可粘贴网页链接（`POST /api/knowledge/documents/url`），后端抓取 HTML 并抽取标题与正文，作为 Markdown 文档入库并切片检索。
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

## 界面组件（Ant Design）

- 全站统一使用 antd，`main.tsx` 根部以 `ConfigProvider` 注入中文语言包与主题令牌（主色 `#5b5bd6`、圆角 11px、控件高度 40px、字号 13.5px），与页面自定义设计变量观感一致。
- **下拉框全部支持搜索**：统一使用 `frontend/src/SearchSelect.tsx`（封装 antd `Select`），输入关键词按选项文本做不区分大小写的包含匹配（中文、英文、编号均可搜），下拉宽度随内容自适应；「助手回放」的任务选择还能搜到被省略号截断的完整任务目标。全站已无原生 `<select>`。
- 其余表单与操作控件同步替换为 antd：`Input`、`Input.Password`（带显隐切换）、`Input.TextArea`、`Checkbox`、`Button`（primary / default / danger）、`Modal`（坏例记录、文档共享、版本管理、后台二次确认）、`Segmented`（登录入口、对话模式、后台页签）。
- 导航菜单、文档行、标签 chip、聊天气泡内图标按钮与隐藏的文件选择框等布局/装饰性交互保留原生写法。
- 全局 `input / textarea / select` 基础样式已限定 `:not([class*="ant-"])`，避免影响 antd 内部元素。

## 错误提示

- 后端统一异常处理：`LLMError` 按原状态码返回 JSON（如 `504 {"detail": "模型请求超时，请稍后重试"}`）；其余未捕获异常返回 `500 {"detail": "服务器内部错误（METHOD /path）：异常类型: 消息"}` 并写入服务端日志，不再只返回无信息的纯文本 `Internal Server Error`。
- 助手任务执行中出现异常（如模型超时）时，该任务会被标记为 `failed`，`result` 记为「执行失败：<原因>」，不会留下一直「执行中」的记录。
- 前端 `request()` 与流式对话统一解析错误体：优先取后端 `detail`，其次解析 422 字段校验错误，最后退回原始响应文本，按「真实原因（HTTP 状态码）」展示；页面内错误区域与 `message.error` 弹窗同时显示（相同文案自动去重）。连不上后端时提示「无法连接后端服务」。
- 模型请求超时时间由 `system_settings.llm_timeout_seconds` 控制（默认 45 秒）。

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
.\.venv\Scripts\python.exe -m pip install -r knowledge-workbench\backend\requirements.txt

cd knowledge-workbench\backend
$env:PYTHONPATH = (Get-Location).Path
D:\后端\python\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

另开一个终端：

```powershell
cd D:\后端\python\knowledge-workbench\frontend
npm install
npm run dev
```

浏览器打开 http://127.0.0.1:5173  
前台演示账号：`demo@example.com` / `demo1234`  
知识编辑账号：`editor@example.com` / `editor1234`  
后台演示账号：`admin@example.com` / `admin1234`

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
docker compose up --build
```

前端：http://localhost:8080  
后端：http://localhost:8000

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
backend/            FastAPI 后端（路由、服务、模型、测试）
  app/routers/      auth、chat、conversations、documents、knowledge、admin、vision 等
  app/services/     llm、vision、oss、rbac、runtime 等
frontend/src/       React + TypeScript 前端（App.tsx、admin.tsx、Vision.tsx、VisionHistory.tsx、SearchSelect.tsx、api.ts、index.css）
docs/               架构文档
scripts/            演示脚本与初始化脚本
```

## 测试

```powershell
cd D:\后端\python\knowledge-workbench\backend
$env:PYTHONPATH = (Get-Location).Path
D:\后端\python\.venv\Scripts\python.exe -m pytest -q
```

前端检查：

```powershell
cd D:\后端\python\knowledge-workbench\frontend
npm run build
npm run lint
```

## 作品集怎么讲

每个作品都按同一结构讲：解决什么问题、架构、亲自做的难点、效果怎么衡量。
