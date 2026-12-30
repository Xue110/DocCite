import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import get_db
from app.models import (
    AgentActionLog,
    AgentRun,
    Announcement,
    AnswerFeedback,
    BadCase,
    Chunk,
    Conversation,
    Document,
    Message,
    Permission,
    Role,
    RolePermission,
    UsageLog,
    User,
    UserRole,
    VisionEvent,
)
from app.schemas import (
    PHONE_PATTERN,
    USERNAME_PATTERN,
    AdminUserCreate,
    AgentRunOut,
    AnnouncementIn,
    AnnouncementOut,
    BadCaseOut,
    ChunkOut,
    DocumentOut,
    EmailTestRequest,
    FeedbackOut,
    PermissionOut,
    RoleIn,
    RoleOut,
    SettingsUpdate,
    StorageConfigUpdate,
    UserAdminUpdate,
    UserCreate,
    UserOut,
    VisionConfigUpdate,
    WebhookTestRequest,
)
from app.core.security import get_user_by_username, hash_password, require_any_permission, require_permission, user_display_name, user_label_column
from app.db.seed import seed_user_handbook
from app.services.agent_audit import CATEGORY_LABELS, RISK_LABELS, STATUS_LABELS
from app.services.documents import UploadTooLargeError, read_upload_limit
from app.services.ingest import ingest_document, reindex_document
from app.services.llm import LLMError, complete, list_models, using_mock
from app.services.notify import NotifyError, send_email, send_webhook
from app.services.runtime import public_settings, save_settings
from app.services.rbac import ensure_user_role, get_user_role_codes, set_user_roles
from app.services.vision import test_capabilities, vision_capabilities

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
    role_rows = (
        await db.execute(
            select(Role.code, func.count(UserRole.id))
            .join(UserRole, UserRole.role_id == Role.id)
            .group_by(Role.code)
            .order_by(Role.code)
        )
    ).all()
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
        "admin": user_display_name(admin),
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
    if data.get("clear_vision_keys"):
        values["clear_vision_keys"] = "true"
    if data.get("clear_storage_keys"):
        values["clear_storage_keys"] = "true"
    for key, value in data.items():
        if key in {"llm_cheap_model", "embedding_model", "embedding_base_url"}:
            # 允许清空（取消便宜模型路由 / 关闭远程向量）
            values[key] = str(value or "")
            continue
        if key == "allow_registration":
            values[key] = "true" if value else "false"
            continue
        if key in {"clear_api_key", "clear_vision_keys", "clear_storage_keys"} or value is None or value == "" or value is False:
            continue
        if key in {"llm_models", "llm_model_catalog", "llm_economy_tasks"}:
            import json
            values[key] = json.dumps(value, ensure_ascii=False)
            continue
        values[key] = str(value)
    await save_settings(db, values)
    return public_settings()


@router.post("/settings/test-email")
async def test_email(
    payload: EmailTestRequest,
    admin: User = Depends(require_permission("admin.settings")),
) -> dict:
    to = payload.to.strip() or admin.email or user_display_name(admin)
    try:
        await send_email(
            to,
            "DocCite 邮件通知测试",
            "这是一封来自 DocCite 的测试邮件，说明当前的 SMTP 配置可以正常发送邮件。",
        )
    except NotifyError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "to": to}


@router.post("/settings/test-webhook")
async def test_webhook(
    payload: WebhookTestRequest,
    admin: User = Depends(require_permission("admin.settings")),
) -> dict:
    _ = admin
    text = payload.text.strip() or "DocCite 群机器人测试：配置成功后，提醒和通知会推送到这个群。"
    try:
        await send_webhook(text)
    except NotifyError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True}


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


VISION_SCOPE_KINDS = ("detect", "vision_chat")
VISION_SETTING_KEYS = (
    "vision_engine", "vision_model", "baidu_vision_api_key_masked",
    "baidu_vision_secret_key_masked", "baidu_vision_configured",
)
STORAGE_SETTING_KEYS = (
    "oss_access_key_id_masked", "oss_access_key_secret_masked", "oss_bucket",
    "oss_endpoint", "oss_prefix", "oss_custom_domain", "oss_configured",
)


