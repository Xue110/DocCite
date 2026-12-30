"""后台系统日志：列表筛选、统计汇总（大屏）与日志文件查看。"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import SystemLog, User
from app.security import require_permission
from app.services.logging_setup import log_file_path, tail_log_lines
from app.services.system_logs import query_logs, serialize_log, summarize_logs

router = APIRouter(prefix="/api/admin/logs", tags=["admin-logs"])


@router.get("/summary")
async def logs_summary(
    days: int = Query(1, ge=1, le=30),
    admin: User = Depends(require_permission("admin.ops")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """日志统计：总量/错误/警告、趋势、TOP 出错接口与原因、最近日志、日志文件大小。"""
    _ = admin
    return await summarize_logs(db, days=days)


@router.get("/raw")
async def raw_log_file(
    lines: int = Query(200, ge=1, le=1000),
    admin: User = Depends(require_permission("admin.ops")),
) -> dict:
    """读取后端日志文件（doccite.log）最后若干行，便于在后台直接排查。"""
    _ = admin
    path = log_file_path()
    exists = path.exists()
    return {
        "path": str(path),
        "exists": exists,
        "size": path.stat().st_size if exists else 0,
        "updated_at": datetime.fromtimestamp(path.stat().st_mtime).isoformat() if exists else "",
        "lines": tail_log_lines(lines),
    }


@router.get("")
async def list_logs(
    level: str = "",
    category: str = "",
    keyword: str = "",
    request_id: str = "",
    days: int = Query(0, ge=0, le=365),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    admin: User = Depends(require_permission("admin.ops")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """日志列表：支持按级别、分类、时间范围、关键字与排查编号筛选。"""
    _ = admin
    return await query_logs(
        db,
        level=level.strip(),
        category=category.strip(),
        keyword=keyword,
        request_id=request_id,
        days=days,
        limit=limit,
        offset=offset,
    )


@router.get("/{log_id}")
async def log_detail(
    log_id: int,
    admin: User = Depends(require_permission("admin.ops")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """单条日志详情（含完整堆栈）。"""
    _ = admin
    row = await db.get(SystemLog, log_id)
    if row is None:
        raise HTTPException(status_code=404, detail="日志不存在或已被清理")
    return serialize_log(row, with_stack=True)
