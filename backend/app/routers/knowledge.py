from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import AnswerFeedback, BadCase, Chunk, Document, DocumentShare, DocumentVersion, UsageLog, User
from app.schemas import (
    BadCaseCreate,
    BadCaseOut,
    ChunkOut,
    DocumentOut,
    DocumentShareIn,
    DocumentShareOut,
    DocumentVersionContent,
    DocumentVersionOut,
    FeedbackCreate,
    FeedbackOut,
    RagAskRequest,
    RagAskResponse,
    UrlIngestRequest,
)
from app.security import get_current_user
from app.services.documents import extract_text
from app.services.ingest import apply_new_version, ingest_document, ingest_url
from app.services.rag import answer_question, get_document_with_chunks, list_documents

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


async def _can_manage(db: AsyncSession, user: User, document: Document) -> bool:
    if document.user_id == user.id:
        return True
    from app.services.rbac import has_permission

    return await has_permission(db, user, "admin.knowledge")


async def _doc_payload(db: AsyncSession, viewer: User | None, document: Document) -> DocumentOut:
    data = DocumentOut.model_validate(document)
    owner = await db.get(User, document.user_id) if document.user_id else None
    data.owner_email = owner.email if owner else None
    data.is_owner = bool(viewer and document.user_id == viewer.id)
    emails = (
        await db.execute(
            select(User.email)
            .join(DocumentShare, DocumentShare.user_id == User.id)
            .where(DocumentShare.document_id == document.id)
            .order_by(User.email)
        )
    ).scalars().all()
    data.shared_with = list(emails)
    return data