def _scope_condition(scope: str):
    """把调用日志按服务域切开：识别/图文问答归视觉服务，上传归图片存储。"""
    if scope == "storage":
        return or_(
            VisionEvent.kind == "upload",
            and_(VisionEvent.kind == "test", VisionEvent.engine == "storage"),
        )
    return or_(
        VisionEvent.kind.in_(VISION_SCOPE_KINDS),
        and_(VisionEvent.kind == "test", VisionEvent.engine == "vision"),
    )


async def _service_stats(db: AsyncSession, scope: str) -> dict:
    cond = _scope_condition(scope)
    total = int(await db.scalar(select(func.count(VisionEvent.id)).where(cond)) or 0)
    errors = int(await db.scalar(select(func.count(VisionEvent.id)).where(cond, VisionEvent.status == "error")) or 0)
    avg_latency = float(await db.scalar(select(func.coalesce(func.avg(VisionEvent.latency_ms), 0)).where(cond)) or 0)
    detect_count = int(await db.scalar(select(func.count(VisionEvent.id)).where(cond, VisionEvent.kind == "detect")) or 0)
    upload_count = int(await db.scalar(select(func.count(VisionEvent.id)).where(cond, VisionEvent.kind == "upload")) or 0)
    chat_count = int(await db.scalar(select(func.count(VisionEvent.id)).where(cond, VisionEvent.kind == "vision_chat")) or 0)

    kind_rows = (await db.execute(
        select(VisionEvent.kind, func.count(VisionEvent.id)).where(cond).group_by(VisionEvent.kind)
    )).all()
    engine_rows = (await db.execute(
        select(VisionEvent.engine, func.count(VisionEvent.id)).where(cond).group_by(VisionEvent.engine)
    )).all()
    day_col = func.date(VisionEvent.created_at)
    day_rows = (
        await db.execute(
            select(day_col, func.count(VisionEvent.id), func.coalesce(func.avg(VisionEvent.latency_ms), 0))
            .where(cond)
            .group_by(day_col)
            .order_by(day_col)
        )
    ).all()
    day_map = {
        str(day): {"count": int(count or 0), "latency": int(latency or 0)}
        for day, count, latency in day_rows
    }
    today = datetime.now(timezone.utc).date()
    trend = []
    for offset in range(6, -1, -1):
        key = (today - timedelta(days=offset)).isoformat()
        item = day_map.get(key, {"count": 0, "latency": 0})
        trend.append({"date": key[5:], "count": item["count"], "latency_ms": item["latency"]})

    recent_rows = (
        await db.execute(
            select(VisionEvent, user_label_column())
            .join(User, User.id == VisionEvent.user_id)
            .where(cond)
            .order_by(VisionEvent.id.desc())
            .limit(50)
        )
    ).all()
    recent = [
        {
            "id": row.id,
            "email": email,
            "kind": row.kind,
            "engine": row.engine,
            "model": row.model,
            "status": row.status,
            "latency_ms": row.latency_ms,
            "detail": row.detail,
            "created_at": row.created_at.isoformat() if row.created_at else "",
        }
        for row, email in recent_rows
    ]
    all_settings = public_settings()
    keys = STORAGE_SETTING_KEYS if scope == "storage" else VISION_SETTING_KEYS
    return {
        "scope": scope,
        "total": total,
        "errors": errors,
        "success_rate": round((total - errors) / total * 100, 1) if total else 0.0,
        "avg_latency_ms": int(avg_latency),
        "detect_count": detect_count,
        "upload_count": upload_count,
        "chat_count": chat_count,
        "by_kind": [{"name": kind, "value": int(count)} for kind, count in kind_rows],
        "by_engine": [{"name": engine or "未指定", "value": int(count)} for engine, count in engine_rows],
        "trend": trend,
        "recent": recent,
        "capabilities": await vision_capabilities(),
        "settings": {key: all_settings[key] for key in keys},
    }


