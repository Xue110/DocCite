from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import AnswerFeedback, BadCase, Chunk, Document, DocumentShare, DocumentVersion, UsageLog, User
from app.schemas import (
    BadCaseCreate,
    BadCaseOut,
    CategoryItem,
    CategoryResponse,
    ChunkOut,
    DocumentContent,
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
from app.core.security import get_current_user, require_permission, user_label_column
from app.services.documents import UploadTooLargeError, extract_text, read_upload_limit
from app.services.ingest import apply_new_version, ingest_document, ingest_url
from app.services.rag import answer_question, get_document_with_chunks, list_documents, visible_documents_clause

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


async def _can_manage(db: AsyncSession, user: User, document: Document) -> bool:
    if document.user_id == user.id:
        return True
    from app.services.rbac import has_permission

    return await has_permission(db, user, "admin.knowledge")


async def doc_payloads(
    db: AsyncSession, viewer: User | None, documents: list[Document]
) -> list[DocumentOut]:
    """批量组装文档响应：一次查全部 owner、一次查全部定向共享，避免 N+1。"""
    if not documents:
        return []
    owner_ids = {doc.user_id for doc in documents if doc.user_id}
    owners: dict[int, str] = {}
    if owner_ids:
        owner_rows = (await db.execute(select(User.id, user_label_column()).where(User.id.in_(owner_ids)))).all()
        owners = {int(uid): str(email) for uid, email in owner_rows}
    doc_ids = [doc.id for doc in documents]
    shared_map: dict[int, list[str]] = {doc_id: [] for doc_id in doc_ids}
    share_rows = (
        await db.execute(
            select(DocumentShare.document_id, User.email)
            .join(User, DocumentShare.user_id == User.id)
            .where(DocumentShare.document_id.in_(doc_ids))
            .order_by(user_label_column())
        )
    ).all()
    for doc_id, email in share_rows:
        shared_map.setdefault(int(doc_id), []).append(str(email))
    payloads: list[DocumentOut] = []
    for doc in documents:
        data = DocumentOut.model_validate(doc)
        data.owner_email = owners.get(doc.user_id)
        data.is_owner = bool(viewer and doc.user_id == viewer.id)
        data.shared_with = shared_map.get(doc.id, [])
        payloads.append(data)
    return payloads


async def _doc_payload(db: AsyncSession, viewer: User | None, document: Document) -> DocumentOut:
    return (await doc_payloads(db, viewer, [document]))[0]


@router.get("/documents", response_model=list[DocumentOut])
async def documents(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    items = await list_documents(db, user.id)
    return await doc_payloads(db, user, items)


@router.get("/categories", response_model=CategoryResponse)
async def categories(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> CategoryResponse:
    """标准分类 + 自定义分类 + 后台元数据覆盖，并给出各自文档数。"""
    from app.services.category_service import category_counts, list_category_rows

    rows = await list_category_rows(db, user.id)
    total = sum(row["count"] for row in rows)
    return CategoryResponse(
        categories=[CategoryItem(**row) for row in rows],
        total_documents=total,
        total_categories=len(rows),
    )


@router.post("/documents", response_model=DocumentOut)
async def upload_document(
    file: UploadFile = File(...),
    category: str = Form("个人资料"),
    user: User = Depends(require_permission("docs.manage")),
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
    user: User = Depends(require_permission("docs.manage")),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    try:
        document = await ingest_url(db, user_id=user.id, url=payload.url, category=payload.category)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return await _doc_payload(db, user, document)


@router.get("/documents/{document_id}/content", response_model=DocumentContent)
async def document_content(
    document_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DocumentContent:
    """返回文档完整正文，供「预览完整文档」使用；仅本人、全员共享或定向共享给自己的文档可见。"""
    document = (
        await db.execute(
            select(Document).where(Document.id == document_id, visible_documents_clause(user.id))
        )
    ).scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    content = document.content or ""
    if not content.strip():
        # 历史文档正文可能未落 content，退回用切片顺序拼接
        chunk_rows = (
            await db.execute(
                select(Chunk.content).where(Chunk.document_id == document.id).order_by(Chunk.chunk_index)
            )
        ).scalars().all()
        content = "\n\n".join(chunk_rows)
    return DocumentContent(
        id=document.id,
        filename=document.filename,
        category=document.category or "未分类",
        content_type=document.content_type or "text/plain",
        char_count=document.char_count or len(content),
        version=document.version or 1,
        content=content,
    )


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
    user: User = Depends(require_permission("docs.manage")),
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
            select(User.id, user_label_column())
            .join(DocumentShare, DocumentShare.user_id == User.id)
            .where(DocumentShare.document_id == document_id)
            .order_by(user_label_column())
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
    user: User = Depends(require_permission("docs.manage")),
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
    user: User = Depends(require_permission("docs.manage")),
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
    user: User = Depends(require_permission("docs.manage")),
    db: AsyncSession = Depends(get_db),
) -> DocumentOut:
    document = await get_document_with_chunks(db, user.id, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    if not await _can_manage(db, user, document):
        raise HTTPException(status_code=403, detail="只有文档所有者可以覆盖更新")
    if file is not None:
        try:
            raw = await read_upload_limit(file)
        except UploadTooLargeError as exc:
            raise HTTPException(status_code=413, detail=str(exc)) from exc
        if not raw:
            raise HTTPException(status_code=400, detail="文件是空的")
        try:
            text = extract_text(file.filename or document.filename, raw)
        except UploadTooLargeError as exc:
            raise HTTPException(status_code=413, detail=str(exc)) from exc
        except ValueError as exc:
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
    user: User = Depends(require_permission("docs.manage")),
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
    user: User = Depends(require_permission("knowledge.ask")),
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
    user: User = Depends(require_permission("knowledge.ask")),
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
    user: User = Depends(require_permission("knowledge.ask")),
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
