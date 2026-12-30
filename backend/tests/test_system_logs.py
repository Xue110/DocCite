"""系统日志服务测试：异常可读化、入库查询与汇总统计。"""

from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import db as db_module
from app.models import Base
from app.services.system_logs import (
    build_error_detail,
    describe_exception,
    describe_http_error,
    query_logs,
    record_system_log,
    summarize_logs,
)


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


def test_exception_description_is_readable():
    try:
        raise TypeError("got multiple values for keyword argument 'owner_email'")
    except TypeError as exc:
        info = describe_exception(exc)
    assert info["category"] == "code"
    assert info["summary"] == "服务端处理数据类型不匹配"
    assert "TypeError" in info["detail"]
    assert "owner_email" in info["detail"]
    assert "test_system_logs.py" in info["location"]
    assert info["hint"]
    assert "Traceback" in info["stack"]

    text = build_error_detail(info, "abc123def456")
    assert "服务端处理数据类型不匹配" in text
    assert "出错位置" in text
    assert "建议" in text
    assert "abc123def456" in text


def test_database_exception_and_http_description():
    wrapped = OperationalError("SELECT 1", {}, Exception("Lost connection to MySQL server"))
    info = describe_exception(wrapped)
    assert info["category"] == "database"
    assert info["summary"] == "数据库连接或执行失败"
    assert "OperationalError" in info["detail"]

    http_info = describe_http_error(413, "文件不能超过 10MB")
    assert http_info["summary"] == "上传内容超过大小限制"
    assert http_info["detail"] == "文件不能超过 10MB"
    assert http_info["hint"]


@pytest.mark.asyncio
async def test_record_query_and_summarize_logs(memory_db, monkeypatch):
    monkeypatch.setattr(db_module, "SessionLocal", memory_db)
    await record_system_log(
        level="error",
        category="code",
        request_id="req001",
        method="GET",
        path="/api/knowledge/documents",
        status_code=500,
        summary="服务端处理数据类型不匹配：TypeError",
        detail="TypeError: duplicate keyword",
        hint="检查字段组装逻辑",
        location="app/routers/knowledge.py:64 doc_payloads",
        stack="Traceback ...",
        latency_ms=12,
        client_ip="127.0.0.1",
    )
    await record_system_log(
        level="warning",
        category="http",
        request_id="req002",
        method="POST",
        path="/api/knowledge/documents",
        status_code=413,
        summary="上传内容超过大小限制：文件不能超过 10MB",
        detail="文件不能超过 10MB",
    )

    async with memory_db() as db:
        result = await query_logs(db, level="error", keyword="duplicate")
        assert result["total"] == 1
        item = result["items"][0]
        assert item["request_id"] == "req001"
        assert item["category_label"] == "代码异常"
        assert "stack" not in item

        by_request = await query_logs(db, request_id="req002")
        assert by_request["total"] == 1

        summary = await summarize_logs(db, days=1)
        assert summary["totals"]["total"] == 2
        assert summary["totals"]["error"] == 1
        assert summary["totals"]["warning"] == 1
        assert len(summary["trend"]) == 24
        assert summary["top_paths"][0]["path"] == "/api/knowledge/documents"
        assert summary["top_paths"][0]["count"] == 2
        assert summary["top_messages"][0]["summary"].startswith("服务端处理数据类型不匹配")
        assert len(summary["recent"]) == 2
        assert summary["log_file"]["path"]
