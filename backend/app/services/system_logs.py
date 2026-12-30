"""系统日志：异常可读化、日志入库、查询与统计。

设计目标：
- 每条 4xx/5xx 或后台事件都能在「后台 → 系统日志」里看到「出了什么问题、在哪出错、怎么处理、排查编号」；
- 完整堆栈只写入日志文件与管理后台详情，接口响应只给可读摘要，避免直接抛堆栈；
- 写日志失败绝不影响主流程（任何异常都被吞掉并写入本地日志）。
"""

from __future__ import annotations

import logging
import traceback
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import db as db_module
from app.config import BACKEND_DIR
from app.models import SystemLog
from app.services.logging_setup import log_file_path

logger = logging.getLogger("doccite.events")

CATEGORY_LABELS: dict[str, str] = {
    "http": "接口请求",
    "auth": "登录认证",
    "validation": "参数校验",
    "code": "代码异常",
    "database": "数据库",
    "llm": "模型调用",
    "timeout": "处理超时",
    "network": "外部请求",
    "filesystem": "文件读写",
    "agent": "智能助手",
    "scheduler": "定时任务",
    "system": "系统",
}

LEVEL_LABELS: dict[str, str] = {"error": "错误", "warning": "警告", "info": "信息"}

# 异常类名（按 MRO 从子类到父类匹配）-> (分类, 问题一句话, 处理建议)
_EXCEPTION_RULES: dict[str, tuple[str, str, str]] = {
    "OperationalError": ("database", "数据库连接或执行失败", "确认数据库服务可用、连接串正确，并查看错误明细里的驱动报错"),
    "InterfaceError": ("database", "数据库接口异常", "数据库连接可能已断开，稍后重试或检查连接池配置"),
    "IntegrityError": ("database", "数据库约束校验失败", "检查是否写入重复数据、缺失关联记录或违反唯一约束"),
    "ProgrammingError": ("database", "SQL 语句与表结构不一致", "执行 alembic upgrade head 对齐表结构，并检查字段名拼写"),
    "DataError": ("database", "数据库字段取值不合法", "检查写入内容的长度、类型是否符合字段定义"),
    "SQLAlchemyError": ("database", "数据库操作失败", "查看错误明细定位具体 SQL 或数据问题，并确认数据库状态"),
    "ValidationError": ("validation", "数据格式校验失败", "检查请求字段类型、必填项或模型输出格式是否符合预期"),
    "JSONDecodeError": ("validation", "JSON 解析失败", "检查传入或上游返回的内容是否为合法 JSON"),
    "TypeError": ("code", "服务端处理数据类型不匹配", "多半是代码缺陷：检查出错位置的参数传递、字段名与数据组装逻辑"),
    "KeyError": ("code", "服务端读取了不存在的字段", "多半是代码缺陷：检查字段名拼写、字典结构或默认值"),
    "AttributeError": ("code", "服务端访问了不存在的属性或空对象", "多半是代码缺陷：确认对象是否可能为空、属性名与加载状态是否正确"),
    "ValueError": ("code", "数据取值或格式不合法", "检查输入内容、解析逻辑与枚举取值"),
    "IndexError": ("code", "列表或序列下标越界", "多半是代码缺陷：检查下标计算与列表长度判断"),
    "ZeroDivisionError": ("code", "计算时出现除以零", "检查分母取值是否可能为 0"),
    "TimeoutError": ("timeout", "处理超时", "稍后重试；检查数据库、模型或外部服务的响应耗时"),
    "TimeoutException": ("network", "外部请求超时", "稍后重试；检查网络与上游服务状态，必要时调大超时时间"),
    "ConnectError": ("network", "无法连接外部服务", "检查网络、代理、DNS 与上游服务地址是否正确"),
    "HTTPStatusError": ("network", "外部服务返回错误状态", "查看错误明细中的状态码与响应内容"),
    "HTTPError": ("network", "外部请求失败", "检查外部服务可用性与网络连通性"),
    "PermissionError": ("filesystem", "文件或资源访问权限不足", "检查运行账号对目标目录/文件的读写权限"),
    "FileNotFoundError": ("filesystem", "所需文件不存在", "确认文件路径正确且文件未被移动或删除"),
    "OSError": ("filesystem", "文件或系统调用失败", "检查磁盘空间、路径长度与文件占用情况"),
}

