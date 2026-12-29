from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Chunk, Document
from app.services.documents import build_chunk_rows, extract_text


async def ingest_document(
    db: AsyncSession,
    *,
    user_id: int,
    filename: str,
    content_type: str,
    raw: bytes,
    scope: str = "personal",
    category: str = "未分类",
) -> Document:
    text = extract_text(filename, raw)
    if not text:
        raise ValueError("没能从文件里解析出文本")
    document = Document(
        user_id=user_id,
        filename=filename,
        content_type=content_type or "text/plain",
        status="ready",
        scope=scope,
        category=category or "未分类",
        content=text,
        char_count=len(text),
    )
    db.add(document)
    await db.flush()
    for row in build_chunk_rows(document.id, user_id, text):
        db.add(Chunk(**row))
    await db.commit()
    await db.refresh(document)
    return document


async def reindex_document(db: AsyncSession, document: Document) -> Document:
    text = document.content or "\n\n".join(chunk.content for chunk in document.chunks)
    for chunk in list(document.chunks):
        await db.delete(chunk)
    await db.flush()
    document.content = text
    document.char_count = len(text)
    document.status = "ready"
    for row in build_chunk_rows(document.id, document.user_id, text):
        db.add(Chunk(**row))
    await db.commit()
    await db.refresh(document)
    return document
