"""pgvector 可选加速：在 PostgreSQL 上维护 vector 列与 HNSW 索引。

MySQL 环境下所有检索走 numpy 批量矩阵计算；PostgreSQL 下除批量打分外，
还会同步 embedding 到 vector 列并用 HNSW 做候选召回。
"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession

logger = logging.getLogger(__name__)


def is_postgres(db: AsyncSession | AsyncConnection) -> bool:
    dialect = getattr(db, "dialect", None) or getattr(getattr(db, "bind", None), "dialect", None)
    return getattr(dialect, "name", "") == "postgresql"


async def ensure_pgvector_index(conn: AsyncConnection, dim: int) -> bool:
    """确保 chunks.embedding_vec 的维度与 HNSW 索引和当前配置一致。"""
    if not is_postgres(conn):
        return False
    try:
        await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        result = await conn.execute(
            text(
                "SELECT format_type(a.atttypid, a.atttypmod) FROM pg_attribute a "
                "WHERE a.attrelid = 'chunks'::regclass AND a.attname = 'embedding_vec' AND NOT a.attisdropped"
            )
        )
        current = result.scalar_one_or_none()
        target = f"vector({dim})"
        if current != target:
            await conn.execute(text("DROP INDEX IF EXISTS ix_chunks_embedding_vec_hnsw"))
            if current is None:
                await conn.execute(text(f"ALTER TABLE chunks ADD COLUMN embedding_vec {target}"))
            else:
                await conn.execute(text(f"ALTER TABLE chunks ALTER COLUMN embedding_vec TYPE {target}"))
            await conn.execute(
                text(
                    "CREATE INDEX ix_chunks_embedding_vec_hnsw ON chunks "
                    "USING hnsw (embedding_vec vector_cosine_ops)"
                )
            )
            await conn.execute(text("UPDATE chunks SET embedding_vec = NULL"))
        else:
            await conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_chunks_embedding_vec_hnsw ON chunks "
                    "USING hnsw (embedding_vec vector_cosine_ops)"
                )
            )
        return True
    except Exception as exc:  # noqa: BLE001 - 向量索引是加速项，失败不影响检索
        logger.warning("pgvector HNSW 索引初始化失败，退回到批量内存打分：%s", exc)
        return False


async def sync_pgvector_rows(conn: AsyncConnection, rows: list[tuple[int, list[float]]]) -> None:
    """将指定 chunk 的 JSON 向量同步到 pgvector 列。"""
    if not is_postgres(conn) or not rows:
        return
    try:
        for chunk_id, vec in rows:
            if not vec:
                continue
            literal = "[" + ",".join(f"{float(x):.6f}" for x in vec) + "]"
            await conn.execute(
                text("UPDATE chunks SET embedding_vec = CAST(:vec AS vector) WHERE id = :id"),
                {"vec": literal, "id": chunk_id},
            )
    except Exception as exc:  # noqa: BLE001
        logger.warning("pgvector 向量同步失败：%s", exc)


async def pgvector_candidate_ids(db: AsyncSession, query_vec: list[float], limit: int) -> list[int] | None:
    """用 HNSW 索引召回候选 chunk id；不可用或异常时返回 None。"""
    if not is_postgres(db) or not query_vec:
        return None
    try:
        literal = "[" + ",".join(f"{float(x):.6f}" for x in query_vec) + "]"
        result = await db.execute(
            text(
                "SELECT id FROM chunks WHERE embedding_vec IS NOT NULL "
                "ORDER BY embedding_vec <=> CAST(:vec AS vector) LIMIT :limit"
            ),
            {"vec": literal, "limit": limit},
        )
        return [int(row[0]) for row in result.fetchall()]
    except Exception as exc:  # noqa: BLE001
        logger.warning("pgvector 候选召回失败，退回全量打分：%s", exc)
        return None
