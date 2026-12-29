import json

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import get_db
from app.models import AgentRun, Todo, User
from app.schemas import AgentApprovalRequest, AgentRunOut, AgentStartRequest, TodoOut
from app.security import get_current_user
from app.services.agent import HIGH_RISK_TOOLS, build_messages, continue_run, execute_tool, load_run

router = APIRouter(prefix="/api/agent", tags=["agent"])


@router.get("/todos", response_model=list[TodoOut])
async def list_todos(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Todo).where(Todo.user_id == user.id).order_by(Todo.id.desc()))
    return list(result.scalars())


@router.get("/runs", response_model=list[AgentRunOut])
async def list_runs(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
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
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AgentRun:
    run = await load_run(db, user.id, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return run


@router.post("/runs", response_model=AgentRunOut)
async def start_run(
    payload: AgentStartRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AgentRun:
    run = AgentRun(user_id=user.id, goal=payload.goal, status="running")
    db.add(run)
    await db.flush()
    await db.refresh(run, attribute_names=["steps"])
    run = await continue_run(db, run, build_messages(payload.goal))
    await db.commit()
    loaded = await load_run(db, user.id, run.id)
    assert loaded is not None
    return loaded


@router.post("/runs/{run_id}/approval", response_model=AgentRunOut)
async def approve_run(
    run_id: int,
    payload: AgentApprovalRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AgentRun:
    run = await load_run(db, user.id, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    if run.status != "awaiting_approval":
        raise HTTPException(status_code=400, detail="当前任务不在等待确认状态")

    pending = next((step for step in reversed(run.steps) if step.kind == "approval_required"), None)
    if pending is None:
        raise HTTPException(status_code=400, detail="没有待确认的操作")

    name = pending.payload.get("name")
    arguments = pending.payload.get("arguments") or {}
    if not payload.approved:
        run.status = "rejected"
        run.result = "已拒绝高风险操作，没有写入数据。"
        await db.commit()
        loaded = await load_run(db, user.id, run.id)
        assert loaded is not None
        return loaded

    if name not in HIGH_RISK_TOOLS:
        raise HTTPException(status_code=400, detail="该操作不需要确认")

    tool_result = await execute_tool(db, user.id, name, arguments)
    from app.models import AgentStep

    db.add(
        AgentStep(
            run_id=run.id,
            step_index=len(run.steps),
            kind="tool_result",
            payload={"name": name, "result": tool_result, "approved": True},
        )
    )
    messages = build_messages(run.goal)
    messages.append(
        {
            "role": "assistant",
            "content": "",
            "tool_calls": [
                {
                    "id": "approved_call",
                    "type": "function",
                    "function": {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)},
                }
            ],
        }
    )
    messages.append(
        {
            "role": "tool",
            "tool_call_id": "approved_call",
            "content": json.dumps(tool_result, ensure_ascii=False),
        }
    )
    await db.flush()
    run = await load_run(db, user.id, run.id)
    assert run is not None
    run = await continue_run(db, run, messages)
    await db.commit()
    loaded = await load_run(db, user.id, run.id)
    assert loaded is not None
    return loaded
