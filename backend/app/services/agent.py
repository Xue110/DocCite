from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Awaitable, Callable, Literal

from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import AgentRun, AgentStep, Automation, Chunk, Document, Reminder, Todo, UsageLog, User, UserMemory
from app.services.agent_audit import log_step
from app.services.documents import build_chunk_rows
from app.services.notify import NotifyError, is_valid_email, send_email as deliver_email
from app.services.rag import list_documents, retrieve, visible_documents_clause
from app.services.reminders import (
    BEIJING_TZ,
    beijing_iso,
    beijing_naive,
    beijing_now,
    format_beijing,
    parse_remind_at,
    reminder_due_error,
)
from app.services.runtime import get_runtime
from app.services.automations import (
    compute_next_run,
    describe_schedule,
    normalize_hhmm,
    normalize_weekdays,
    parse_recipients,
    schedule_error,
    schedule_kwargs,
)
from app.services.notify import webhook_configured

Risk = Literal["read", "write", "destructive"]
ToolHandler = Callable[[AsyncSession, int, dict[str, Any]], Awaitable[dict[str, Any]]]

RISK_LABELS: dict[Risk, str] = {
    "read": "只读",
    "write": "写入，需确认",
    "destructive": "删除，需确认",
}
MAX_CALLS_PER_TURN = 10
TOOL_RESULT_MAX_SCORE_LIMIT = 6
DOCUMENT_READ_LIMIT = 6000
DOCUMENT_WRITE_LIMIT = 20000


@dataclass(frozen=True)
class ToolSpec:
    name: str
    label: str
    description: str
    parameters: dict[str, Any]
    handler: ToolHandler
    risk: Risk = "read"
    # 敏感操作：确认后还需二次确认（输入「确认执行」）才会真正执行
    sensitive: bool = False


TOOL_REGISTRY: dict[str, ToolSpec] = {}


def register_tool(spec: ToolSpec) -> ToolSpec:
    TOOL_REGISTRY[spec.name] = spec
    return spec


def _as_int(value: Any, default: int | None = None) -> int | None:
    try:
        if value is None or isinstance(value, bool):
            return default
        return int(value)
    except (TypeError, ValueError):
        return default


def _clean_text(value: Any, limit: int) -> str:
    return str(value or "").strip()[:limit]


# ---------------------------------------------------------------------------
# Handlers
# ---------------------------------------------------------------------------

