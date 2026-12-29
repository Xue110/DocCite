from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import get_db
from app.models import (
    AgentRun,
    Announcement,
    AnswerFeedback,
    BadCase,
    Chunk,
    Conversation,
    Document,
    Permission,
    Role,
    RolePermission,
    UsageLog,
    User,
)
from app.schemas import (
    AgentRunOut,
    AnnouncementIn,
    AnnouncementOut,
    BadCaseOut,
    ChunkOut,
    DocumentOut,
    FeedbackOut,
    PermissionOut,
    RoleIn,
    RoleOut,
    SettingsUpdate,
    UserAdminUpdate,
    UserOut,
)
from app.security import require_any_permission, require_permission
from app.services.ingest import ingest_document, reindex_document
from app.services.llm import LLMError, complete, list_models, using_mock
from app.services.runtime import public_settings, save_settings

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _doc_out(document: Document, owner_email: str | None = None) -> DocumentOut:
    data = DocumentOut.model_validate(document)
    data.owner_email = owner_email
    return data


@router.get("/overview")
async def overview(admin: User = Depends(require_permission("admin.overview")), db: AsyncSession = Depends(get_db)) -> dict:
    users = await db.scalar(select(func.count(User.id)))
    documents = await db.scalar(select(func.count(Document.id)))
    shared = await db.scalar(select(func.count(Document.id)).where(Document.scope == "shared"))
    conversations = await db.scalar(select(func.count(Conversation.id)))
    usage = await db.scalar(select(func.count(UsageLog.id)))
    cost = await db.scalar(select(func.coalesce(func.sum(UsageLog.cost), 0)))
    feedback = await db.scalar(select(func.count(AnswerFeedback.id)))

    kind_rows = (await db.execute(select(UsageLog.kind, func.count(UsageLog.id)).group_by(UsageLog.kind))).all()
    scope_rows = (await db.execute(select(Document.scope, func.count(Document.id)).group_by(Document.scope))).all()
    role_rows = (await db.execute(select(User.role, func.count(User.id)).group_by(User.role))).all()
    rating_rows = (await db.execute(select(AnswerFeedback.rating, func.count(AnswerFeedback.id)).group_by(AnswerFeedback.rating))).all()
    day_col = func.date(UsageLog.created_at)
    day_rows = (
        await db.execute(
            select(day_col, func.count(UsageLog.id), func.coalesce(func.sum(UsageLog.cost), 0))
            .group_by(day_col)
            .order_by(day_col)
        )
    ).all()
    day_map = {str(day): {"count": int(count), "cost": float(day_cost or 0)} for day, count, day_cost in day_rows}
    today = datetime.now(timezone.utc).date()
    trend = []
    for offset in range(6, -1, -1):
        day = today - timedelta(days=offset)
        key = day.isoformat()
        item = day_map.get(key, {"count": 0, "cost": 0})
        trend.append({"date": key[5:], "count": item["count"], "cost": item["cost"]})

    return {
        "users": int(users or 0),
        "documents": int(documents or 0),
        "shared_documents": int(shared or 0),
        "conversations": int(conversations or 0),
        "usage_logs": int(usage or 0),
        "cost": float(cost or 0),
        "feedback": int(feedback or 0),
        "mock_llm": using_mock(),
        "admin": admin.email,
        "usage_by_kind": [{"name": kind, "value": int(count)} for kind, count in kind_rows],
        "docs_by_scope": [{"name": scope, "value": int(count)} for scope, count in scope_rows],
        "users_by_role": [{"name": role, "value": int(count)} for role, count in role_rows],
        "feedback_by_rating": [{"name": rating, "value": int(count)} for rating, count in rating_rows],
        "usage_trend": trend,
    }


@router.get("/settings")
async def get_settings_api(admin: User = Depends(require_permission("admin.settings"))) -> dict:
    _ = admin
    return public_settings()