_HTTP_RULES: dict[int, tuple[str, str]] = {
    400: ("请求参数有误", "按错误明细修正请求内容后重试"),
    401: ("需要登录或登录已失效", "请重新登录；若为登录接口则检查邮箱或密码是否正确"),
    403: ("没有访问权限", "联系管理员为当前角色开通对应权限"),
    404: ("请求的资源不存在", "确认地址或数据 ID 是否正确，资源是否已被删除"),
    405: ("请求方法不被支持", "检查接口调用方式（GET/POST/PUT/DELETE）"),
    409: ("数据冲突", "检查是否重复创建或存在关联数据占用"),
    413: ("上传内容超过大小限制", "压缩文件或拆分后重试（单文件上限 10MB、PDF 不超过 200 页）"),
    422: ("请求参数校验失败", "按错误明细检查字段类型、必填项与格式"),
    429: ("请求过于频繁", "稍后再试；登录失败次数过多会被临时锁定"),
    500: ("服务器内部错误", "查看日志详情里的出错位置与堆栈"),
    502: ("上游服务返回异常", "检查模型服务或外部接口是否可用"),
    503: ("服务暂不可用", "稍后重试；检查数据库与依赖服务状态"),
    504: ("上游服务响应超时", "稍后重试；检查模型服务或网络状况"),
}


def _exception_location(exc: BaseException) -> str:
    tb = exc.__traceback__
    if tb is None:
        return ""
    frames = traceback.extract_tb(tb)
    if not frames:
        return ""
    chosen = frames[-1]
    for frame in reversed(frames):
        normalized = frame.filename.replace("\\", "/")
        if "site-packages" not in normalized and "dist-packages" not in normalized:
            chosen = frame
            break
    path = Path(chosen.filename)
    try:
        label = str(path.resolve().relative_to(BACKEND_DIR.resolve())).replace("\\", "/")
    except (ValueError, OSError):
        label = path.name
    return f"{label}:{chosen.lineno} {chosen.name}"


def describe_exception(exc: BaseException) -> dict[str, str]:
    """把异常翻译成「什么问题 + 具体报错 + 出错位置 + 处理建议 + 完整堆栈」。"""
    category, summary, hint = (
        "system",
        f"服务端发生未预期异常（{type(exc).__name__}）",
        "查看下方堆栈定位出错位置；若反复出现，请携带排查编号联系管理员",
    )
    for cls in type(exc).__mro__:
        rule = _EXCEPTION_RULES.get(cls.__name__)
        if rule:
            category, summary, hint = rule
            break
    raw = str(exc).strip()
    detail = f"{type(exc).__name__}: {raw}" if raw else type(exc).__name__
    if len(detail) > 2000:
        detail = detail[:1997] + "..."
    stack = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    if len(stack) > 12000:
        stack = stack[:6500] + "\n...（中间省略）...\n" + stack[-5000:]
    return {
        "category": category,
        "summary": summary,
        "detail": detail,
        "hint": hint,
        "location": _exception_location(exc),
        "stack": stack,
    }


def describe_http_error(status_code: int, detail: str = "") -> dict[str, str]:
    summary, hint = _HTTP_RULES.get(status_code, (f"请求失败（HTTP {status_code}）", "查看错误明细后重试"))
    return {
        "category": "http",
        "summary": summary,
        "detail": (detail or summary)[:2000],
        "hint": hint,
        "location": "",
        "stack": "",
    }


def build_error_detail(info: dict[str, str], request_id: str) -> str:
    """拼装给前端展示的可读错误说明（含原因、位置、建议与排查编号）。"""
    parts = [f"{info.get('summary', '服务器内部错误')}：{info.get('detail', '')}".strip("：")]
    if info.get("location"):
        parts.append(f"出错位置 {info['location']}")
    if info.get("hint"):
        parts.append(f"建议：{info['hint']}")
    text = "；".join(parts)
    if len(text) > 420:
        text = text[:417] + "..."
    return f"{text}（排查编号 {request_id}）"


