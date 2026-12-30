import logging

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import get_db
from app.models import AgentRun, AgentStep, Automation, Reminder, TaskTemplate, Todo, User, UserMemory
from app.core.security import user_display_name
from app.schemas import (
    AgentApprovalRequest,
    AgentRunOut,
    AgentStartRequest,
    AutomationOut,
    ContactOut,
    MemoryIn,
    MemoryOut,
    ReminderOut,
    TaskTemplateIn,
    TaskTemplateOut,
    TodoOut,
)
from app.core.security import get_current_user, require_permission
from app.services.agent_audit import log_event, log_step
from app.services.automations import automation_to_dict, schedule_options
from app.services.agent import (
    TOOL_REGISTRY,
    build_history,
    build_messages,
    continue_run,
    execute_tool,
    load_memories,
    load_run,
)

router = APIRouter(prefix="/api/agent", tags=["agent"])
logger = logging.getLogger(__name__)


@router.get("/todos", response_model=list[TodoOut])
async def list_todos(user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Todo).where(Todo.user_id == user.id).order_by(Todo.id.desc()))
    return list(result.scalars())


@router.get("/contacts", response_model=list[ContactOut])
async def list_contacts(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """可选收件人：系统内处于启用状态且绑定邮箱的用户（手机号注册用户可能没有邮箱）。"""
    result = await db.execute(
        select(User)
        .where(User.status == "active", User.email.is_not(None), User.email != "")
        .order_by(User.id)
    )
    return [ContactOut(id=item.id, email=item.email) for item in result.scalars()]


@router.get("/reminders", response_model=list[ReminderOut])
async def list_reminders(user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(Reminder).where(Reminder.user_id == user.id).order_by(Reminder.remind_at.desc()).limit(20)
    )
    return list(result.scalars())


@router.get("/automations", response_model=list[AutomationOut])
async def list_automations(user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(Automation).where(Automation.user_id == user.id).order_by(Automation.id.desc()).limit(20)
    )
    return [automation_to_dict(item, user_display_name(user)) for item in result.scalars()]


@router.get("/automations/options")
async def automation_options(user: User = Depends(require_permission("agent.use"))) -> dict:
    """前台可查看的周期能力（频率、节假日策略、日历覆盖范围）。"""
    from app.services.calendar_cn import get_calendar

    cal = get_calendar()
    return {**schedule_options(), "calendar": {"sources": cal.sources, **cal.coverage()}}


@router.get("/runs", response_model=list[AgentRunOut])
async def list_runs(user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(AgentRun)
        .options(selectinload(AgentRun.steps))
        .where(AgentRun.user_id == user.id)
        .order_by(AgentRun.id.desc())
    )
    return list(result.scalars())


@router.get("/runs/{run_id}", response_model=AgentRunOut)
async def get_run(
    run_id: int,
    user: User = Depends(require_permission("agent.use")),
    db: AsyncSession = Depends(get_db),
) -> AgentRun:
    run = await load_run(db, user.id, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return run


@router.post("/runs", response_model=AgentRunOut)
async def start_run(
    payload: AgentStartRequest,
    user: User = Depends(require_permission("agent.use")),
    db: AsyncSession = Depends(get_db),
) -> AgentRun:
    parent: AgentRun | None = None
    if payload.parent_id is not None:
        parent = await load_run(db, user.id, payload.parent_id)
        if parent is None:
            raise HTTPException(status_code=404, detail="要续问的任务不存在")
        if parent.status == "running":
            raise HTTPException(status_code=400, detail="上一次任务还在执行，请稍候")
    run = AgentRun(user_id=user.id, goal=payload.goal, status="running", parent_id=parent.id if parent else None)
    db.add(run)
    await db.flush()
    await db.refresh(run, attribute_names=["steps"])
    log_event(db, user_id=run.user_id, run_id=run.id, goal=payload.goal, action="run_started", status="info", detail={"parent_id": run.parent_id})
    # 先落库一条“执行中”的任务记录，这样模型超时等失败也能在历史里留下 failed 记录
    await db.commit()
    await db.refresh(run, attribute_names=["steps"])
    memories = await load_memories(db, user.id)
    messages = build_messages(payload.goal, user_email=user.email, memories=memories, parent=parent)
    run_id = run.id
    user_id = user.id
    try:
        run = await continue_run(db, run, messages, user_email=user.email)
    except Exception as exc:
        # 模型超时等异常：把本轮任务标记为失败并落库，避免留下永远“执行中”的记录
        try:
            await db.rollback()
            failed = await load_run(db, user_id, run_id)
            if failed is not None:
                failed.status = "failed"
                failed.result = f"执行失败：{exc}"
                log_event(
                    db,
                    user_id=user_id,
                    run_id=run_id,
                    goal=failed.goal,
                    action="run_failed",
                    status="failed",
                    detail={"error": str(exc)[:500]},
                )
                await db.commit()
        except Exception:
            logger.exception("标记助手任务 %s 失败状态时出错", run_id)
        raise
    await db.commit()
    loaded = await load_run(db, user.id, run.id)
    assert loaded is not None
    return loaded


@router.get("/templates", response_model=list[TaskTemplateOut])
async def list_templates(user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(TaskTemplate).where(TaskTemplate.user_id == user.id).order_by(TaskTemplate.id.desc()).limit(50)
    )
    return list(result.scalars())


@router.post("/templates", response_model=TaskTemplateOut)
async def create_template(
    payload: TaskTemplateIn, user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)
) -> TaskTemplate:
    goal = payload.goal.strip()
    if not goal:
        raise HTTPException(status_code=400, detail="任务内容不能为空")
    title = (payload.title or "").strip() or goal[:18]
    item = TaskTemplate(user_id=user.id, title=title[:120], goal=goal)
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return item


@router.delete("/templates/{template_id}")
async def delete_template(
    template_id: int, user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)
) -> dict:
    result = await db.execute(
        select(TaskTemplate).where(TaskTemplate.id == template_id, TaskTemplate.user_id == user.id)
    )
    item = result.scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="模板不存在")
    await db.delete(item)
    await db.commit()
    return {"ok": True}


