# DocCite

DocCite 是一个面向团队的企业文档问答与智能体平台：把分散的文档变成可检索、可对话、可执行的知识资产。前台为成员提供智能问答、视觉识别、知识库检索与智能助手；后台为管理员提供模型与密钥、知识库、用户与角色权限、运行审计与日志监控。

## 核心功能

- **智能问答**：基于知识库的 RAG 流式问答，逐条引用原文；支持图文问答与多轮对话。
- **视觉助手**：上传或粘贴图片，完成通用识别、Logo、菜品、车型、动植物、地标等 8 类检测，并附带百科摘要与识别历史。
- **知识库与文档**：共享知识库 + 个人文档隔离；支持文件上传、网页链接入库、文档分类、版本管理、共享与全文预览。
- **智能助手**：一句话下达目标，自动拆解步骤并调用工具；可检索文档、生成摘要、管理待办、发送邮件、创建提醒与周期任务，写操作需人工确认。
- **评测与费用**：记录模型调用 token 与成本，支持用坏例生成评测用例并自动评测。
- **后台管理**：模型与密钥、视觉识别服务、图片存储（OSS）、知识库、文档分类、公告、用户与多角色权限、会话与调用审计、系统日志与监控大屏。
- **多角色权限**：内置「体验人员 / 用户 / 知识编辑 / 管理员」等角色，一个用户可配置多个角色，权限取并集；前后端双向鉴权。

## 技术栈

- **后端**：FastAPI + SQLAlchemy（异步）+ MySQL / PostgreSQL + Alembic，支持 OpenAI 兼容大模型与 Embedding、pgvector 检索。
- **前端**：React 18 + TypeScript + Vite + Ant Design + ECharts，npm workspaces 管理，前台（5173）与后台（5174）独立部署，共享组件与接口层位于 `shared/`。
- **工程化**：pytest 集成测试、ESLint、GitHub Actions CI。

## 项目结构

```
api/         后端服务（app/core、db、models、schemas、api/v1/endpoints、services、migrations）
front-ui/    前台用户端（5173）
back-ui/     后台管理端（5174）
shared/      两端共享的接口封装、组件、样式与角色定义
docs/        架构说明
```

## 本地启动

```bash
# 后端（8000）
cd api
python -m alembic upgrade head
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# 前台（5173）与后台（5174）
npm install
npm run dev:front
npm run dev:back
```

默认管理员账号由种子数据创建；模型、视觉与邮件等服务可在后台「平台配置」中维护，密钥仅存服务端并掩码展示。

更详细的架构设计见 [docs/architecture.md](docs/architecture.md)。
