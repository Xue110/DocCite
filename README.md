# DocCite

企业文档问答平台。前台给员工对话、检索和执行任务，后台给管理员配置模型、维护共享知识库、管理角色权限并审计使用情况。

## 你将看到什么

1. 前台：首页公告、流式对话、共享/个人知识问答、个人文档、受控 Agent、评测与费用。
2. 后台：模型 API Key / Base URL / 模型名配置、共享知识库上传与重建索引、用户与角色权限、会话与调用审计、Agent 记录、坏例、反馈和公告。
3. 安全边界：API Key 只存在服务端，后台只显示掩码；共享文档全员可检索，个人文档互相隔离；后台页面按权限码控制。

更细的架构说明见 [docs/architecture.md](docs/architecture.md)。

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

编辑账号可以进入后台总览、知识库管理和运营记录，但不能改模型密钥或角色权限。

未配置模型密钥时，系统使用本地演示模型，页面流程仍可完整走通。真实模型的 API Key、Base URL 和模型名在后台「模型与密钥」维护，保存到数据库后立即生效。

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

浏览器 -> Vite/Nginx -> FastAPI 鉴权 -> PostgreSQL / 模型接口 -> SSE 或 JSON 返回前端。

## 测试

```powershell
cd D:\后端\python\knowledge-workbench\backend
$env:PYTHONPATH = (Get-Location).Path
D:\后端\python\.venv\Scripts\python.exe -m pytest -q
```

## 作品集怎么讲

每个作品都按同一结构讲：解决什么问题、架构、亲自做的难点、效果怎么衡量。
