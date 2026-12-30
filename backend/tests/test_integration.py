"""P1-P4 集成测试：结构化切片、调度互斥、分类管理、模型目录单价与重试退避。"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import db as db_module
from app.models import Base, Document, Reminder, User
from app.services.category_service import merge_category, update_category
from app.services.documents import UploadTooLargeError, extract_segments, read_upload_limit
from app.services.llm import estimate_cost
from app.services.runtime import apply_runtime
from app.services.scheduler_lock import claim_due_reminders
from app.services.scheduler_retry import MAX_RETRIES, backoff_seconds


@pytest_asyncio.fixture
async def memory_db():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        await engine.dispose()


def test_structured_segments_carry_heading_path_and_source():
    md = (
        "# 差旅制度\n\n"
        "住宿上限 600 元。\n\n"
        "## 报销流程\n\n"
        "报销需在 30 天内提交。\n"
    )
    segments = extract_segments("制度.md", md.encode("utf-8"), "https://example.com/policy")
    assert segments
    assert any("差旅制度" in seg.heading_path for seg in segments)
    assert any("报销流程" in seg.heading_path for seg in segments)
    assert all(seg.source_url == "https://example.com/policy" for seg in segments)


@pytest.mark.asyncio
async def test_upload_stream_rejects_oversize():
    class FakeFile:
        def __init__(self):
            self.read_count = 0

        async def read(self, size):
            self.read_count += 1
            if self.read_count > 3:
                return b""
            return b"x" * (256 * 1024)

    with pytest.raises(UploadTooLargeError):
        await read_upload_limit(FakeFile(), max_bytes=512 * 1024)


@pytest.mark.asyncio
async def test_atomic_claim_prevents_duplicate_reminder(memory_db):
    async with memory_db() as db:
        user = User(email="claim@example.com", password_hash="x")
        db.add(user)
        await db.flush()
        db.add(
            Reminder(
                user_id=user.id,
                title="到点提醒",
                to_email="claim@example.com",
                remind_at=datetime.now(timezone.utc) - timedelta(minutes=1),
                status="pending",
            )
        )
        await db.commit()

    # 两个独立 session 同时抢占同一条到点提醒，只允许一个成功
    async with memory_db() as db1, memory_db() as db2:
        left, right = await asyncio.gather(
            claim_due_reminders(db1, datetime.now(timezone.utc)),
            claim_due_reminders(db2, datetime.now(timezone.utc)),
        )
        assert len(left) + len(right) == 1


@pytest.mark.asyncio
async def test_category_rename_and_merge_sync_documents(memory_db):
    async with memory_db() as db:
        user = User(email="cat@example.com", password_hash="x")
        db.add(user)
        await db.flush()
        db.add(Document(user_id=user.id, filename="a.md", category="旧分类", content="正文"))
        db.add(Document(user_id=user.id, filename="b.md", category="待合并", content="正文"))
        await db.commit()

        await update_category(db, "旧分类", new_name="新分类", tone="blue", sort_order=5)
        rows = (await db.execute(select(Document))).scalars().all()
        assert "新分类" in {row.category for row in rows}

        result = await merge_category(db, "待合并", "新分类")
        assert result["moved"] == 1
        rows = (await db.execute(select(Document))).scalars().all()
        assert all(row.category == "新分类" for row in rows)


def test_model_catalog_price_override():
    apply_runtime({
        "llm_model": "default-model",
        "llm_input_price_per_million": "3",
        "llm_output_price_per_million": "6",
        "llm_cached_input_price_per_million": "0.025",
        "llm_model_catalog": (
            '[{"id":"custom-model","name":"Custom","enabled":true,'
            '"input_price_per_million":0.5,"cached_input_price_per_million":0.01,'
            '"output_price_per_million":1.5}]'
        ),
    })
    cost = estimate_cost(1_000_000, 1_000_000, model="custom-model")
    assert abs(cost - 2.0) < 1e-6
    # 恢复默认配置，避免影响同进程其他测试
    apply_runtime({})


def test_scheduler_backoff_increases():
    assert backoff_seconds(1) < backoff_seconds(2) < backoff_seconds(3)
    assert backoff_seconds(99) == 1800
    assert MAX_RETRIES >= 2