async def record_system_log(
    *,
    level: str = "error",
    category: str = "system",
    summary: str = "",
    detail: str = "",
    hint: str = "",
    location: str = "",
    stack: str = "",
    request_id: str = "",
    method: str = "",
    path: str = "",
    status_code: int | None = None,
    latency_ms: int | None = None,
    client_ip: str = "",
) -> None:
    """写入 system_logs 表；任何失败只记本地日志，不影响业务请求。"""
    session_factory = db_module.SessionLocal
    if session_factory is None:
        return
    try:
        async with session_factory() as session:
            session.add(
                SystemLog(
                    level=(level or "error")[:16],
                    category=(category or "system")[:40],
                    request_id=(request_id or "")[:32],
                    method=(method or "")[:12],
                    path=(path or "")[:300],
                    status_code=status_code,
                    summary=(summary or "")[:400],
                    detail=detail or "",
                    hint=(hint or "")[:400],
                    location=(location or "")[:200],
                    stack=stack or "",
                    latency_ms=latency_ms,
                    client_ip=(client_ip or "")[:64],
                )
            )
            await session.commit()
    except Exception:  # noqa: BLE001 - 日志入库失败不能影响业务
        logger.exception("写入系统日志表失败：%s", summary)


async def log_event(
    level: str,
    category: str,
    summary: str,
    *,
    detail: str = "",
    hint: str = "",
    location: str = "",
    stack: str = "",
) -> None:
    """记录非请求上下文的事件（如流式问答失败、定时任务死信）。"""
    text = f"event level={level} category={category} summary={summary} detail={detail}"
    if level == "error":
        logger.error(text)
    elif level == "warning":
        logger.warning(text)
    else:
        logger.info(text)
    await record_system_log(
        level=level,
        category=category,
        summary=summary,
        detail=detail,
        hint=hint,
        location=location,
        stack=stack,
    )


def _iso(value: datetime | None) -> str:
    return value.isoformat() if isinstance(value, datetime) else ""


def serialize_log(row: SystemLog, *, with_stack: bool = False) -> dict:
    data = {
        "id": row.id,
        "level": row.level,
        "category": row.category,
        "category_label": CATEGORY_LABELS.get(row.category, row.category),
        "request_id": row.request_id,
        "method": row.method,
        "path": row.path,
        "status_code": row.status_code,
        "summary": row.summary,
        "detail": row.detail,
        "hint": row.hint,
        "location": row.location,
        "latency_ms": row.latency_ms,
        "client_ip": row.client_ip,
        "created_at": _iso(row.created_at),
    }
    if with_stack:
        data["stack"] = row.stack
    return data


async def query_logs(
    db: AsyncSession,
    *,
    level: str = "",
    category: str = "",
    keyword: str = "",
    request_id: str = "",
    days: int = 0,
    limit: int = 50,
    offset: int = 0,
) -> dict:
    clauses = []
    if level:
        clauses.append(SystemLog.level == level)
    if category:
        clauses.append(SystemLog.category == category)
    if days and days > 0:
        clauses.append(SystemLog.created_at >= datetime.now() - timedelta(days=min(days, 365)))
    if request_id.strip():
        clauses.append(SystemLog.request_id == request_id.strip())
    if keyword.strip():
        kw = f"%{keyword.strip()}%"
        clauses.append(
            or_(
                SystemLog.summary.like(kw),
                SystemLog.detail.like(kw),
                SystemLog.path.like(kw),
                SystemLog.location.like(kw),
                SystemLog.request_id.like(kw),
            )
        )
    count_stmt = select(func.count(SystemLog.id))
    if clauses:
        count_stmt = count_stmt.where(*clauses)
    total = int((await db.execute(count_stmt)).scalar() or 0)
    stmt = select(SystemLog)
    if clauses:
        stmt = stmt.where(*clauses)
    rows = (
        await db.execute(stmt.order_by(SystemLog.id.desc()).limit(max(1, min(limit, 200))).offset(max(0, offset)))
    ).scalars().all()
    return {
        "items": [serialize_log(row) for row in rows],
        "total": total,
        "limit": max(1, min(limit, 200)),
        "offset": max(0, offset),
        "filters": {
            "levels": [{"value": key, "label": label} for key, label in LEVEL_LABELS.items()],
            "categories": [{"value": key, "label": label} for key, label in CATEGORY_LABELS.items()],
        },
    }


def _local_naive(value: datetime) -> datetime:
    if value.tzinfo is not None:
        return value.astimezone().replace(tzinfo=None)
    return value