@router.put("/settings")
async def update_settings(
    payload: SettingsUpdate,
    admin: User = Depends(require_permission("admin.settings")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _ = admin
    values: dict[str, str] = {}
    data = payload.model_dump(exclude_unset=True)
    if data.get("clear_api_key"):
        values["clear_api_key"] = "true"
    for key, value in data.items():
        if key == "clear_api_key" or value is None or value == "":
            continue
        if key in {"llm_models", "llm_model_catalog"}:
            import json
            values[key] = json.dumps(value, ensure_ascii=False)
            continue
        values[key] = str(value)
    await save_settings(db, values)
    return public_settings()


@router.get("/settings/models")
async def list_settings_models(admin: User = Depends(require_permission("admin.settings"))) -> dict:
    _ = admin
    try:
        models = await list_models()
    except LLMError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return {"models": models, "current": public_settings()["llm_model"]}


@router.post("/settings/test")
async def test_settings(admin: User = Depends(require_permission("admin.settings"))) -> dict:
    _ = admin
    try:
        result = await complete([{"role": "user", "content": "只回复：连接成功"}])
    except LLMError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return {
        "ok": True,
        "mock_llm": using_mock(),
        "model": result["model"],
        "preview": (result["content"] or "")[:120],
        "latency_ms": result["latency_ms"],
    }


@router.get("/users", response_model=list[UserOut])
async def list_users(admin: User = Depends(require_permission("admin.users")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(select(User).order_by(User.id.asc()))
    return list(result.scalars())


@router.patch("/users/{user_id}", response_model=UserOut)
async def update_user(
    user_id: int,
    payload: UserAdminUpdate,
    admin: User = Depends(require_permission("admin.users")),
    db: AsyncSession = Depends(get_db),
) -> User:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    if user.id == admin.id and payload.status == "disabled":
        raise HTTPException(status_code=400, detail="不能停用当前管理员账号")
    if payload.role:
        role = (await db.execute(select(Role).where(Role.code == payload.role))).scalar_one_or_none()
        if role is None:
            raise HTTPException(status_code=400, detail="角色不存在")
        user.role = payload.role
    if payload.status:
        user.status = payload.status
    await db.commit()
    await db.refresh(user)
    return user


@router.get("/documents", response_model=list[DocumentOut])
async def list_all_documents(admin: User = Depends(require_permission("admin.knowledge")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(
        select(Document, User.email).join(User, User.id == Document.user_id).order_by(Document.id.desc())
    )
    return [_doc_out(document, email) for document, email in result.all()]


@router.post("/documents", response_model=DocumentOut)
async def upload_shared_document(
    file: UploadFile = File(...),
    category: str = Form("共享资料"),
    admin: User = Depends(require_permission("admin.knowledge")),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="文件是空的")
    try:
        document = await ingest_document(
            db,
            user_id=admin.id,
            filename=file.filename or "upload.txt",
            content_type=file.content_type or "text/plain",
            raw=raw,
            scope="shared",
            category=category,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _doc_out(document, admin.email)


@router.get("/documents/{document_id}/chunks", response_model=list[ChunkOut])
async def admin_chunks(
    document_id: int,
    admin: User = Depends(require_permission("admin.knowledge")),
    db: AsyncSession = Depends(get_db),
) -> list[ChunkOut]:
    _ = admin
    result = await db.execute(
        select(Document).options(selectinload(Document.chunks)).where(Document.id == document_id)
    )
    document = result.scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    return [
        ChunkOut(
            id=chunk.id,
            document_id=document.id,
            chunk_index=chunk.chunk_index,
            content=chunk.content,
            filename=document.filename,
        )
        for chunk in sorted(document.chunks, key=lambda item: item.chunk_index)
    ]


@router.post("/documents/{document_id}/reindex", response_model=DocumentOut)
async def reindex(
    document_id: int,
    admin: User = Depends(require_permission("admin.knowledge")),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    result = await db.execute(
        select(Document).options(selectinload(Document.chunks)).where(Document.id == document_id)
    )
    document = result.scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    document = await reindex_document(db, document)
    return _doc_out(document, admin.email)


@router.delete("/documents/{document_id}")
async def delete_any_document(
    document_id: int,
    admin: User = Depends(require_permission("admin.knowledge")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _ = admin
    document = await db.get(Document, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    await db.execute(delete(Chunk).where(Chunk.document_id == document.id))
    await db.delete(document)
    await db.commit()
    return {"ok": True}


@router.get("/conversations")
async def list_conversations(admin: User = Depends(require_permission("admin.audit")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(
        select(Conversation, User.email)
        .join(User, User.id == Conversation.user_id)
        .order_by(Conversation.id.desc())
        .limit(100)
    )
    return [
        {"id": item.id, "title": item.title, "user_id": item.user_id, "email": email, "created_at": item.created_at}
        for item, email in result.all()
    ]


@router.get("/usage")
async def list_usage(admin: User = Depends(require_permission("admin.audit")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(
        select(UsageLog, User.email).join(User, User.id == UsageLog.user_id).order_by(UsageLog.id.desc()).limit(100)
    )
    return [
        {
            "id": item.id,
            "email": email,
            "kind": item.kind,
            "model": item.model,
            "prompt_tokens": item.prompt_tokens,
            "completion_tokens": item.completion_tokens,
            "cost": item.cost,
            "latency_ms": item.latency_ms,
            "created_at": item.created_at,
        }
        for item, email in result.all()
    ]


@router.get("/agent-runs", response_model=list[AgentRunOut])
async def list_agent_runs(admin: User = Depends(require_permission("admin.ops")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(
        select(AgentRun).options(selectinload(AgentRun.steps)).order_by(AgentRun.id.desc()).limit(50)
    )
    return list(result.scalars())


@router.get("/bad-cases", response_model=list[BadCaseOut])
async def list_bad_cases(admin: User = Depends(require_permission("admin.ops")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(select(BadCase).order_by(BadCase.id.desc()).limit(100))
    return list(result.scalars())


@router.get("/feedback", response_model=list[FeedbackOut])
async def list_feedback(admin: User = Depends(require_permission("admin.ops")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(select(AnswerFeedback).order_by(AnswerFeedback.id.desc()).limit(100))
    return list(result.scalars())


@router.get("/announcements", response_model=list[AnnouncementOut])
async def list_announcements(admin: User = Depends(require_permission("admin.announce")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(select(Announcement).order_by(Announcement.id.desc()))
    return list(result.scalars())


@router.post("/announcements", response_model=AnnouncementOut)
async def create_announcement(
    payload: AnnouncementIn,
    admin: User = Depends(require_permission("admin.announce")),
    db: AsyncSession = Depends(get_db),
) -> Announcement:
    _ = admin
    item = Announcement(title=payload.title, content=payload.content, published=payload.published)
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return item


@router.patch("/announcements/{announcement_id}", response_model=AnnouncementOut)
async def update_announcement(
    announcement_id: int,
    payload: AnnouncementIn,
    admin: User = Depends(require_permission("admin.announce")),
    db: AsyncSession = Depends(get_db),
) -> Announcement:
    _ = admin
    item = await db.get(Announcement, announcement_id)
    if item is None:
        raise HTTPException(status_code=404, detail="公告不存在")
    item.title = payload.title
    item.content = payload.content
    item.published = payload.published
    await db.commit()
    await db.refresh(item)
    return item


async def _role_out(db: AsyncSession, role: Role) -> RoleOut:
    result = await db.execute(
        select(Permission.code)
        .join(RolePermission, RolePermission.permission_id == Permission.id)
        .where(RolePermission.role_id == role.id)
        .order_by(Permission.id.asc())
    )
    return RoleOut(
        id=role.id,
        code=role.code,
        name=role.name,
        description=role.description,
        builtin=role.builtin,
        permissions=[row[0] for row in result.all()],
    )


async def _set_role_permissions(db: AsyncSession, role: Role, codes: list[str]) -> None:
    await db.execute(delete(RolePermission).where(RolePermission.role_id == role.id))
    if not codes:
        return
    result = await db.execute(select(Permission).where(Permission.code.in_(codes)))
    for perm in result.scalars():
        db.add(RolePermission(role_id=role.id, permission_id=perm.id))


@router.get("/permissions", response_model=list[PermissionOut])
async def list_permissions(
    admin: User = Depends(require_permission("admin.roles")),
    db: AsyncSession = Depends(get_db),
):
    _ = admin
    result = await db.execute(select(Permission).order_by(Permission.id.asc()))
    return list(result.scalars())


@router.get("/roles", response_model=list[RoleOut])
async def list_roles(
    admin: User = Depends(require_any_permission("admin.roles", "admin.users")),
    db: AsyncSession = Depends(get_db),
):
    _ = admin
    result = await db.execute(select(Role).order_by(Role.id.asc()))
    return [await _role_out(db, role) for role in result.scalars()]


@router.post("/roles", response_model=RoleOut)
async def create_role(
    payload: RoleIn,
    admin: User = Depends(require_permission("admin.roles")),
    db: AsyncSession = Depends(get_db),
) -> RoleOut:
    _ = admin
    exists = (await db.execute(select(Role).where(Role.code == payload.code))).scalar_one_or_none()
    if exists:
        raise HTTPException(status_code=409, detail="角色编码已存在")
    role = Role(code=payload.code, name=payload.name, description=payload.description, builtin=False)
    db.add(role)
    await db.flush()
    await _set_role_permissions(db, role, payload.permissions)
    await db.commit()
    await db.refresh(role)
    return await _role_out(db, role)


@router.put("/roles/{role_id}", response_model=RoleOut)
async def update_role(
    role_id: int,
    payload: RoleIn,
    admin: User = Depends(require_permission("admin.roles")),
    db: AsyncSession = Depends(get_db),
) -> RoleOut:
    _ = admin
    role = await db.get(Role, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="角色不存在")
    role.name = payload.name
    role.description = payload.description
    if not role.builtin:
        role.code = payload.code
    if role.code == "admin":
        result = await db.execute(select(Permission.code))
        await _set_role_permissions(db, role, [row[0] for row in result.all()])
    else:
        await _set_role_permissions(db, role, payload.permissions)
    await db.commit()
    await db.refresh(role)
    return await _role_out(db, role)


@router.delete("/roles/{role_id}")
async def delete_role(
    role_id: int,
    admin: User = Depends(require_permission("admin.roles")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _ = admin
    role = await db.get(Role, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="角色不存在")
    if role.builtin:
        raise HTTPException(status_code=400, detail="内置角色不能删除")
    in_use = await db.scalar(select(func.count(User.id)).where(User.role == role.code))
    if in_use:
        raise HTTPException(status_code=400, detail="仍有用户使用该角色")
    await db.execute(delete(RolePermission).where(RolePermission.role_id == role.id))
    await db.delete(role)
    await db.commit()
    return {"ok": True}
