from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Announcement, Chunk, Document, DocumentVersion, SystemSetting, User
from app.core.security import hash_password
from app.services.document_catalog import SAMPLE_DOCUMENTS
from app.services.documents import build_chunk_rows
from app.services.runtime import DEFAULT_PROMPT

HANDBOOK = """# DocCite 手册

DocCite 的三个作品分别是：流式对话、带引用的知识库问答、智能助手加评测。

API Key 只能放在服务端。前端页面不能保存模型密钥，否则密钥会暴露给浏览器。

检索不到时应该拒答，而不是编造。回答必须带来源引用，点得回原文段落。

高风险工具为什么要人工确认：创建待办会写入数据库，属于写入操作，必须先确认。

评测集最少要准备 20 条。改 prompt 或检索策略后要能重新跑分。

混合检索结合了向量分数和关键词分数。向量负责语义相近，关键词负责专有名词命中。

SSE 在这个项目里解决流式输出问题，把文本逐段推到前端，并在客户端断开时停止。

用户之间的文档如何隔离：所有检索都带当前用户的 user_id，A 用户不能读到 B 用户的切片。共享知识库由后台上传，所有登录用户都能检索。

作品集展示时每个项目要讲四件事：解决什么问题、架构、亲自做的难点、效果怎么衡量。

本地数据库怎么启动：连接本机 MySQL，监听 127.0.0.1:3306。

后台管理员可以配置模型 API Key、Base URL 和模型名。未配置时系统使用本地演示模型。
"""

SHARED_POLICY = """# 企业问答规范

员工提问应优先检索共享知识库。没有依据时必须拒答，不能编造制度条款。

涉及薪酬、合同金额、未公开财务数据的问题，如果知识库没有对应文档，应明确说明无法回答。

引用必须能点回原文段落。管理员更新制度后，前台下一次提问应检索到新内容。
"""


async def seed_user_handbook(db: AsyncSession, user_id: int) -> None:
    document = Document(
        user_id=user_id,
        filename="DocCite手册.md",
        content_type="text/markdown",
        status="ready",
        scope="personal",
        category="入门",
        content=HANDBOOK,
        char_count=len(HANDBOOK),
    )
    db.add(document)
    await db.flush()
    for row in build_chunk_rows(document.id, user_id, HANDBOOK):
        db.add(Chunk(**row))


async def _ensure_user(db: AsyncSession, email: str, password: str, role: str) -> User:
    from sqlalchemy import func

    from app.models import UserRole
    from app.services.rbac import ensure_user_role

    username = email.split("@", 1)[0]
    result = await db.execute(select(User).where(User.email == email))
    user = result.scalar_one_or_none()
    if user is None:
        user = User(email=email, username=username, password_hash=hash_password(password), role=role, status="active")
        db.add(user)
        await db.flush()
        await ensure_user_role(db, user, role)
        if role == "user":
            await seed_user_handbook(db, user.id)
    else:
        # 已有角色配置（可能是后台多角色调整）时不覆盖，仅在没有任何角色关联时按种子补齐
        linked = await db.scalar(select(func.count(UserRole.id)).where(UserRole.user_id == user.id))
        if not linked:
            user.role = role
            await ensure_user_role(db, user, role)
        if not user.username:
            user.username = username
        if not user.status:
            user.status = "active"
    return user


async def _ensure_shared_doc(db: AsyncSession, owner_id: int, filename: str, category: str, content: str) -> None:
    result = await db.execute(select(Document).where(Document.filename == filename, Document.scope == "shared"))
    if result.scalar_one_or_none() is not None:
        return
    document = Document(
        user_id=owner_id,
        filename=filename,
        content_type="text/markdown",
        status="ready",
        scope="shared",
        category=category,
        content=content,
        char_count=len(content),
    )
    db.add(document)
    await db.flush()
    for row in build_chunk_rows(document.id, owner_id, content):
        db.add(Chunk(**row))
    db.add(
        DocumentVersion(
            document_id=document.id,
            version=1,
            filename=filename,
            content_type="text/markdown",
            content=content,
            char_count=len(content),
            note="初始版本",
            created_by=owner_id,
        )
    )


async def seed_system(db: AsyncSession) -> None:
    from app.services.rbac import seed_rbac

    await seed_rbac(db)
    demo = await _ensure_user(db, "demo@example.com", "demo1234", "user")
    admin = await _ensure_user(db, "admin@example.com", "admin1234", "admin")
    await _ensure_user(db, "editor@example.com", "editor1234", "editor")
    await _ensure_shared_doc(db, admin.id, "DocCite共享手册.md", "产品手册", HANDBOOK)
    await _ensure_shared_doc(db, admin.id, "企业问答规范.md", "制度规范", SHARED_POLICY)
    # 每个标准分类都准备可检索的示例文档，按文件名幂等导入，重复启动不会产生重复数据
    for filename, category, content in SAMPLE_DOCUMENTS:
        await _ensure_shared_doc(db, admin.id, filename, category, content)

    defaults = {
        "system_prompt": DEFAULT_PROMPT,
        "site_name": "DocCite",
        "llm_base_url": "https://qianfan.baidubce.com/v2",
        "llm_model": "deepseek-v4-pro",
        "llm_models": '["deepseek-v4-pro","ernie-5.1","qwen3.5-35b-a3b"]',
        "rag_top_k": "4",
        "rag_min_score": "0.18",
        "agent_max_steps": "6",
        "allow_registration": "false",
    }
    for key, value in defaults.items():
        if await db.get(SystemSetting, key) is None:
            db.add(SystemSetting(key=key, value=value))

    existing = await db.execute(select(Announcement).limit(1))
    if existing.scalar_one_or_none() is None:
        db.add(
            Announcement(
                title="欢迎使用 DocCite",
                content="前台用于对话和知识问答。后台可以配置模型密钥、上传共享知识库，并查看用户与调用记录。",
                published=True,
            )
        )
    await db.commit()
    _ = demo