async def summarize_logs(db: AsyncSession, *, days: int = 1) -> dict:
    days = max(1, min(days, 30))
    now = datetime.now()
    since = now - timedelta(days=days)
    rows = (
        await db.execute(select(SystemLog.level, SystemLog.created_at).where(SystemLog.created_at >= since))
    ).all()

    totals = {"total": len(rows), "error": 0, "warning": 0, "info": 0}
    if days <= 1:
        buckets: dict[str, dict] = {}
        for offset in range(23, -1, -1):
            moment = (now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=offset))
            key = moment.strftime("%Y-%m-%d %H")
            buckets[key] = {"label": moment.strftime("%H:00"), "error": 0, "warning": 0, "info": 0, "total": 0}
        for level, created_at in rows:
            level_key = level if level in ("error", "warning", "info") else "info"
            totals[level_key] += 1
            if isinstance(created_at, datetime):
                key = _local_naive(created_at).strftime("%Y-%m-%d %H")
                bucket = buckets.setdefault(key, {"label": _local_naive(created_at).strftime("%H:00"), "error": 0, "warning": 0, "info": 0, "total": 0})
                bucket[level_key] += 1
                bucket["total"] += 1
        trend = list(buckets.values())
    else:
        day_buckets: dict[str, dict] = {}
        for offset in range(days - 1, -1, -1):
            moment = (now - timedelta(days=offset)).date()
            day_buckets[moment.isoformat()] = {"label": moment.strftime("%m-%d"), "error": 0, "warning": 0, "info": 0, "total": 0}
        for level, created_at in rows:
            level_key = level if level in ("error", "warning", "info") else "info"
            totals[level_key] += 1
            if isinstance(created_at, datetime):
                key = _local_naive(created_at).date().isoformat()
                bucket = day_buckets.setdefault(key, {"label": key[5:], "error": 0, "warning": 0, "info": 0, "total": 0})
                bucket[level_key] += 1
                bucket["total"] += 1
        trend = list(day_buckets.values())

    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_rows = (
        await db.execute(
            select(SystemLog.level, func.count(SystemLog.id))
            .where(SystemLog.created_at >= midnight)
            .group_by(SystemLog.level)
        )
    ).all()
    today = {"total": 0, "error": 0, "warning": 0}
    for level, count in today_rows:
        value = int(count or 0)
        today["total"] += value
        if level in today:
            today[level] += value

    def _count_expr():
        return func.count(SystemLog.id)

    path_rows = (
        await db.execute(
            select(SystemLog.path, _count_expr(), func.max(SystemLog.method), func.max(SystemLog.created_at))
            .where(SystemLog.created_at >= since, SystemLog.status_code.is_not(None), SystemLog.status_code >= 400)
            .group_by(SystemLog.path)
            .order_by(_count_expr().desc())
            .limit(6)
        )
    ).all()
    top_paths = [
        {
            "path": path or "",
            "count": int(count or 0),
            "method": method or "",
            "last_at": _iso(last_at),
        }
        for path, count, method, last_at in path_rows
    ]

    message_rows = (
        await db.execute(
            select(SystemLog.summary, _count_expr())
            .where(SystemLog.created_at >= since, SystemLog.level == "error")
            .group_by(SystemLog.summary)
            .order_by(_count_expr().desc())
            .limit(6)
        )
    ).all()
    top_messages = [{"summary": summary or "未知错误", "count": int(count or 0)} for summary, count in message_rows]

    category_rows = (
        await db.execute(
            select(SystemLog.category, _count_expr())
            .where(SystemLog.created_at >= since)
            .group_by(SystemLog.category)
            .order_by(_count_expr().desc())
        )
    ).all()
    categories = [
        {"name": CATEGORY_LABELS.get(category or "system", category or "其他"), "value": int(count or 0)}
        for category, count in category_rows
    ]

    recent_rows = (
        await db.execute(select(SystemLog).order_by(SystemLog.id.desc()).limit(15))
    ).scalars().all()
    last_error_at = (
        await db.execute(select(func.max(SystemLog.created_at)).where(SystemLog.level == "error"))
    ).scalar()

    file_path = log_file_path()
    file_exists = file_path.exists()
    size = file_path.stat().st_size if file_exists else 0
    updated = datetime.fromtimestamp(file_path.stat().st_mtime) if file_exists else None

    return {
        "days": days,
        "totals": totals,
        "today": today,
        "trend": trend,
        "top_paths": top_paths,
        "top_messages": top_messages,
        "categories": categories,
        "recent": [serialize_log(row) for row in recent_rows],
        "last_error_at": _iso(last_error_at),
        "log_file": {
            "path": str(file_path),
            "exists": file_exists,
            "size": size,
            "updated_at": _iso(updated),
        },
        "generated_at": _iso(now),
    }