@router.get("/vision/stats")
async def vision_stats(
    admin: User = Depends(require_permission("admin.vision")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """视觉识别服务运行监测：识别与图文问答的调用记录。"""
    _ = admin
    return await _service_stats(db, "vision")


@router.get("/storage/stats")
async def storage_stats(
    admin: User = Depends(require_permission("admin.storage")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """图片存储运行监测：上传与 OSS 连通性测试的调用记录。"""
    _ = admin
    return await _service_stats(db, "storage")


SERVICE_SECRET_KEYS = {
    "baidu_vision_api_key",
    "baidu_vision_secret_key",
    "oss_access_key_id",
    "oss_access_key_secret",
}


async def _save_service_config(db: AsyncSession, payload, scope: str) -> dict:
    values: dict[str, str] = {}
    data = payload.model_dump(exclude_unset=True)
    clear_key = "clear_storage_keys" if scope == "storage" else "clear_vision_keys"
    if data.get(clear_key):
        values[clear_key] = "true"
    for key, value in data.items():
        if key == clear_key or value is None or value is False:
            continue
        # 密钥留空表示不修改；非密钥字段允许清空（传空字符串即清除）
        if key in SERVICE_SECRET_KEYS and str(value).strip() == "":
            continue
        values[key] = str(value)
    await save_settings(db, values)
    return {key: public_settings()[key] for key in (STORAGE_SETTING_KEYS if scope == "storage" else VISION_SETTING_KEYS)}


@router.put("/vision/config")
async def update_vision_config(
    payload: VisionConfigUpdate,
    admin: User = Depends(require_permission("admin.vision")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """只保存视觉识别服务配置，与图片存储配置互不影响。"""
    _ = admin
    return await _save_service_config(db, payload, "vision")


@router.put("/storage/config")
async def update_storage_config(
    payload: StorageConfigUpdate,
    admin: User = Depends(require_permission("admin.storage")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """只保存图片存储配置，与视觉识别服务配置互不影响。"""
    _ = admin
    return await _save_service_config(db, payload, "storage")


async def _run_service_test(db: AsyncSession, admin: User, scope: str) -> dict:
    result = await test_capabilities(scope)
    ok = all(bool(item.get("ok")) for item in result.values() if isinstance(item, dict))
    engine = "storage" if scope == "storage" else "vision"
    db.add(
        VisionEvent(
            user_id=admin.id,
            kind="test",
            engine=engine,
            status="ok" if ok else "error",
            detail="; ".join(
                f"{key}:{'ok' if value.get('ok') else value.get('error', '')}" for key, value in result.items()
            )[:1000],
        )
    )
    await db.commit()
    return {"ok": ok, **result}


@router.post("/vision/test")
async def test_vision_services(
    admin: User = Depends(require_permission("admin.vision")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """视觉服务连通性测试：百度视觉鉴权、视觉模型可用性。"""
    return await _run_service_test(db, admin, "vision")


@router.post("/storage/test")
async def test_storage_service(
    admin: User = Depends(require_permission("admin.storage")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """图片存储连通性测试：OSS 写入。"""
    return await _run_service_test(db, admin, "storage")


def _user_out(user: User, roles: list[str]) -> UserOut:
    data = UserOut.model_validate(user)
    data.roles = roles or ([user.role] if user.role else [])
    return data


@router.get("/users", response_model=list[UserOut])
async def list_users(admin: User = Depends(require_permission("admin.users")), db: AsyncSession = Depends(get_db)):
    _ = admin
    users = list((await db.execute(select(User).order_by(User.id.asc()))).scalars())
    rows = (
        await db.execute(
            select(UserRole.user_id, Role.code)
            .join(Role, Role.id == UserRole.role_id)
            .order_by(Role.id.asc())
        )
    ).all()
    role_map: dict[int, list[str]] = {}
    for uid, code in rows:
        role_map.setdefault(uid, []).append(code)
    return [_user_out(user, role_map.get(user.id, [])) for user in users]


@router.post("/users", response_model=UserOut)
async def create_user(
    payload: AdminUserCreate,
    admin: User = Depends(require_permission("admin.users")),
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    _ = admin
    email = payload.email.lower()
    exists = await db.execute(select(User).where(User.email == email))
    if exists.scalar_one_or_none() is not None:
        raise HTTPException(status_code=409, detail="这个邮箱已经存在")
    username = (payload.username or "").strip()
    if username:
        if not re.fullmatch(USERNAME_PATTERN, username):
            raise HTTPException(status_code=400, detail="用户名需为 2-30 位文字、字母、数字或 . _ -")
        if await get_user_by_username(db, username):
            raise HTTPException(status_code=409, detail="这个用户名已被使用")
    else:
        username = email.split("@", 1)[0]
        if await get_user_by_username(db, username):
            username = None
    user = User(email=email, username=username, password_hash=hash_password(payload.password), role="user", status="active")
    db.add(user)
    await db.flush()
    try:
        await set_user_roles(db, user, payload.roles or ["user"])
    except ValueError as exc:
        await db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await seed_user_handbook(db, user.id)
    await db.commit()
    await db.refresh(user)
    return _user_out(user, await get_user_role_codes(db, user))


@router.patch("/users/{user_id}", response_model=UserOut)
async def update_user(
    user_id: int,
    payload: UserAdminUpdate,
    admin: User = Depends(require_permission("admin.users")),
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    fields = payload.model_fields_set
    if user.id == admin.id and payload.status == "disabled":
        raise HTTPException(status_code=400, detail="不能停用当前管理员账号")

    # 账号信息：用户名 / 邮箱 / 手机号
    if "username" in fields:
        raw = (payload.username or "").strip()
        if raw and not re.fullmatch(USERNAME_PATTERN, raw):
            raise HTTPException(status_code=400, detail="用户名需为 2-30 位文字、字母、数字或 . _ -")
        if raw:
            taken = await db.scalar(select(func.count(User.id)).where(User.username == raw, User.id != user.id))
            if taken:
                raise HTTPException(status_code=409, detail="这个用户名已被使用")
        user.username = raw or None
    if "email" in fields and payload.email is not None:
        email = str(payload.email).strip().lower()
        if email:
            taken = await db.scalar(select(func.count(User.id)).where(User.email == email, User.id != user.id))
            if taken:
                raise HTTPException(status_code=409, detail="这个邮箱已经存在")
            user.email = email
    if "phone" in fields and payload.phone is not None:
        phone = payload.phone.strip()
        if phone and not re.fullmatch(PHONE_PATTERN, phone):
            raise HTTPException(status_code=400, detail="手机号格式不正确")
        if phone:
            taken = await db.scalar(select(func.count(User.id)).where(User.phone == phone, User.id != user.id))
            if taken:
                raise HTTPException(status_code=409, detail="这个手机号已被使用")
        user.phone = phone or None
    if payload.password:
        user.password_hash = hash_password(payload.password)

    # 角色：支持多角色（roles）；旧字段 role 仍兼容，等价于只配置这一个角色
    if "roles" in fields or payload.role:
        if user.id == admin.id:
            raise HTTPException(status_code=400, detail="不能修改当前登录账号的角色")
        codes = payload.roles if payload.roles is not None else [payload.role or ""]
        try:
            await set_user_roles(db, user, codes)
        except ValueError as exc:
            await db.rollback()
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if payload.status:
        user.status = payload.status
    await db.commit()
    await db.refresh(user)
    return _user_out(user, await get_user_role_codes(db, user))


@router.get("/documents", response_model=list[DocumentOut])
async def list_all_documents(admin: User = Depends(require_permission("admin.knowledge")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(
        select(Document, user_label_column()).join(User, User.id == Document.user_id).order_by(Document.id.desc())
    )
    return [_doc_out(document, email) for document, email in result.all()]


@router.post("/documents", response_model=DocumentOut)
async def upload_shared_document(
    file: UploadFile = File(...),
    category: str = Form("共享资料"),
    admin: User = Depends(require_permission("admin.knowledge")),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    try:
        raw = await read_upload_limit(file)
    except UploadTooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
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
        select(Conversation, user_label_column())
        .join(User, User.id == Conversation.user_id)
        .order_by(Conversation.id.desc())
        .limit(100)
    )
    return [
        {"id": item.id, "title": item.title, "user_id": item.user_id, "email": email, "created_at": item.created_at}
        for item, email in result.all()
    ]


@router.get("/conversations/{conversation_id}/messages")
async def admin_conversation_messages(
    conversation_id: int,
    admin: User = Depends(require_permission("admin.audit")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """后台查看某个会话的完整对话历史（只读）。"""
    _ = admin
    found = (
        await db.execute(
            select(Conversation, user_label_column())
            .join(User, User.id == Conversation.user_id)
            .where(Conversation.id == conversation_id)
        )
    ).first()
    if found is None:
        raise HTTPException(status_code=404, detail="会话不存在")
    conversation, email = found
    rows = (
        await db.execute(
            select(Message).where(Message.conversation_id == conversation_id).order_by(Message.id.asc())
        )
    ).scalars().all()
    return {
        "id": conversation.id,
        "title": conversation.title,
        "email": email,
        "user_id": conversation.user_id,
        "created_at": conversation.created_at,
        "messages": [
            {
                "id": item.id,
                "role": item.role,
                "content": item.content,
                "created_at": item.created_at,
                "prompt_tokens": item.prompt_tokens,
                "completion_tokens": item.completion_tokens,
                "cost": item.cost,
            }
            for item in rows
        ],
    }


@router.get("/usage")
async def list_usage(admin: User = Depends(require_permission("admin.audit")), db: AsyncSession = Depends(get_db)):
    _ = admin
    result = await db.execute(
        select(UsageLog, user_label_column()).join(User, User.id == UsageLog.user_id).order_by(UsageLog.id.desc()).limit(100)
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


@router.get("/agent-actions")
async def list_agent_actions(
    user_id: int | None = None,
    action: str = "",
    status: str = "",
    risk: str = "",
    category: str = "",
    keyword: str = "",
    days: int = 0,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    admin: User = Depends(require_permission("admin.audit")),
    db: AsyncSession = Depends(get_db),
):
    """全局智能助手操作记录：每次工具调用、结果、审批与任务状态变化都可按用户/操作等筛选。"""
    _ = admin
    clauses = []
    if user_id is not None:
        clauses.append(AgentActionLog.user_id == user_id)
    if action:
        clauses.append(AgentActionLog.action == action)
    if status:
        clauses.append(AgentActionLog.status == status)
    if risk:
        clauses.append(AgentActionLog.risk == risk)
    if category:
        clauses.append(AgentActionLog.category == category)
    if days > 0:
        clauses.append(AgentActionLog.created_at >= datetime.now() - timedelta(days=min(days, 365)))
    if keyword.strip():
        kw = f"%{keyword.strip()}%"
        clauses.append(
            or_(
                AgentActionLog.goal.like(kw),
                AgentActionLog.action.like(kw),
                AgentActionLog.action_label.like(kw),
                User.email.like(kw),
                User.username.like(kw),
                User.phone.like(kw),
            )
        )

    count_stmt = select(func.count(AgentActionLog.id)).outerjoin(User, User.id == AgentActionLog.user_id)
    if clauses:
        count_stmt = count_stmt.where(*clauses)
    total = (await db.execute(count_stmt)).scalar() or 0

    stmt = select(AgentActionLog, user_label_column()).outerjoin(User, User.id == AgentActionLog.user_id)
    if clauses:
        stmt = stmt.where(*clauses)
    rows = (await db.execute(stmt.order_by(AgentActionLog.id.desc()).limit(limit).offset(offset))).all()

    users = (await db.execute(select(User.id, user_label_column()).order_by(User.id))).all()
    actions = (
        await db.execute(
            select(AgentActionLog.action, func.max(AgentActionLog.action_label)).group_by(AgentActionLog.action)
        )
    ).all()
    return {
        "items": [
            {
                "id": item.id,
                "user_id": item.user_id,
                "email": email or f"已删除用户 #{item.user_id}",
                "run_id": item.run_id,
                "step_id": item.step_id,
                "action": item.action,
                "action_label": item.action_label,
                "category": item.category,
                "risk": item.risk,
                "status": item.status,
                "goal": item.goal,
                "detail": item.detail,
                "created_at": item.created_at,
            }
            for item, email in rows
        ],
        "total": total,
        "limit": limit,
        "offset": offset,
        "filters": {
            "users": [{"id": uid, "email": mail} for uid, mail in users],
            "actions": [{"value": name, "label": label or name} for name, label in actions],
            "statuses": [{"value": key, "label": value} for key, value in STATUS_LABELS.items()],
            "categories": [{"value": key, "label": value} for key, value in CATEGORY_LABELS.items()],
            "risks": [{"value": key, "label": value} for key, value in RISK_LABELS.items() if key],
        },
    }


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
    in_use = await db.scalar(select(func.count(UserRole.id)).where(UserRole.role_id == role.id))
    if in_use:
        raise HTTPException(status_code=400, detail="仍有用户使用该角色")
    await db.execute(delete(UserRole).where(UserRole.role_id == role.id))
    await db.execute(delete(RolePermission).where(RolePermission.role_id == role.id))
    await db.delete(role)
    await db.commit()
    return {"ok": True}


@router.post("/reindex-embeddings")
async def reindex_embeddings(
    force: bool = False,
    admin: User = Depends(require_permission("admin.settings")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """手动触发切片与向量索引重建（切换 Embedding 模型后使用）。"""
    _ = admin
    from app.services.reindex import reindex_stale_documents

    return await reindex_stale_documents(db, force=force)