async def _search_knowledge(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    query = _clean_text(args.get("query"), 200)
    if not query:
        return {"error": "检索关键词不能为空"}
    top_k = _as_int(args.get("top_k"), 4) or 4
    top_k = max(1, min(top_k, TOOL_RESULT_MAX_SCORE_LIMIT))
    hits = await retrieve(db, user_id, query, top_k=top_k)
    return {
        "hits": [
            {
                "document_id": hit["document_id"],
                "filename": hit["filename"],
                "chunk_index": hit["chunk_index"],
                "score": hit["score"],
                "content": str(hit["content"])[:320],
            }
            for hit in hits
        ]
    }


async def _get_document(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    document_id = _as_int(args.get("document_id"))
    if document_id is None:
        return {"error": "需要提供文档 ID"}
    result = await db.execute(
        select(Document)
        .options(selectinload(Document.chunks))
        .where(Document.id == document_id, visible_documents_clause(user_id))
    )
    document = result.scalar_one_or_none()
    if document is None:
        return {"error": "文档不存在或无权访问"}
    chunks = sorted(document.chunks, key=lambda item: item.chunk_index)
    content = document.content or "\n\n".join(chunk.content for chunk in chunks)
    excerpt = content[:DOCUMENT_READ_LIMIT]
    return {
        "id": document.id,
        "filename": document.filename,
        "category": document.category,
        "scope": document.scope,
        "char_count": document.char_count,
        "chunk_count": len(chunks),
        "content": excerpt,
        "truncated": len(content) > len(excerpt),
    }


async def _list_documents(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    keyword = _clean_text(args.get("keyword"), 80).lower()
    limit = max(1, min(_as_int(args.get("limit"), 20) or 20, 50))
    documents = await list_documents(db, user_id)
    if keyword:
        documents = [
            item
            for item in documents
            if keyword in item.filename.lower() or keyword in (item.category or "").lower()
        ]
    return {
        "total": len(documents),
        "documents": [
            {
                "id": item.id,
                "filename": item.filename,
                "category": item.category,
                "scope": item.scope,
                "char_count": item.char_count,
            }
            for item in documents[:limit]
        ],
    }


async def _list_todos(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    status = _clean_text(args.get("status"), 20)
    stmt = select(Todo).where(Todo.user_id == user_id).order_by(Todo.id.desc())
    if status in {"open", "done"}:
        stmt = stmt.where(Todo.status == status)
    todos = (await db.execute(stmt)).scalars().all()
    return {
        "total": len(todos),
        "todos": [
            {
                "id": item.id,
                "title": item.title,
                "status": item.status,
                "assignee": item.assignee_email,
                "due_at": beijing_iso(item.due_at) if item.due_at else "",
                "due_at_text": format_beijing(item.due_at) if item.due_at else "",
            }
            for item in todos[:50]
        ],
    }


async def _draft_note(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    topic = _clean_text(args.get("topic"), 80) or "未命名主题"
    raw_points = args.get("points")
    points = [str(point).strip() for point in raw_points if str(point).strip()] if isinstance(raw_points, list) else []
    points = points or ["背景", "结论", "下一步"]
    body = "\n".join(f"- {point}" for point in points)
    return {"draft": f"# {topic}\n\n{body}"}


async def _create_todo(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    title = _clean_text(args.get("title"), 200)
    if not title:
        return {"error": "待办标题不能为空"}
    assignee_email = _clean_text(args.get("assignee"), 255).lower()
    assignee_id: int | None = None
    if assignee_email:
        if not is_valid_email(assignee_email):
            return {"error": "负责人邮箱格式不正确"}
        owner = (
            await db.execute(select(User).where(User.email == assignee_email, User.status == "active"))
        ).scalar_one_or_none()
        assignee_id = owner.id if owner else None
    else:
        assignee_email = "" if args.get("assignee") in (None, "") else assignee_email
    due_raw = _clean_text(args.get("due_at"), 60)
    due_at = None
    if due_raw:
        moment = parse_remind_at(due_raw)
        if moment is None:
            return {"error": "截止时间格式不正确，请使用带 +08:00 的 ISO 8601 时间"}
        if moment <= beijing_now():
            return {"error": "截止时间必须晚于当前时间"}
        due_at = beijing_naive(moment)
    todo = Todo(
        user_id=user_id,
        title=title,
        assignee_id=assignee_id,
        assignee_email=assignee_email,
        due_at=due_at,
    )
    db.add(todo)
    await db.flush()
    return {
        "id": todo.id,
        "title": todo.title,
        "status": todo.status,
        "assignee": todo.assignee_email,
        "due_at": beijing_iso(todo.due_at) if todo.due_at else "",
        "due_at_text": format_beijing(todo.due_at) if todo.due_at else "",
    }


async def _update_todo(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    todo_id = _as_int(args.get("todo_id"))
    if todo_id is None:
        return {"error": "需要提供待办 ID"}
    todo = (await db.execute(select(Todo).where(Todo.id == todo_id, Todo.user_id == user_id))).scalar_one_or_none()
    if todo is None:
        return {"error": "待办不存在或无权操作"}
    changed = False
    if "title" in args and args.get("title") is not None:
        title = _clean_text(args.get("title"), 200)
        if not title:
            return {"error": "待办标题不能为空"}
        todo.title = title
        changed = True
    if "status" in args and args.get("status") is not None:
        status = _clean_text(args.get("status"), 20)
        if status not in {"open", "done"}:
            return {"error": "状态只能是 open（待处理）或 done（已完成）"}
        todo.status = status
        changed = True
    if not changed:
        return {"error": "没有需要修改的内容，请提供 title 或 status"}
    await db.flush()
    return {"id": todo.id, "title": todo.title, "status": todo.status}


async def _delete_todo(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    todo_id = _as_int(args.get("todo_id"))
    if todo_id is None:
        return {"error": "需要提供待办 ID"}
    todo = (await db.execute(select(Todo).where(Todo.id == todo_id, Todo.user_id == user_id))).scalar_one_or_none()
    if todo is None:
        return {"error": "待办不存在或无权操作"}
    title = todo.title
    await db.delete(todo)
    await db.flush()
    return {"deleted": todo_id, "title": title}


async def _rename_document(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    document_id = _as_int(args.get("document_id"))
    filename = _clean_text(args.get("filename"), 255)
    if document_id is None:
        return {"error": "需要提供文档 ID"}
    if not filename:
        return {"error": "新文件名不能为空"}
    document = (await db.execute(select(Document).where(Document.id == document_id))).scalar_one_or_none()
    if document is None or (document.user_id != user_id and document.scope != "shared"):
        return {"error": "文档不存在或无权访问"}
    if document.user_id != user_id:
        return {"error": "只能重命名自己上传的文档"}
    old_name = document.filename
    document.filename = filename
    await db.flush()
    return {"id": document.id, "old_filename": old_name, "filename": document.filename}


async def _delete_document(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    document_id = _as_int(args.get("document_id"))
    if document_id is None:
        return {"error": "需要提供文档 ID"}
    document = (await db.execute(select(Document).where(Document.id == document_id))).scalar_one_or_none()
    if document is None or (document.user_id != user_id and document.scope != "shared"):
        return {"error": "文档不存在或无权访问"}
    if document.user_id != user_id:
        return {"error": "只能删除自己上传的文档"}
    if document.scope == "shared":
        return {"error": "共享文档请由管理员在知识库管理中删除"}
    filename = document.filename
    await db.execute(delete(Chunk).where(Chunk.document_id == document.id))
    await db.delete(document)
    await db.flush()
    return {"deleted": document_id, "filename": filename}


async def _create_document(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    content = str(args.get("content") or "").strip()
    if not content:
        return {"error": "文档内容不能为空"}
    if len(content) > DOCUMENT_WRITE_LIMIT:
        return {"error": f"文档内容过长，最多 {DOCUMENT_WRITE_LIMIT} 字，请精简后再保存"}
    filename = _clean_text(args.get("filename"), 200) or "助手整理"
    if not Path(filename).suffix:
        filename = f"{filename}.md"
    category = _clean_text(args.get("category"), 80) or "助手整理"
    document = Document(
        user_id=user_id,
        filename=filename,
        content_type="text/markdown",
        status="ready",
        scope="personal",
        category=category,
        content=content,
        char_count=len(content),
    )
    db.add(document)
    await db.flush()
    rows = build_chunk_rows(document.id, user_id, content)
    for row in rows:
        db.add(Chunk(**row))
    await db.flush()
    return {
        "id": document.id,
        "filename": document.filename,
        "category": document.category,
        "char_count": len(content),
        "chunk_count": len(rows),
    }


async def _resolve_user_email(db: AsyncSession, user_id: int) -> str:
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    return ((user.username or user.email or user.phone) if user else "").strip()


async def _send_email(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    to = _clean_text(args.get("to"), 255) or await _resolve_user_email(db, user_id)
    subject = _clean_text(args.get("subject"), 200)
    body = str(args.get("body") or "").strip()
    if not to:
        return {"error": "收件人邮箱不能为空"}
    if not subject:
        return {"error": "邮件主题不能为空"}
    if not body:
        return {"error": "邮件正文不能为空"}
    try:
        result = await deliver_email(to, subject, body)
    except NotifyError as exc:
        return {"error": str(exc)}
    return {"to": result["to"], "subject": result["subject"], "sent": True}


async def _create_reminder(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    title = _clean_text(args.get("title"), 200)
    if not title:
        return {"error": "提醒标题不能为空"}
    moment = parse_remind_at(args.get("remind_at"))
    due_error = reminder_due_error(moment)
    if due_error:
        return {"error": due_error}
    channel = _clean_text(args.get("channel"), 20).lower() or "email"
    if channel not in {"email", "webhook", "both"}:
        return {"error": "提醒渠道只能是 email（邮件）、webhook（群机器人）或 both（两者都发）"}
    to = _clean_text(args.get("to"), 255) or await _resolve_user_email(db, user_id)
    if channel in {"email", "both"}:
        if not to:
            return {"error": "收件人邮箱不能为空"}
        if not is_valid_email(to):
            return {"error": "收件邮箱格式不正确"}
    if channel in {"webhook", "both"} and not webhook_configured():
        return {"error": "群机器人 Webhook 尚未配置，无法发送到群；可改用邮件提醒，或请管理员在后台填写 Webhook 地址"}
    content = str(args.get("content") or "").strip()
    if not content:
        content = title
    if len(content) > 4000:
        return {"error": "提醒内容过长，最多 4000 字"}
    assert moment is not None
    reminder = Reminder(
        user_id=user_id,
        title=title,
        content=content,
        to_email=to if channel in {"email", "both"} else "",
        channel=channel,
        remind_at=beijing_naive(moment),
        status="pending",
    )
    db.add(reminder)
    await db.flush()
    return {
        "id": reminder.id,
        "title": reminder.title,
        "to": reminder.to_email,
        "channel": reminder.channel,
        "remind_at": beijing_iso(reminder.remind_at),
        "remind_at_text": format_beijing(reminder.remind_at),
        "status": reminder.status,
    }


async def _list_reminders(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    status = _clean_text(args.get("status"), 20)
    stmt = select(Reminder).where(Reminder.user_id == user_id).order_by(Reminder.remind_at.desc())
    if status in {"pending", "sent", "failed", "cancelled"}:
        stmt = stmt.where(Reminder.status == status)
    rows = (await db.execute(stmt.limit(20))).scalars().all()
    return {
        "total": len(rows),
        "reminders": [
            {
                "id": item.id,
                "title": item.title,
                "to": item.to_email,
                "channel": item.channel,
                "remind_at": beijing_iso(item.remind_at),
                "remind_at_text": format_beijing(item.remind_at),
                "status": item.status,
                "error": item.error,
            }
            for item in rows
        ],
    }


async def _create_automation(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    title = _clean_text(args.get("title"), 200)
    if not title:
        return {"error": "自动化任务标题不能为空"}
    task = str(args.get("task") or "").strip() or title
    if len(task) > 4000:
        return {"error": "任务说明过长，最多 4000 字"}
    frequency = _clean_text(args.get("frequency"), 20).lower()
    time_of_day = normalize_hhmm(args.get("time"))
    weekdays = normalize_weekdays(args.get("weekdays"))
    weekday = _as_int(args.get("weekday")) if args.get("weekday") is not None else None
    day_of_month = _as_int(args.get("day_of_month")) if args.get("day_of_month") is not None else None
    month_of_year = _as_int(args.get("month_of_year")) if args.get("month_of_year") is not None else None
    holiday_policy = _clean_text(args.get("holiday_policy"), 20).lower() or "ignore"
    error = schedule_error(
        frequency, time_of_day, weekday, day_of_month,
        weekdays=weekdays, month_of_year=month_of_year, holiday_policy=holiday_policy,
    )
    if error:
        return {"error": error}
    raw_recipients = _clean_text(args.get("recipients"), 1000)
    emails = parse_recipients(raw_recipients)
    if not emails:
        own = await _resolve_user_email(db, user_id)
        if own:
            emails = [own]
    if not emails:
        return {"error": "需要至少一个收件邮箱"}
    bad = [item for item in emails if not is_valid_email(item)]
    if bad:
        return {"error": f"收件邮箱格式不正确：{bad[0]}"}
    now = datetime.now(BEIJING_TZ)
    item = Automation(
        user_id=user_id,
        title=title,
        task=task,
        frequency=frequency,
        time_of_day=time_of_day,
        weekday=(int(weekdays.split(",")[0]) if weekdays else weekday) if frequency == "weekly" else None,
        day_of_month=day_of_month if frequency in {"monthly", "yearly"} else None,
        weekdays=weekdays if frequency == "weekly" else "",
        month_of_year=month_of_year if frequency == "yearly" else None,
        holiday_policy=holiday_policy,
        recipients=",".join(emails),
        enabled=True,
    )
    options = schedule_kwargs(item)
    item.next_run_at = compute_next_run(frequency, time_of_day, item.weekday, item.day_of_month, now, **options)
    db.add(item)
    await db.flush()
    return {
        "id": item.id,
        "title": item.title,
        "schedule": describe_schedule(item.frequency, item.time_of_day, item.weekday, item.day_of_month, **options),
        "recipients": item.recipients,
        "next_run_at": beijing_iso(item.next_run_at),
        "next_run_text": format_beijing(item.next_run_at),
        "enabled": item.enabled,
    }


async def _list_automations(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(Automation).where(Automation.user_id == user_id).order_by(Automation.id.desc()).limit(20)
        )
    ).scalars().all()
    return {
        "total": len(rows),
        "automations": [
            {
                "id": item.id,
                "title": item.title,
                "schedule": describe_schedule(item.frequency, item.time_of_day, item.weekday, item.day_of_month, **schedule_kwargs(item)),
                "recipients": item.recipients,
                "enabled": item.enabled,
                "next_run_text": format_beijing(item.next_run_at) if item.next_run_at else "",
                "last_status": item.last_status,
                "last_result": item.last_result,
            }
            for item in rows
        ],
    }


async def _cancel_automation(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    automation_id = _as_int(args.get("automation_id"))
    if automation_id is None:
        return {"error": "需要提供自动化任务 ID"}
    item = (
        await db.execute(select(Automation).where(Automation.id == automation_id, Automation.user_id == user_id))
    ).scalar_one_or_none()
    if item is None:
        return {"error": "自动化任务不存在或无权操作"}
    title = item.title
    await db.delete(item)
    await db.flush()
    return {"id": automation_id, "title": title, "cancelled": True}


async def _cancel_reminder(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    reminder_id = _as_int(args.get("reminder_id"))
    if reminder_id is None:
        return {"error": "需要提供提醒 ID"}
    reminder = (
        await db.execute(select(Reminder).where(Reminder.id == reminder_id, Reminder.user_id == user_id))
    ).scalar_one_or_none()
    if reminder is None:
        return {"error": "提醒不存在或无权操作"}
    if reminder.status != "pending":
        return {"error": "只能取消尚未发送的提醒"}
    reminder.status = "cancelled"
    await db.flush()
    return {"id": reminder.id, "title": reminder.title, "status": "cancelled"}


MEMORY_LIMIT_PER_USER = 20


async def _remember_preference(db: AsyncSession, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    content = _clean_text(args.get("content"), 300)
    if len(content) < 2:
        return {"error": "偏好内容太短，请写清楚要长期记住的规则"}
    rows = (
        await db.execute(select(UserMemory).where(UserMemory.user_id == user_id).order_by(UserMemory.id))
    ).scalars().all()
    existing = next((item for item in rows if item.content == content), None)
    if existing is not None:
        return {"id": existing.id, "content": content, "saved": True, "duplicated": True}
    if len(rows) >= MEMORY_LIMIT_PER_USER:
        return {"error": f"长期偏好最多保存 {MEMORY_LIMIT_PER_USER} 条，请先删除不用的偏好"}
    item = UserMemory(user_id=user_id, content=content)
    db.add(item)
    await db.flush()
    return {"id": item.id, "content": content, "saved": True}


register_tool(
    ToolSpec(
        name="search_knowledge",
        label="检索知识库",
        description="在当前用户可访问的知识库（个人文档与共享文档）中按语义检索相关段落，返回文档名、片段和得分。",
        parameters={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "检索问题或关键词"},
                "top_k": {"type": "integer", "description": "返回片段数量，1-6，默认 4"},
            },
            "required": ["query"],
        },
        handler=_search_knowledge,
    )
)
register_tool(
    ToolSpec(
        name="list_documents",
        label="查看文档列表",
        description="列出当前用户可见的文档（含个人文档与共享文档），可按文件名或分类关键词过滤。",
        parameters={
            "type": "object",
            "properties": {
                "keyword": {"type": "string", "description": "按文件名或分类过滤，可留空"},
                "limit": {"type": "integer", "description": "最多返回数量，默认 20"},
            },
        },
        handler=_list_documents,
    )
)
register_tool(
    ToolSpec(
        name="get_document",
        label="读取文档",
        description="读取某份文档的基本信息和正文内容（正文较长时只返回前 6000 字）。用于总结内容、提取要点和待办，或作为生成新文档的依据。",
        parameters={
            "type": "object",
            "properties": {"document_id": {"type": "integer", "description": "文档 ID"}},
            "required": ["document_id"],
        },
        handler=_get_document,
    )
)
register_tool(
    ToolSpec(
        name="create_document",
        label="生成文档",
        description=(
            "把整理好的内容（如摘要、笔记、行动清单）保存为一篇新的个人 Markdown 文档，"
            "并自动加入知识库索引，之后可以检索和问答。属于写操作，必须经用户确认后才会执行。"
            "正文请使用 Markdown，文件名带 .md 后缀更清晰。"
        ),
        parameters={
            "type": "object",
            "properties": {
                "filename": {"type": "string", "description": "新文档文件名，例如「项目周报-摘要.md」"},
                "content": {"type": "string", "description": "文档正文，Markdown 格式，不超过 20000 字"},
                "category": {"type": "string", "description": "文档分类，默认「助手整理」"},
            },
            "required": ["filename", "content"],
        },
        handler=_create_document,
        risk="write",
    )
)
register_tool(
    ToolSpec(
        name="list_todos",
        label="查看待办",
        description="列出当前用户的待办事项，可按状态 open（待处理）或 done（已完成）筛选。",
        parameters={
            "type": "object",
            "properties": {
                "status": {"type": "string", "enum": ["open", "done"], "description": "可选状态过滤"},
            },
        },
        handler=_list_todos,
    )
)
register_tool(
    ToolSpec(
        name="draft_note",
        label="起草笔记",
        description="根据主题和要点生成一份 Markdown 笔记草稿，仅用于展示，不会写入数据库。",
        parameters={
            "type": "object",
            "properties": {
                "topic": {"type": "string", "description": "笔记主题"},
                "points": {"type": "array", "items": {"type": "string"}, "description": "要点列表"},
            },
            "required": ["topic"],
        },
        handler=_draft_note,
    )
)
register_tool(
    ToolSpec(
        name="create_todo",
        label="创建待办",
        description=(
            "创建一条待办事项并写入数据库。属于写操作，必须经用户确认后才会真正执行。"
            "可选设置负责人 assignee（邮箱，用户明确指定了某人或消息里带了收件人时填写，否则留空表示自己）"
            "和截止时间 due_at（带 +08:00 的 ISO 8601，到了截止时间系统会自动发邮件/群消息提醒负责人，仍可为空）。"
        ),
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "待办标题"},
                "assignee": {"type": "string", "description": "负责人邮箱，可选；不填表示自己"},
                "due_at": {"type": "string", "description": "截止时间，ISO 8601 带 +08:00，例如 2026-12-31T18:00:00+08:00，可选"},
            },
            "required": ["title"],
        },
        handler=_create_todo,
        risk="write",
    )
)
register_tool(
    ToolSpec(
        name="update_todo",
        label="更新待办",
        description="修改指定 ID 待办的标题或状态（open 待处理 / done 已完成）。属于写操作，需要用户确认。",
        parameters={
            "type": "object",
            "properties": {
                "todo_id": {"type": "integer", "description": "待办 ID，可先用 list_todos 查询"},
                "title": {"type": "string", "description": "新标题，可选"},
                "status": {"type": "string", "enum": ["open", "done"], "description": "新状态，可选"},
            },
            "required": ["todo_id"],
        },
        handler=_update_todo,
        risk="write",
    )
)
register_tool(
    ToolSpec(
        name="delete_todo",
        label="删除待办",
        description="删除指定 ID 的待办。属于删除操作，必须经用户确认后才会执行，且只能操作自己的待办。",
        parameters={
            "type": "object",
            "properties": {"todo_id": {"type": "integer", "description": "待办 ID，可先用 list_todos 查询"}},
            "required": ["todo_id"],
        },
        handler=_delete_todo,
        risk="destructive",
        sensitive=True,
    )
)
register_tool(
    ToolSpec(
        name="rename_document",
        label="重命名文档",
        description="修改自己上传的文档文件名。属于写操作，需要用户确认。",
        parameters={
            "type": "object",
            "properties": {
                "document_id": {"type": "integer", "description": "文档 ID，可先用 list_documents 查询"},
                "filename": {"type": "string", "description": "新的文件名"},
            },
            "required": ["document_id", "filename"],
        },
        handler=_rename_document,
        risk="write",
    )
)
register_tool(
    ToolSpec(
        name="delete_document",
        label="删除文档",
        description="删除自己上传的个人文档及其分段索引，不可恢复。属于删除操作，必须经用户确认后才会执行。",
        parameters={
            "type": "object",
            "properties": {"document_id": {"type": "integer", "description": "文档 ID，可先用 list_documents 查询"}},
            "required": ["document_id"],
        },
        handler=_delete_document,
        risk="destructive",
        sensitive=True,
    )
)
register_tool(
    ToolSpec(
        name="send_email",
        label="发送邮件",
        description=(
            "给指定邮箱立即发送一封纯文本邮件。属于对外发送，必须经用户确认后才会真正发出。"
            "收件人说「我 / 我的邮箱」时使用上下文里的当前用户邮箱；"
            "如果用户消息里注明了「收件人」（由用户在输入框选择系统人员），就使用那里列出的邮箱，多个收件人可分别调用本工具各发一封。"
            "主题和正文由你根据用户要求或文档内容撰写完整，不要只写占位符。"
        ),
        parameters={
            "type": "object",
            "properties": {
                "to": {"type": "string", "description": "收件人邮箱地址"},
                "subject": {"type": "string", "description": "邮件主题"},
                "body": {"type": "string", "description": "邮件正文，纯文本，不超过 50000 字"},
            },
            "required": ["to", "subject", "body"],
        },
        handler=_send_email,
        risk="write",
        sensitive=True,
    )
)
register_tool(
    ToolSpec(
        name="create_reminder",
        label="创建定时提醒",
        description=(
            "创建一条一次性定时提醒，到 remind_at 时间后自动发送。用户说「提醒我」「到点通知我」「明天早上发邮件提醒」时使用本工具，"
            "不要用 send_email 立即发；如果要每天/每周/每月重复执行任务请用 create_automation。"
            "remind_at 必须是带 +08:00 时区的 ISO 8601 时间（如 2026-12-30T09:00:00+08:00），"
            "请根据上下文里的当前北京时间换算「明天」「一小时后」等相对时间。"
            "channel 默认 email（发邮件，需要 to）；用户要求“发到群里/群里提醒/企业微信/钉钉”时用 webhook 或 both。属于写入操作，需要用户确认。"
        ),
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "提醒标题，如「提交周报」"},
                "content": {"type": "string", "description": "提醒正文，写清要做的事和背景"},
                "remind_at": {"type": "string", "description": "发送时间，ISO 8601 带时区，例如 2026-12-30T09:00:00+08:00"},
                "to": {"type": "string", "description": "收件邮箱；用户说发给自己时使用上下文里的当前用户邮箱；channel 为 webhook 时可留空"},
                "channel": {"type": "string", "enum": ["email", "webhook", "both"], "description": "发送渠道：email 邮件（默认）、webhook 群机器人、both 两者都发"},
            },
            "required": ["title", "content", "remind_at"],
        },
        handler=_create_reminder,
        risk="write",
    )
)
register_tool(
    ToolSpec(
        name="list_reminders",
        label="查看提醒",
        description="查看当前用户创建的定时提醒及其状态（pending 待发送 / sent 已发送 / failed 发送失败 / cancelled 已取消）。",
        parameters={
            "type": "object",
            "properties": {
                "status": {
                    "type": "string",
                    "enum": ["pending", "sent", "failed", "cancelled"],
                    "description": "可选状态过滤",
                },
            },
        },
        handler=_list_reminders,
    )
)
register_tool(
    ToolSpec(
        name="cancel_reminder",
        label="取消提醒",
        description="取消一条尚未发送的定时提醒。属于修改操作，需要用户确认，且只能操作自己的提醒。",
        parameters={
            "type": "object",
            "properties": {
                "reminder_id": {"type": "integer", "description": "提醒 ID，可先用 list_reminders 查询"},
            },
            "required": ["reminder_id"],
        },
        handler=_cancel_reminder,
        risk="write",
    )
)
register_tool(
    ToolSpec(
        name="create_automation",
        label="创建周期任务",
        description=(
            "创建一条周期自动化任务：按每天 / 每周（可多选星期）/ 每月 / 每年 / 每个工作日 / 仅法定节假日固定时间自动执行任务，"
            "并把执行结果（由模型结合知识库资料生成）发邮件给收件人。系统内置中国法定节假日与调休日历，能自动跳过节假日、"
            "识别调休上班日，不需要创建多条任务凑工作日。用户说「每天/每周/每月/每年/每个工作日/节假日 + 固定时间 + 自动做某事并发送」"
            "时使用本工具，不要用 create_reminder。"
            "frequency 取 daily/weekly/monthly/yearly/workday/holiday；time 为北京时间 24 小时制 HH:MM；"
            "weekly 用 weekdays 数组指定多个星期（0=周一 … 6=周日，如 [0,1,2,3,4] 表示周一到周五），也可用旧的 weekday 指定单个；"
            "monthly/yearly 需给 day_of_month（1-31），yearly 还需 month_of_year（1-12）；"
            "holiday_policy 可选 ignore/skip_holiday（跳过法定节假日）/shift_workday（遇周末或节假日顺延到最近工作日）/only_holiday（仅节假日执行）。"
            "「每个工作日且不含节假日」直接用 frequency=workday；「只在节假日提醒」用 frequency=holiday。"
            "recipients 是逗号分隔的邮箱，取用户指定的人或消息里的收件人标注，都没有就发给用户自己。属于写入操作，需要用户确认。"
        ),
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "任务标题，如「每个工作日文档日报」"},
                "task": {"type": "string", "description": "每次要执行的任务说明，写清汇总什么、输出什么"},
                "frequency": {
                    "type": "string",
                    "enum": ["daily", "weekly", "monthly", "yearly", "workday", "holiday"],
                    "description": "执行频率：daily 每天 / weekly 每周 / monthly 每月 / yearly 每年 / workday 每个工作日（自动跳过法定节假日、含调休上班日）/ holiday 仅法定节假日",
                },
                "time": {"type": "string", "description": "执行时间 HH:MM（24 小时制，北京时间），如 19:00"},
                "weekdays": {"type": "array", "items": {"type": "integer"}, "description": "每周执行的星期数组，0=周一 … 6=周日，例如 [0,1,2,3,4]"},
                "weekday": {"type": "integer", "description": "（兼容旧参数）每周单个星期，0=周一 … 6=周日"},
                "day_of_month": {"type": "integer", "description": "每月/每年执行时的日期 1-31（超出当月天数自动取月末）"},
                "month_of_year": {"type": "integer", "description": "每年执行时的月份 1-12"},
                "holiday_policy": {
                    "type": "string",
                    "enum": ["ignore", "skip_holiday", "shift_workday", "only_holiday"],
                    "description": "节假日策略：ignore 不判断 / skip_holiday 跳过法定节假日 / shift_workday 遇周末或节假日顺延到最近工作日 / only_holiday 仅法定节假日执行",
                },
                "recipients": {"type": "string", "description": "收件邮箱，多个用逗号分隔；不填默认发给当前用户自己"},
            },
            "required": ["title", "task", "frequency", "time"],
        },
        handler=_create_automation,
        risk="write",
    )
)
register_tool(
    ToolSpec(
        name="list_automations",
        label="查看周期任务",
        description="查看当前用户创建的周期自动化任务、下次执行时间和上次执行结果。",
        parameters={"type": "object", "properties": {}},
        handler=_list_automations,
    )
)
register_tool(
    ToolSpec(
        name="cancel_automation",
        label="取消周期任务",
        description="取消（删除）一条周期自动化任务。属于修改操作，需要用户确认，且只能操作自己的任务。",
        parameters={
            "type": "object",
            "properties": {
                "automation_id": {"type": "integer", "description": "周期任务 ID，可先用 list_automations 查询"},
            },
            "required": ["automation_id"],
        },
        handler=_cancel_automation,
        risk="write",
    )
)
register_tool(
    ToolSpec(
        name="remember_preference",
        label="记住偏好",
        description=(
            "把用户明确要求长期记住的偏好或规则保存下来（例如「以后写邮件都用简洁口吻」「汇报默认发给我和张三」）。"
            "只有用户明确说「记住 / 以后都 / 下次默认」时才调用；一次性要求不要保存。content 用一句话写清规则。"
        ),
        parameters={
            "type": "object",
            "properties": {
                "content": {"type": "string", "description": "要长期记住的偏好，一句话，不超过 200 字"},
            },
            "required": ["content"],
        },
        handler=_remember_preference,
        risk="write",
    )
)

TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": spec.name,
            "description": spec.description,
            "parameters": spec.parameters,
        },
    }
    for spec in TOOL_REGISTRY.values()
]
HIGH_RISK_TOOLS: set[str] = {name for name, spec in TOOL_REGISTRY.items() if spec.risk != "read"}


# ---------------------------------------------------------------------------
# Run helpers
# ---------------------------------------------------------------------------

def _sorted_steps(run: AgentRun) -> list[AgentStep]:
    return sorted(run.steps, key=lambda step: (step.step_index, step.id or 0))


async def _add_step(db: AsyncSession, run: AgentRun, kind: str, payload: dict[str, Any]) -> AgentStep:
    index = len(run.steps)
    step = AgentStep(run_id=run.id, step_index=index, kind=kind, payload=payload)
    db.add(step)
    await db.flush()
    run.steps.append(step)
    # 每一步同时写入扁平操作记录，后台可按用户 / 操作 / 状态筛选
    log_step(db, run, step)
    return step


def parse_arguments(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except (TypeError, json.JSONDecodeError):
        return {}


async def execute_tool(db: AsyncSession, user_id: int, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    spec = TOOL_REGISTRY.get(name)
    if spec is None:
        return {"error": f"未知工具：{name}"}
    try:
        return await spec.handler(db, user_id, arguments)
    except Exception as exc:  # noqa: BLE001 - 将工具错误反馈给模型而不是中断整个任务
        return {"error": f"{spec.label}失败：{str(exc)[:160]}"}


async def load_run(db: AsyncSession, user_id: int, run_id: int) -> AgentRun | None:
    result = await db.execute(
        select(AgentRun)
        .options(selectinload(AgentRun.steps))
        .where(AgentRun.id == run_id, AgentRun.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    return result.scalar_one_or_none()


def build_system_prompt(
    user_email: str | None = None,
    now: datetime | None = None,
    memories: list[str] | None = None,
) -> str:
    current = (now or beijing_now()).astimezone(BEIJING_TZ)
    lines = [
        "你是 DocCite 的智能助手，只能通过下列工具读取或修改当前用户有权访问的数据。",
        f"上下文：当前用户邮箱：{user_email or '未知'}；当前北京时间：{current.strftime('%Y-%m-%d %H:%M')}（UTC+8）。",
    ]
    if memories:
        lines.append("用户长期偏好（请始终遵守，与本次指令冲突时以本次指令为准）：")
        lines.extend(f"- {item}" for item in memories)
    lines += [
        "工作规则：",
        "1. 需要事实依据时先用检索或查看类工具；信息不足时不要编造。",
        "2. 当用户目标明确要求创建、修改或删除数据时，在确定目标对象后直接调用对应工具。系统会自动暂停并请用户确认，不需要你在文字回复里额外询问确认；只有目标不明确、缺少必要信息或找不到对象时才向用户提问。",
        "3. 写入或删除工具的结果返回后才算执行成功，在此之前不要声称已完成。",
        "4. 可以连续调用多个工具，每次只解决当前缺失的信息；拿到足够信息后用简洁中文总结结果。",
        "5. 工具返回 error 时向用户说明原因，不要重复无效调用。",
        "6. 最终答复直接给结论，不要输出工具调用的 JSON。",
        "7. 用户要求阅读或总结某篇文档时，先用 list_documents 定位、再用 get_document 读取正文，摘要必须基于正文内容，不要凭空推测。",
        "8. 从文档里提取出多条待办时，在同一轮里一次发起多个 create_todo 调用，不要拆成多轮逐个确认；若用户同时要求生成或保存文档，再调用 create_document 保存摘要、要点或清单，正文需包含标题、摘要与条目，不要只写一句话。",
        "9. 用户只说「整理一下」「生成摘要」而没有明确要保存文档时，可以先用 draft_note 给出草稿；只有用户要求保存、生成文档或沉淀为文档时才调用 create_document。",
        "10. 收到任务后先自行拆解并规划：缺少信息就先用工具查（文档名不确定先 list_documents，需要正文先 get_document，待办 ID 不确定先 list_todos），然后连续调用所需工具把任务做完，不要只给操作建议，也不要要求用户分步指挥你。",
        "11. 用户要求发邮件时调用 send_email；收件人明确是「我 / 我的邮箱」时用上下文里的当前用户邮箱；用户消息末尾注明了「收件人」（用户在输入时从系统人员里选的邮箱）时，直接使用其中列出的地址，选了多位就分别调用 send_email，不要遗漏也不要编造其他邮箱；其他联系人必须使用用户给出的邮箱地址。主题和正文要完整可直接发送，正文可以基于已读取的文档整理。",
        "12. 用户要求「提醒我」「到点通知我」等定时提醒时调用 create_reminder，不要用 send_email 立即发；提醒时间按上下文里的当前北京时间换算成带 +08:00 的 ISO 8601。发给自己的提醒收件人用当前用户邮箱。",
        "13. 涉及发送邮件、创建提醒或取消提醒时，系统会自动暂停并请用户确认，不需要你重复询问；确认后根据工具返回结果说明是否成功。",
        "14. 用户要求在固定时间自动、重复执行任务并汇总发送时调用 create_automation（不是 create_reminder）：frequency 支持 daily（每天）/weekly（每周，weekdays 数组可一次指定多个星期，0=周一 … 6=周日）/monthly（每月，给 day_of_month）/yearly（每年，给 month_of_year 与 day_of_month）/workday（每个工作日，系统按法定节假日日历自动跳过节假日与周末、调休上班日照常执行）/holiday（仅法定节假日）；也可用 holiday_policy 设 skip_holiday（跳过节假日）、shift_workday（周末或节假日顺延到最近工作日）、only_holiday（仅节假日）。用户说「仅工作日且不含节假日」「周一到周五每天」时直接用 frequency=workday 一条任务，不要拆成 5 条每周任务，也不要声称系统无法判断节假日。time 用 24 小时制 HH:MM 北京时间；收件人取消息里“收件人”标注的邮箱或用户明确指定的人，都没有则不填（默认发给用户自己）。一次性的提醒仍用 create_reminder。",
        "15. 创建待办时，如果用户指定了负责人或消息里带了收件人，把对应邮箱填进 create_todo 的 assignee；用户说了截止时间就换算成带 +08:00 的 ISO 时间填 due_at，没说不填；收到任务的结果里如有负责人、截止时间，总结时一并说明。",
        "16. 创建定时提醒时，用户没有特别说明渠道就用 email 并填 to；用户要求发到群里 / 企业微信 / 钉钉时，channel 用 webhook（同时要发邮件用 both），to 可留空。",
        "17. 用户明确要求「记住 / 以后都这样 / 下次默认」某个偏好或规则时，调用 remember_preference 保存；一次性要求不要保存。消息里带有「长期偏好」时说明已经生效，不需要重复保存。",
        "18. 消息里带有「之前的任务」记录时，说明这是对上次任务的续问：先参考上次目标与结论，只做本次新增的要求，不要重复执行已经完成的操作；需要时可用工具核对最新状态。",
        "19. 用户问当前日期、时间或星期几时，直接依据上下文里的当前北京时间简洁回答，不要声称无法获取实时时间，也不要让用户去看设备时钟；相对时间按该时间换算。",
        "可用工具：",
    ]
    for spec in TOOL_REGISTRY.values():
        lines.append(f"- {spec.name}（{spec.label}，{RISK_LABELS[spec.risk]}）：{spec.description}")
    return "\n".join(lines)


async def load_memories(db: AsyncSession, user_id: int) -> list[str]:
    rows = (
        await db.execute(
            select(UserMemory).where(UserMemory.user_id == user_id).order_by(UserMemory.id).limit(MEMORY_LIMIT_PER_USER)
        )
    ).scalars().all()
    return [item.content for item in rows]


def build_messages(
    goal: str,
    user_email: str | None = None,
    now: datetime | None = None,
    memories: list[str] | None = None,
    parent: AgentRun | None = None,
) -> list[dict[str, Any]]:
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": build_system_prompt(user_email=user_email, now=now, memories=memories)},
    ]
    if parent is not None:
        previous_goal = (parent.goal or "").strip()[:1500]
        previous_result = (parent.result or "（上次没有给出结论）").strip()[:2000]
        messages.append({"role": "user", "content": f"（之前的任务）\n{previous_goal}"})
        messages.append({"role": "assistant", "content": f"（上次的执行结果）\n{previous_result}"})
        messages.append({"role": "user", "content": f"基于上面的任务继续处理，本次要求：{goal}"})
    else:
        messages.append({"role": "user", "content": goal})
    return messages


def build_history(
    run: AgentRun,
    user_email: str | None = None,
    now: datetime | None = None,
    memories: list[str] | None = None,
) -> list[dict[str, Any]]:
    """从已持久化的步骤重建模型上下文，避免审批后丢失此前的工具结果。"""
    messages = build_messages(run.goal, user_email=user_email, now=now, memories=memories, parent=run.parent)
    steps = _sorted_steps(run)
    index = 0
    unresolved_ids: list[tuple[str, str]] = []
    while index < len(steps):
        step = steps[index]
        payload = step.payload or {}
        if step.kind == "tool_call":
            calls: list[dict[str, Any]] = []
            unresolved_ids = []
            while index < len(steps) and steps[index].kind == "tool_call":
                call_payload = steps[index].payload or {}
                call_id = str(call_payload.get("id") or f"call_{steps[index].id or index}")
                name = str(call_payload.get("name") or "")
                arguments = call_payload.get("arguments") or {}
                calls.append(
                    {
                        "id": call_id,
                        "type": "function",
                        "function": {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)},
                    }
                )
                unresolved_ids.append((call_id, name))
                index += 1
            if calls:
                messages.append({"role": "assistant", "content": "", "tool_calls": calls})
            continue
        if step.kind == "tool_result":
            call_id = str(payload.get("id") or payload.get("call_id") or "")
            name = str(payload.get("name") or "")
            if not call_id:
                matched = next((item for item in unresolved_ids if item[1] == name), None)
                if matched is None and unresolved_ids:
                    matched = unresolved_ids[0]
                call_id = matched[0] if matched else "approved_call"
            if unresolved_ids:
                unresolved_ids = [item for item in unresolved_ids if item[0] != call_id]
            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": call_id,
                    "content": json.dumps(payload.get("result"), ensure_ascii=False),
                }
            )
        index += 1
    return messages


async def continue_run(
    db: AsyncSession,
    run: AgentRun,
    messages: list[dict[str, Any]],
    user_email: str | None = None,
) -> AgentRun:
    from app.services.llm import complete
    from app.services.runtime import task_model

    settings = get_runtime()
    memories = await load_memories(db, run.user_id)
    for _ in range(settings.agent_max_steps):
        result = await complete(messages, tools=TOOLS, model=task_model("agent"), user_id=run.user_id)
        # 助手每一步都会真实消耗 token，必须逐次记账，否则后台费用会明显偏低
        db.add(
            UsageLog(
                user_id=run.user_id,
                kind="agent",
                model=str(result.get("model") or ""),
                prompt_tokens=int(result.get("prompt_tokens") or 0),
                completion_tokens=int(result.get("completion_tokens") or 0),
                cost=float(result.get("cost") or 0),
                latency_ms=int(result.get("latency_ms") or 0),
            )
        )
        tool_calls = result.get("tool_calls") or []
        if not tool_calls:
            run.status = "completed"
            run.result = str(result.get("content") or "已完成。").strip()
            await _add_step(db, run, "assistant", {"content": run.result, "status": "completed"})
            return run

        normalized: list[dict[str, Any]] = []
        for index, call in enumerate(tool_calls[:MAX_CALLS_PER_TURN]):
            function = call.get("function") or {}
            name = str(function.get("name") or "")
            spec = TOOL_REGISTRY.get(name)
            normalized.append(
                {
                    "id": str(call.get("id") or f"call_{run.id}_{len(run.steps)}_{index}"),
                    "name": name,
                    "label": spec.label if spec else name,
                    "risk": spec.risk if spec else "unknown",
                    "arguments": parse_arguments(function.get("arguments")),
                }
            )

        for item in normalized:
            await _add_step(
                db,
                run,
                "tool_call",
                {
                    "id": item["id"],
                    "name": item["name"],
                    "label": item["label"],
                    "risk": item["risk"],
                    "arguments": item["arguments"],
                },
            )

        pending: list[dict[str, Any]] = []
        for item in normalized:
            spec = TOOL_REGISTRY.get(item["name"])
            if spec is None:
                tool_result = {"error": f"未知工具：{item['name']}"}
                await _add_step(
                    db,
                    run,
                    "tool_result",
                    {
                        "id": item["id"],
                        "name": item["name"],
                        "label": item["label"],
                        "risk": item["risk"],
                        "ok": False,
                        "result": tool_result,
                    },
                )
                continue
            if spec.risk != "read":
                pending.append(item)
                continue
            tool_result = await execute_tool(db, run.user_id, spec.name, item["arguments"])
            await _add_step(
                db,
                run,
                "tool_result",
                {
                    "id": item["id"],
                    "name": spec.name,
                    "label": spec.label,
                    "risk": spec.risk,
                    "ok": "error" not in tool_result,
                    "result": tool_result,
                },
            )

        if pending:
            run.status = "awaiting_approval"
            await _add_step(
                db,
                run,
                "approval_required",
                {
                    "calls": [
                        {
                            "id": item["id"],
                            "name": item["name"],
                            "label": item["label"],
                            "risk": item["risk"],
                            "sensitive": bool(getattr(spec, "sensitive", False)),
                            "arguments": item["arguments"],
                        }
                        for item in pending
                        for spec in [TOOL_REGISTRY.get(item["name"])]
                    ],
                    "reason": "以下操作会修改或删除数据，需要你确认后才会执行",
                },
            )
            return run

        messages = build_history(run, user_email=user_email, memories=memories)

    run.status = "stopped"
    run.result = "已达到最大执行步数，为避免费用失控而停止。"
    await _add_step(db, run, "assistant", {"content": run.result, "status": "stopped"})
    return run
