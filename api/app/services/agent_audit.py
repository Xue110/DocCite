"""智能助手操作记录：把 agent_steps 与任务状态变化平铺成可筛选的审计日志。"""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AgentActionLog, AgentRun, AgentStep

SYSTEM_ACTIONS: dict[str, str] = {
    "run_started": "发起任务",
    "run_completed": "完成任务",
    "run_failed": "任务失败",
    "run_stopped": "任务中止",
    "approval_required": "等待确认",
    "approval_approved": "确认通过",
    "approval_rejected": "拒绝执行",
}

CATEGORY_LABELS: dict[str, str] = {
    "tool": "工具操作",
    "approval": "审批",
    "run": "任务",
}

STATUS_LABELS: dict[str, str] = {
    "requested": "已发起",
    "executed": "执行成功",
    "error": "执行失败",
    "pending": "等待确认",
    "approved": "确认通过",
    "rejected": "已拒绝",
    "completed": "已完成",
    "failed": "失败",
    "stopped": "已中止",
    "info": "记录",
}

RISK_LABELS: dict[str, str] = {
    "read": "只读",
    "write": "写入",
    "destructive": "删除",
    "unknown": "未知",
    "": "系统",
}

DETAIL_LIMIT = 1800


def compact_detail(value: Any) -> dict[str, Any]:
    """详情只做展示，超出长度时截断，避免审计表被大段正文撑爆。"""
    if not isinstance(value, dict):
        value = {"value": value}
    try:
        text = json.dumps(value, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        text = str(value)
    if len(text) <= DETAIL_LIMIT:
        return value
    return {"preview": text[:DETAIL_LIMIT], "truncated": True}


def describe_step(kind: str, payload: dict[str, Any] | None) -> dict[str, Any]:
    """把一个 AgentStep 映射为一条操作记录。"""
    data = payload or {}
    name = str(data.get("name") or "")
    label = str(data.get("label") or "")
    risk = str(data.get("risk") or "")
    base: dict[str, Any] = {"category": "tool", "risk": risk, "goal": ""}

    if kind == "tool_call":
        return {
            **base,
            "action": name or "tool_call",
            "action_label": label or name or "工具调用",
            "status": "requested",
            "detail": {"call_id": data.get("id"), "arguments": data.get("arguments") or {}},
        }
    if kind == "tool_result":
        ok = bool(data.get("ok"))
        return {
            **base,
            "action": name or "tool_result",
            "action_label": label or name or "工具结果",
            "status": "executed" if ok else "error",
            "detail": {
                "call_id": data.get("id"),
                "approved": bool(data.get("approved")),
                "result": data.get("result"),
            },
        }
    if kind == "approval_required":
        calls = data.get("calls")
        if not isinstance(calls, list) or not calls:
            calls = [{"name": name, "label": label or name, "arguments": data.get("arguments") or {}}]
        risks = [str(item.get("risk") or "") for item in calls if isinstance(item, dict)]
        highest = "destructive" if "destructive" in risks else "write" if "write" in risks else ""
        return {
            "action": "approval_required",
            "action_label": SYSTEM_ACTIONS["approval_required"],
            "category": "approval",
            "risk": highest,
            "status": "pending",
            "detail": {"calls": calls, "reason": data.get("reason") or ""},
        }
    if kind == "approval_result":
        approved = bool(data.get("approved"))
        calls = data.get("calls") if isinstance(data.get("calls"), list) else []
        return {
            "action": "approval_approved" if approved else "approval_rejected",
            "action_label": SYSTEM_ACTIONS["approval_approved" if approved else "approval_rejected"],
            "category": "approval",
            "risk": "",
            "status": "approved" if approved else "rejected",
            "detail": {"calls": calls},
        }
    if kind == "assistant":
        state = str(data.get("status") or "completed")
        action = {"stopped": "run_stopped", "failed": "run_failed"}.get(state, "run_completed")
        return {
            "action": action,
            "action_label": SYSTEM_ACTIONS.get(action, SYSTEM_ACTIONS["run_completed"]),
            "category": "run",
            "risk": "",
            "status": state if state in {"stopped", "failed"} else "completed",
            "detail": {"content": str(data.get("content") or "")[:800]},
        }
    return {
        "action": kind or "step",
        "action_label": label or kind or "步骤",
        "category": "run",
        "risk": "",
        "status": "info",
        "detail": data,
    }


def build_log(
    *,
    user_id: int,
    run_id: int | None,
    goal: str,
    info: dict[str, Any],
    step_id: int | None = None,
    created_at: Any = None,
) -> AgentActionLog:
    kwargs: dict[str, Any] = {}
    if created_at is not None:
        kwargs["created_at"] = created_at
    return AgentActionLog(
        user_id=user_id,
        run_id=run_id,
        step_id=step_id,
        goal=(goal or "")[:500],
        action=str(info.get("action") or "step")[:60],
        action_label=str(info.get("action_label") or info.get("action") or "操作")[:120],
        category=str(info.get("category") or "run")[:20],
        risk=str(info.get("risk") or "")[:20],
        status=str(info.get("status") or "info")[:20],
        detail=compact_detail(info.get("detail")),
        **kwargs,
    )


def log_step(db: AsyncSession, run: AgentRun, step: AgentStep) -> AgentActionLog:
    """在写入步骤的同时写一条扁平操作记录。"""
    log = build_log(
        user_id=run.user_id,
        run_id=run.id,
        goal=run.goal,
        info=describe_step(step.kind, step.payload),
        step_id=step.id,
        # step.created_at 是 server_default，flush 后读取会触发异步懒加载；
        # 这里交给数据库填当前时间（与步骤时间同一次提交，差异可忽略）
    )
    db.add(log)
    return log


def log_event(
    db: AsyncSession,
    *,
    user_id: int,
    action: str,
    run_id: int | None = None,
    goal: str = "",
    status: str = "info",
    category: str = "run",
    risk: str = "",
    detail: dict[str, Any] | None = None,
) -> AgentActionLog:
    """记录没有对应 AgentStep 的任务级事件（发起、失败、中止）。"""
    log = build_log(
        user_id=user_id,
        run_id=run_id,
        goal=goal,
        info={
            "action": action,
            "action_label": SYSTEM_ACTIONS.get(action, action),
            "category": category,
            "risk": risk,
            "status": status,
            "detail": detail or {},
        },
    )
    db.add(log)
    return log


async def backfill_agent_actions(db: AsyncSession) -> int:
    """首次上线时把已有 agent_steps 补成操作记录；已有记录时不做任何事。"""
    count = (await db.execute(select(func.count(AgentActionLog.id)))).scalar() or 0
    if count:
        return 0
    rows = (
        await db.execute(
            select(AgentStep, AgentRun)
            .join(AgentRun, AgentRun.id == AgentStep.run_id)
            .order_by(AgentStep.id)
        )
    ).all()
    for step, run in rows:
        db.add(
            build_log(
                user_id=run.user_id,
                run_id=run.id,
                goal=run.goal,
                info=describe_step(step.kind, step.payload),
                step_id=step.id,
                created_at=step.created_at,
            )
        )
    if rows:
        await db.commit()
    return len(rows)
