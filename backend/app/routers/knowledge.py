from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import AnswerFeedback, BadCase, Chunk, Document, UsageLog, User
from app.schemas import (
    BadCaseCreate,
    BadCaseOut,
    ChunkOut,
    DocumentOut,
    FeedbackCreate,
    FeedbackOut,
    RagAskRequest,
    RagAskResponse,
)
from app.security import get_current_user
from app.services.ingest import ingest_document
from app.services.rag import answer_question, get_document_with_chunks, list_documents

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


def _document_out(document: Document) -> DocumentOut:
    return DocumentOut.model_validate(document)


@router.get("/documents", response_model=list[DocumentOut])
async def documents(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return [_document_out(item) for item in await list_documents(db, user.id)]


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
    return _document_out(document)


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


@router.post("/ask", response_model=RagAskResponse)
async def ask(
    payload: RagAskRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> RagAskResponse:
    from app.services.runtime import resolve_model

    result = await answer_question(db, user.id, payload.question, payload.document_id, model=resolve_model(payload.model))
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