@router.get("/memories", response_model=list[MemoryOut])
async def list_memories_api(user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(UserMemory).where(UserMemory.user_id == user.id).order_by(UserMemory.id).limit(50)
    )
    return list(result.scalars())


@router.post("/memories", response_model=MemoryOut)
async def create_memory(
    payload: MemoryIn, user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)
) -> UserMemory:
    content = payload.content.strip()[:300]
    if not content:
        raise HTTPException(status_code=400, detail="偏好内容不能为空")
    rows = (
        await db.execute(select(UserMemory).where(UserMemory.user_id == user.id))
    ).scalars().all()
    existing = next((item for item in rows if item.content == content), None)
    if existing is not None:
        return existing
    if len(rows) >= 20:
        raise HTTPException(status_code=400, detail="长期偏好最多保存 20 条，请先删除不用的偏好")
    item = UserMemory(user_id=user.id, content=content)
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return item


@router.delete("/memories/{memory_id}")
async def delete_memory(
    memory_id: int, user: User = Depends(require_permission("agent.use")), db: AsyncSession = Depends(get_db)
) -> dict:
    result = await db.execute(
        select(UserMemory).where(UserMemory.id == memory_id, UserMemory.user_id == user.id)
    )
    item = result.scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="偏好不存在")
    await db.delete(item)
    await db.commit()
    return {"ok": True}


@router.post("/runs/{run_id}/approval", response_model=AgentRunOut)
async def approve_run(
    run_id: int,
    payload: AgentApprovalRequest,
    user: User = Depends(require_permission("agent.use")),
    db: AsyncSession = Depends(get_db),
) -> AgentRun:
    run = await load_run(db, user.id, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    if run.status != "awaiting_approval":
        raise HTTPException(status_code=400, detail="当前任务不在等待确认状态")

    steps = sorted(run.steps, key=lambda step: (step.step_index, step.id or 0))
    pending = next((step for step in reversed(steps) if step.kind == "approval_required"), None)
    if pending is None:
        raise HTTPException(status_code=400, detail="没有待确认的操作")

    raw_calls = (pending.payload or {}).get("calls")
    if isinstance(raw_calls, list) and raw_calls:
        calls = [dict(item) for item in raw_calls if isinstance(item, dict)]
    else:
        legacy_name = str((pending.payload or {}).get("name") or "")
        calls = [
            {
                "id": "approved_call",
                "name": legacy_name,
                "label": TOOL_REGISTRY[legacy_name].label if legacy_name in TOOL_REGISTRY else legacy_name,
                "risk": TOOL_REGISTRY[legacy_name].risk if legacy_name in TOOL_REGISTRY else "write",
                "arguments": (pending.payload or {}).get("arguments") or {},
            }
        ]

    next_index = max((step.step_index for step in run.steps), default=-1) + 1

    if not payload.approved:
        run.status = "rejected"
        run.result = "已拒绝执行，没有修改任何数据。"
        rejected_step = AgentStep(
            run_id=run.id,
            step_index=next_index,
            kind="approval_result",
            payload={"approved": False, "calls": calls},
        )
        db.add(rejected_step)
        await db.flush()
        log_step(db, run, rejected_step)
        await db.commit()
        loaded = await load_run(db, user.id, run.id)
        assert loaded is not None
        return loaded

    # 敏感操作（对外发邮件、删除数据）需要二次确认
    sensitive_labels = []
    for call in calls:
        spec = TOOL_REGISTRY.get(str(call.get("name") or ""))
        if spec and (spec.sensitive or spec.risk == "destructive"):
            sensitive_labels.append(spec.label)
    if sensitive_labels and payload.second_confirm.strip() != "确认执行":
        raise HTTPException(
            status_code=400,
            detail=f"「{'、'.join(sensitive_labels)}」属于敏感操作，请输入「确认执行」完成二次确认",
        )

    log_event(
        db,
        user_id=user.id,
        run_id=run.id,
        goal=run.goal,
        action="approval_approved",
        category="approval",
        status="approved",
        detail={"calls": [str(call.get("name") or "") for call in calls]},
    )

    for offset, call in enumerate(calls):
        name = str(call.get("name") or "")
        arguments = call.get("arguments") if isinstance(call.get("arguments"), dict) else {}
        spec = TOOL_REGISTRY.get(name)
        if spec is None or spec.risk == "read":
            tool_result = {"error": f"该操作不需要或无法执行：{name}"}
            ok = False
        else:
            tool_result = await execute_tool(db, user.id, name, arguments)
            ok = "error" not in tool_result
        approved_step = AgentStep(
            run_id=run.id,
            step_index=next_index + offset,
            kind="tool_result",
            payload={
                "id": call.get("id") or f"approved_{next_index + offset}",
                "name": name,
                "label": call.get("label") or (spec.label if spec else name),
                "risk": spec.risk if spec else str(call.get("risk") or ""),
                "ok": ok,
                "approved": True,
                "result": tool_result,
            },
        )
        db.add(approved_step)
        await db.flush()
        log_step(db, run, approved_step)
    await db.flush()
    run = await load_run(db, user.id, run.id)
    assert run is not None
    run.status = "running"
    memories = await load_memories(db, user.id)
    messages = build_history(run, user_email=user.email, memories=memories)
    run = await continue_run(db, run, messages, user_email=user.email)
    await db.commit()
    loaded = await load_run(db, user.id, run.id)
    assert loaded is not None
    return loaded
