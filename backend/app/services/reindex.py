"""切片向量索引重建：切换 Embedding 模型或切片结构升级后自动同步。"""

from __future__ import annotations

import logging

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Chunk, Document
from app.services.documents import build_chunk_rows_async
from app.services.embeddings import embed_texts_async, embedding_profile
from app.services.vector_index import ensure_pgvector_index, is_postgres, sync_pgvector_rows

logger = logging.getLogger(__name__)


async def reindex_document(db: AsyncSession, document: Document, profile: str) -> int:
    """重建单个文档的切片与向量，返回新切片数。"""
    rows = await build_chunk_rows_async(
        document.id, document.user_id, document.content or "", filename=document.filename
    )
    await db.execute(delete(Chunk).where(Chunk.document_id == document.id))
    for row in rows:
        db.add(Chunk(**row))
    return len(rows)


async def reindex_stale_documents(
    db: AsyncSession, *, force: bool = False, limit: int = 200
) -> dict:
    """把向量 profile 或结构化元数据过期（heading_path/page_no 列缺失）的文档重新切片。"""
    current = embedding_profile()
    docs = (await db.execute(select(Document).order_by(Document.id).limit(limit))).scalars().all()
    if not docs:
        return {"checked": 0, "reindexed": 0, "chunks": 0, "profile": current}

    doc_ids = [doc.id for doc in docs]
    existing = (await db.execute(select(Chunk).where(Chunk.document_id.in_(doc_ids)))).scalars().all()
    by_doc: dict[int, list[Chunk]] = {}
    for chunk in existing:
        by_doc.setdefault(chunk.document_id, []).append(chunk)

    stale: list[Document] = []
    for doc in docs:
        chunks = by_doc.get(doc.id, [])
        if force or not chunks:
            stale.append(doc)
            continue
        if any((chunk.embedding_profile or "") != current for chunk in chunks):
            stale.append(doc)
            continue
        # 旧版切片没有结构化字段，也一并重建以启用精确引用
        if any(not chunk.heading_path and not chunk.page_no and chunk.chunk_index > 0 for chunk in chunks):
            stale.append(doc)

    chunk_count = 0
    for doc in stale:
        chunk_count += await reindex_document(db, doc, current)
    if stale:
        await db.commit()

    # PostgreSQL：维护 vector 列与 HNSW 索引，加速候选召回
    if is_postgres(db):
        probe, _ = await embed_texts_async(["索引维度探测"])
        dim = len(probe[0]) if probe else 384
        async with db.bind.begin() as conn:
            ready = await ensure_pgvector_index(conn, dim)
            if ready:
                all_chunks = (await db.execute(select(Chunk).where(Chunk.embedding_profile == current))).scalars().all()
                await sync_pgvector_rows(
                    conn,
                    [(c.id, c.embedding if isinstance(c.embedding, list) else []) for c in all_chunks],
                )
    return {"checked": len(docs), "reindexed": len(stale), "chunks": chunk_count, "profile": current}
