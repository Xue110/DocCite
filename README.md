# DocCite

企业文档问答平台。前台给员工对话、检索、图片识别和执行任务；后台给管理员配置模型、视觉识别与图片存储服务，维护共享知识库、管理角色权限并审计运行情况。

## 你将看到什么

1. **智能问答**：流式对话、回答耗时与逐条引用、划词/整句引用、消息复制与重新生成、从任意消息分支新对话；支持上传/拖拽/粘贴图片进行图文问答（自动调用视觉识别并把结果作为上下文）。
2. **视觉助手**：独立的上传检测页面。支持点击、拖拽、`Ctrl+V` 粘贴图片上传到 OSS，选择 8 类识别类型（通用、Logo、菜品、车型、动物、植物、果蔬、地标），展示置信度与检测框，并在每张结果卡片中折叠展示百度百科摘要、配图与词条链接，支持查看和删除识别历史。
3. **知识问答与个人文档**：共享知识库问答并回溯原文引用；个人文档相互隔离。
4. **受控 Agent、评测与费用**：工具调用记录、效果评测和调用成本统计。
5. **后台管理**：
   - 模型与密钥：API Key / Base URL / 模型名配置；
   - 视觉识别服务 `/admin/vision`：识别引擎（百度视觉 / 视觉模型 / 自动）、视觉模型与百度视觉密钥，监测图像识别、图文问答与连通性测试；
   - 图片存储 `/admin/storage`：阿里云 OSS 配置与上传监测；
   - 知识库、用户与角色权限、会话与调用审计、Agent 记录、坏例、反馈和公告。
6. **安全边界**：API Key 与 OSS / 百度视觉密钥只存在服务端数据库，接口只返回掩码；留空表示不修改，可分别单独清空。共享文档全员可检索，个人文档互相隔离；后台页面与接口按权限码控制。

更细的架构说明见 [docs/architecture.md](docs/architecture.md)。

## 视觉识别与图片存储

两项能力完全独立：各自拥有权限码（`admin.vision` / `admin.storage`）、配置接口、连通性测试、运行监测与后台页面。

- 图片**只存 OSS**，不落本地磁盘；支持私有 Bucket 与自定义域名。
- 视觉识别使用真实服务，不返回演示结果；未配置或上游失败会明确报错。
- 百度视觉识别会附带 `baike_num`，因此结果通常包含百科摘要、词条链接与配图；旧历史记录若当时未返回百科信息，会显示「暂无百科信息」。
- 图文问答并入智能问答（`/chat` 中的图片入口），视觉助手（`/vision`）只负责直接上传检测。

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
frontend/src/       React + TypeScript 前端（App.tsx、admin.tsx、Vision.tsx、api.ts、index.css）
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
