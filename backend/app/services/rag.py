from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Chunk, Document, DocumentShare
from app.services.clock import with_current_time
from app.services.embeddings import batch_cosine, embed_texts_async, keyword_score
from app.services.llm import complete
from app.services.runtime import get_runtime, task_model
from app.services.vector_index import pgvector_candidate_ids

RETRIEVAL_MODES = {"hybrid", "semantic", "keyword"}


def visible_documents_clause(user_id: int):
    """当前用户可见的文档：自己的 + 全员共享的 + 定向共享给自己的。"""
    shared_ids = select(DocumentShare.document_id).where(DocumentShare.user_id == user_id)
    return or_(Document.user_id == user_id, Document.scope == "shared", Document.id.in_(shared_ids))


async def retrieve(
    db: AsyncSession,
    user_id: int,
    query: str,
    document_id: int | None = None,
    top_k: int | None = None,
    mode: str = "hybrid",
) -> list[dict]:
    settings = get_runtime()
    limit = top_k or settings.rag_top_k
    query_vectors, query_profile = await embed_texts_async([query])
    query_vec = query_vectors[0]
    alpha = max(0.0, min(1.0, settings.rag_hybrid_alpha))
    mode = mode if mode in RETRIEVAL_MODES else "hybrid"
    stmt = (
        select(Chunk, Document.filename)
        .join(Document, Document.id == Chunk.document_id)
        .where(
            or_(
                Chunk.user_id == user_id,
                Document.scope == "shared",
                Document.id.in_(select(DocumentShare.document_id).where(DocumentShare.user_id == user_id)),
            )
        )
    )
    if document_id is not None:
        stmt = stmt.where(Chunk.document_id == document_id)

    rows = (await db.execute(stmt)).all()
    # 优先使用同一向量配置的切片；尚无匹配时退回到全量，避免历史索引导致检索空结果
    same_profile = [row for row in rows if (row[0].embedding_profile or "") == query_profile]
    candidates = same_profile or rows
    if same_profile and mode != "keyword":
        pg_ids = await pgvector_candidate_ids(db, query_vec, max(limit * 6, 40))
        if pg_ids:
            id_set = set(pg_ids)
            narrowed = [row for row in candidates if row[0].id in id_set]
            if narrowed:
                candidates = narrowed

    vectors = []
    for chunk, _ in candidates:
        embedding = chunk.embedding or []
        vectors.append(list(embedding) if isinstance(embedding, (list, tuple)) else [])
    cosine_scores = batch_cosine(query_vec, vectors)

    scored = []
    for (chunk, filename), vector_score in zip(candidates, cosine_scores):
        vector_score = float(vector_score)
        kw = keyword_score(query, chunk.content)
        if mode == "semantic":
            score = vector_score
        elif mode == "keyword":
            score = kw
        else:
            score = alpha * vector_score + (1 - alpha) * kw
        scored.append(
            {
                "chunk_id": chunk.id,
                "document_id": chunk.document_id,
                "filename": filename,
                "chunk_index": chunk.chunk_index,
                "content": chunk.content,
                "heading_path": chunk.heading_path or "",
                "page_no": chunk.page_no,
                "source_url": chunk.source_url or "",
                "score": round(score, 4),
                "vector_score": round(vector_score, 4),
                "keyword_score": round(kw, 4),
            }
        )
    scored.sort(key=lambda item: item["score"], reverse=True)
    return scored[:limit]


def should_refuse(hits: list[dict]) -> bool:
    if not hits:
        return True
    return hits[0]["score"] < get_runtime().rag_min_score


def citation_label(hit: dict) -> str:
    """精确引用位置：标题路径 + 页码 + 段落号。"""
    parts = [hit["filename"]]
    if hit.get("heading_path"):
        parts.append(hit["heading_path"])
    if hit.get("page_no"):
        parts.append(f"第 {hit['page_no']} 页")
    parts.append(f"段落 {hit['chunk_index'] + 1}")
    return " / ".join(parts)


async def answer_question(
    db: AsyncSession,
    user_id: int,
    question: str,
    document_id: int | None = None,
    model: str | None = None,
    retrieval_mode: str = "hybrid",
) -> dict:
    hits = await retrieve(db, user_id, question, document_id=document_id, mode=retrieval_mode)
    if should_refuse(hits):
        return {
            "answer": "知识库里没有足够依据，我不能确定答案。",
            "refused": True,
            "citations": [],
            "hits": hits,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "cost": 0,
            "latency_ms": 0,
            "model": "retriever",
        }

    context_lines = []
    citations = []
    for hit in hits:
        label = citation_label(hit)
        context_lines.append(f"[{label} | score={hit['score']}]\n{hit['content']}")
        citations.append(
            {
                "chunk_id": hit["chunk_id"],
                "document_id": hit["document_id"],
                "filename": hit["filename"],
                "chunk_index": hit["chunk_index"],
                "heading_path": hit["heading_path"],
                "page_no": hit["page_no"],
                "source_url": hit["source_url"],
                "label": label,
                "quote": hit["content"][:180],
                "score": hit["score"],
            }
        )

    messages = [
        {
            "role": "system",
            "content": with_current_time(
                "你是知识库助手。只能根据给定资料回答。"
                "如果资料不足，明确说不知道。回答时点明来自哪份文件的哪一段（若有标题或页码一并说明）。"
                "请使用 Markdown 组织回答。"
                "若用户只问当前日期、时间或星期几，直接依据下面的当前北京时间回答，不需要资料引用。"
            ),
        },
        {
            "role": "user",
            "content": f"问题：{question}\n\n【资料】\n" + "\n\n".join(context_lines),
        },
    ]
    result = await complete(messages, model=model or task_model("rag"), user_id=user_id)
    return {
        "answer": result["content"],
        "refused": False,
        "citations": citations,
        "hits": hits,
        "prompt_tokens": result["prompt_tokens"],
        "completion_tokens": result["completion_tokens"],
        "cost": result["cost"],
        "latency_ms": result["latency_ms"],
        "model": result["model"],
    }


async def list_documents(db: AsyncSession, user_id: int) -> list[Document]:
    result = await db.execute(
        select(Document)
        .where(visible_documents_clause(user_id))
        .order_by(Document.id.desc())
    )
    return list(result.scalars())


async def get_document_with_chunks(db: AsyncSession, user_id: int, document_id: int) -> Document | None:
    result = await db.execute(
        select(Document)
        .options(selectinload(Document.chunks))
        .where(Document.id == document_id, visible_documents_clause(user_id))
    )
    return result.scalar_one_or_none()