@router.get("/documents", response_model=list[DocumentOut])
async def documents(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    items = await list_documents(db, user.id)
    return [await _doc_payload(db, user, item) for item in items]


@router.post("/documents", response_model=DocumentOut)
async def upload_document(
    file: UploadFile = File(...),
    category: str = Form("个人资料"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="文件是空的")
    try:
        document = await ingest_document(
            db,
            user_id=user.id,
            filename=file.filename or "upload.txt",
            content_type=file.content_type or "text/plain",
            raw=raw,
            scope="personal",
            category=category,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return await _doc_payload(db, user, document)


@router.post("/documents/url", response_model=DocumentOut)
async def upload_from_url(
    payload: UrlIngestRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    try:
        document = await ingest_url(db, user_id=user.id, url=payload.url, category=payload.category)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return await _doc_payload(db, user, document)


@router.get("/documents/{document_id}/chunks", response_model=list[ChunkOut])
async def document_chunks(
    document_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ChunkOut]:
    document = await get_document_with_chunks(db, user.id, document_id)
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


@router.delete("/documents/{document_id}")
async def delete_document(
    document_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    from app.services.rbac import has_permission

    can_manage = await has_permission(db, user, "admin.knowledge")
    if document.scope == "shared" and not can_manage:
        raise HTTPException(status_code=403, detail="共享文档只能由有知识库权限的角色删除")
    if document.user_id != user.id and not can_manage:
        raise HTTPException(status_code=403, detail="不能删除别人的文档")
    await db.execute(delete(Chunk).where(Chunk.document_id == document.id))
    await db.delete(document)
    await db.commit()
    return {"ok": True}


MAX_SHARES_PER_DOCUMENT = 50


async def _share_list(db: AsyncSession, document_id: int) -> list[DocumentShareOut]:
    rows = (
        await db.execute(
            select(User.id, User.email)
            .join(DocumentShare, DocumentShare.user_id == User.id)
            .where(DocumentShare.document_id == document_id)
            .order_by(User.email)
        )
    ).all()
    return [DocumentShareOut(user_id=row[0], email=row[1]) for row in rows]


@router.get("/documents/{document_id}/shares", response_model=list[DocumentShareOut])
async def list_document_shares(
    document_id: int, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    if not await _can_manage(db, user, document):
        raise HTTPException(status_code=403, detail="只有文档所有者可以查看共享名单")
    return await _share_list(db, document.id)


@router.post("/documents/{document_id}/shares", response_model=list[DocumentShareOut])
async def set_document_shares(
    document_id: int,
    payload: DocumentShareIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    if not await _can_manage(db, user, document):
        raise HTTPException(status_code=403, detail="只有文档所有者可以设置共享人员")
    emails = []
    for raw in payload.emails:
        email = str(raw).strip().lower()
        if email and email not in emails:
            emails.append(email)
    if len(emails) > MAX_SHARES_PER_DOCUMENT:
        raise HTTPException(status_code=400, detail=f"最多共享给 {MAX_SHARES_PER_DOCUMENT} 人")
    targets: list[User] = []
    if emails:
        found = (
            await db.execute(select(User).where(User.email.in_(emails), User.status == "active"))
        ).scalars().all()
        found_map = {item.email.lower(): item for item in found}
        missing = [email for email in emails if email not in found_map]
        if missing:
            raise HTTPException(status_code=400, detail=f"这些邮箱不存在或已停用：{'、'.join(missing)}")
        targets = [found_map[email] for email in emails if found_map[email].id != document.user_id]
    existing = (
        await db.execute(select(DocumentShare).where(DocumentShare.document_id == document.id))
    ).scalars().all()
    existing_map = {item.user_id: item for item in existing}
    wanted_ids = {item.id for item in targets}
    for shared_user_id, row in existing_map.items():
        if shared_user_id not in wanted_ids:
            await db.delete(row)
    for target in targets:
        if target.id not in existing_map:
            db.add(DocumentShare(document_id=document.id, user_id=target.id))
    await db.commit()
    return await _share_list(db, document.id)


@router.delete("/documents/{document_id}/shares/{shared_user_id}")
async def remove_document_share(
    document_id: int,
    shared_user_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    if not await _can_manage(db, user, document):
        raise HTTPException(status_code=403, detail="只有文档所有者可以移除共享人员")
    await db.execute(
        delete(DocumentShare).where(
            DocumentShare.document_id == document.id, DocumentShare.user_id == shared_user_id
        )
    )
    await db.commit()
    return {"ok": True}


@router.get("/documents/{document_id}/versions", response_model=list[DocumentVersionOut])
async def list_document_versions(
    document_id: int, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    rows = (
        await db.execute(
            select(DocumentVersion)
            .where(DocumentVersion.document_id == document.id)
            .order_by(DocumentVersion.version.desc())
        )
    ).scalars().all()
    return list(rows)


@router.get("/documents/{document_id}/versions/{version}/content", response_model=DocumentVersionContent)
async def get_document_version_content(
    document_id: int,
    version: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    row = (
        await db.execute(
            select(DocumentVersion).where(
                DocumentVersion.document_id == document.id, DocumentVersion.version == version
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="版本不存在")
    return DocumentVersionContent(version=row.version, filename=row.filename, content=row.content, note=row.note)


@router.post("/documents/{document_id}/overwrite", response_model=DocumentOut)
async def overwrite_document(
    document_id: int,
    file: UploadFile | None = File(None),
    content: str = Form(""),
    note: str = Form(""),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    if not await _can_manage(db, user, document):
        raise HTTPException(status_code=403, detail="只有文档所有者可以覆盖更新")
    if file is not None:
        raw = await file.read()
        if not raw:
            raise HTTPException(status_code=400, detail="文件是空的")
        try:
            text = extract_text(file.filename or document.filename, raw)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=400, detail=f"文件解析失败：{exc}") from exc
        document.content_type = file.content_type or document.content_type
        default_note = f"上传 {file.filename or '新文件'} 覆盖"
    else:
        text = content.strip()
        default_note = "覆盖更新"
    if not text:
        raise HTTPException(status_code=400, detail="新内容不能为空")
    try:
        document = await apply_new_version(db, document, text, note=note or default_note, editor_id=user.id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return await _doc_payload(db, user, document)


@router.post("/documents/{document_id}/versions/{version}/restore", response_model=DocumentOut)
async def restore_document_version(
    document_id: int,
    version: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    if not await _can_manage(db, user, document):
        raise HTTPException(status_code=403, detail="只有文档所有者可以恢复版本")
    row = (
        await db.execute(
            select(DocumentVersion).where(
                DocumentVersion.document_id == document.id, DocumentVersion.version == version
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="版本不存在")
    document = await apply_new_version(
        db, document, row.content, note=f"恢复到 v{version}", editor_id=user.id
    )
    return await _doc_payload(db, user, document)


@router.post("/ask", response_model=RagAskResponse)
async def ask(
    payload: RagAskRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> RagAskResponse:
    from app.services.runtime import task_model

    result = await answer_question(
        db,
        user.id,
        payload.question,
        payload.document_id,
        model=task_model("rag", payload.model),
        retrieval_mode=payload.retrieval_mode,
    )
    db.add(
        UsageLog(
            user_id=user.id,
            kind="rag",
            model=result["model"],
            prompt_tokens=result["prompt_tokens"],
            completion_tokens=result["completion_tokens"],
            cost=result["cost"],
            latency_ms=result["latency_ms"],
        )
    )
    await db.commit()
    return RagAskResponse(
        answer=result["answer"],
        refused=result["refused"],
        citations=result["citations"],
        prompt_tokens=result["prompt_tokens"],
        completion_tokens=result["completion_tokens"],
        cost=result["cost"],
    )


@router.get("/bad-cases", response_model=list[BadCaseOut])
async def list_bad_cases(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(BadCase).where(BadCase.user_id == user.id).order_by(BadCase.id.desc()))
    return list(result.scalars())


@router.post("/bad-cases", response_model=BadCaseOut)
async def create_bad_case(
    payload: BadCaseCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BadCase:
    item = BadCase(user_id=user.id, kind=payload.kind, question=payload.question, note=payload.note)
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return item


@router.post("/feedback", response_model=FeedbackOut)
async def create_feedback(
    payload: FeedbackCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AnswerFeedback:
    item = AnswerFeedback(
        user_id=user.id,
        question=payload.question,
        answer=payload.answer,
        rating=payload.rating,
        note=payload.note,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return item
