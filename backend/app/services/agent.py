import json
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import AgentRun, AgentStep, Document, Todo
from app.services.rag import retrieve
from app.services.runtime import get_runtime

HIGH_RISK_TOOLS = {"create_todo"}

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "search_knowledge",
            "description": "在当前用户的知识库中检索相关段落",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_document",
            "description": "读取当前用户某份文档的文件名和段落概要",
            "parameters": {
                "type": "object",
                "properties": {"document_id": {"type": "integer"}},
                "required": ["document_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_todos",
            "description": "列出当前用户的待办",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "draft_note",
            "description": "根据主题起草一份笔记草稿，不会写入数据库",
            "parameters": {
                "type": "object",
                "properties": {
                    "topic": {"type": "string"},
                    "points": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["topic"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "create_todo",
            "description": "创建一条待办。这是高风险写操作，必须人工确认后才会执行。",
            "parameters": {
                "type": "object",
                "properties": {"title": {"type": "string"}},
                "required": ["title"],
            },
        },
    },
]


async def _add_step(db: AsyncSession, run: AgentRun, kind: str, payload: dict[str, Any]) -> AgentStep:
    index = len(run.steps)
    step = AgentStep(run_id=run.id, step_index=index, kind=kind, payload=payload)
    db.add(step)
    await db.flush()
    run.steps.append(step)
    return step


async def execute_tool(db: AsyncSession, user_id: int, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name == "search_knowledge":
        hits = await retrieve(db, user_id, str(arguments.get("query") or ""), top_k=4)
        return {"hits": hits}
    if name == "get_document":
        document_id = int(arguments.get("document_id") or 0)
        result = await db.execute(
            select(Document).options(selectinload(Document.chunks)).where(
                Document.id == document_id, or_(Document.user_id == user_id, Document.scope == "shared")
            )
        )
        document = result.scalar_one_or_none()
        if document is None:
            return {"error": "文档不存在或无权访问"}
        return {
            "id": document.id,
            "filename": document.filename,
            "chunks": [
                {"chunk_index": chunk.chunk_index, "preview": chunk.content[:120]}
                for chunk in sorted(document.chunks, key=lambda item: item.chunk_index)
            ],
        }
    if name == "list_todos":
        result = await db.execute(select(Todo).where(Todo.user_id == user_id).order_by(Todo.id.desc()))
        todos = result.scalars().all()
        return {"todos": [{"id": item.id, "title": item.title, "status": item.status} for item in todos]}
    if name == "draft_note":
        topic = str(arguments.get("topic") or "未命名主题")
        points = arguments.get("points") or ["背景", "结论", "下一步"]
        body = "\n".join(f"- {point}" for point in points)
        return {"draft": f"# {topic}\n\n{body}"}
    if name == "create_todo":
        title = str(arguments.get("title") or "").strip()
        if not title:
            return {"error": "待办标题不能为空"}
        todo = Todo(user_id=user_id, title=title[:200])
        db.add(todo)
        await db.flush()
        return {"id": todo.id, "title": todo.title, "status": todo.status}
    return {"error": f"未知工具：{name}"}


def parse_arguments(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        return {}


async def load_run(db: AsyncSession, user_id: int, run_id: int) -> AgentRun | None:
    result = await db.execute(
        select(AgentRun)
        .options(selectinload(AgentRun.steps))
        .where(AgentRun.id == run_id, AgentRun.user_id == user_id)
    )
    return result.scalar_one_or_none()


async def continue_run(db: AsyncSession, run: AgentRun, messages: list[dict[str, Any]]) -> AgentRun:
    from app.services.llm import complete

    settings = get_runtime()
    for _ in range(settings.agent_max_steps):
        result = await complete(messages, tools=TOOLS)
        tool_calls = result.get("tool_calls") or []
        if not tool_calls:
            run.status = "completed"
            run.result = result.get("content") or "已完成。"
            await _add_step(db, run, "assistant", {"content": run.result})
            return run

        call = tool_calls[0]
        function = call.get("function") or {}
        name = function.get("name") or ""
        arguments = parse_arguments(function.get("arguments"))
        await _add_step(
            db,
            run,
            "tool_call",
            {"id": call.get("id"), "name": name, "arguments": arguments},
        )

        if name in HIGH_RISK_TOOLS:
            run.status = "awaiting_approval"
            await _add_step(
                db,
                run,
                "approval_required",
                {"name": name, "arguments": arguments, "reason": "写入待办属于高风险操作"},
            )
            return run

        tool_result = await execute_tool(db, run.user_id, name, arguments)
        await _add_step(db, run, "tool_result", {"name": name, "result": tool_result})
        messages.append(
            {
                "role": "assistant",
                "content": result.get("content") or "",
                "tool_calls": tool_calls,
            }
        )
        messages.append(
            {
                "role": "tool",
                "tool_call_id": call.get("id") or "call_1",
                "content": json.dumps(tool_result, ensure_ascii=False),
            }
        )

    run.status = "stopped"
    run.result = "已达到最大步数，为避免费用失控而停止。"
    await _add_step(db, run, "assistant", {"content": run.result})
    return run


def build_messages(goal: str) -> list[dict[str, Any]]:
    return [
        {
            "role": "system",
            "content": (
                "你是 DocCite 里的受控助手。只能使用提供的工具。"
                "查资料用 search_knowledge / get_document；列待办用 list_todos；"
                "起草用 draft_note；创建待办用 create_todo。"
                "信息足够后直接给出最终答复，不要编造知识库里没有的内容。"
            ),
        },
        {"role": "user", "content": goal},
    ]
