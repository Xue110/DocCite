"""调度器原子抢占：跨进程/多实例互斥，避免重复发送提醒或重复执行周期任务。"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Automation, Reminder, Todo


async def claim_due_automations(db: AsyncSession, current: datetime, limit: int = 10) -> list[Automation]:
    """原子地把到点的周期任务推进到下一次执行时间，抢占成功的才返回。"""
    from app.services.automations import compute_next_run, schedule_kwargs

    rows = (
        await db.execute(
            select(Automation)
            .where(
                Automation.enabled.is_(True),
                Automation.dead_letter.is_(False),
                Automation.next_run_at.is_not(None),
                Automation.next_run_at <= current,
            )
            .order_by(Automation.next_run_at)
            .limit(limit)
        )
    ).scalars().all()
    claimed: list[Automation] = []
    for item in rows:
        old_next = item.next_run_at
        new_next = compute_next_run(
            item.frequency,
            item.time_of_day,
            item.weekday,
            item.day_of_month,
            datetime.now(timezone.utc),
            **schedule_kwargs(item),
        )
        result = await db.execute(
            update(Automation)
            .where(
                Automation.id == item.id,
                Automation.enabled.is_(True),
                Automation.dead_letter.is_(False),
                Automation.next_run_at == old_next,
            )
            .values(next_run_at=new_next, retry_count=0, dead_letter=False)
        )
        if result.rowcount == 1:
            item.next_run_at = new_next
            item.retry_count = 0
            item.dead_letter = False
            claimed.append(item)
    if claimed:
        await db.commit()
    return claimed


async def claim_due_reminders(db: AsyncSession, current: datetime, limit: int = 20) -> list[Reminder]:
    rows = (
        await db.execute(
            select(Reminder)
            .where(Reminder.status == "pending", Reminder.remind_at <= current)
            .order_by(Reminder.remind_at)
            .limit(limit)
        )
    ).scalars().all()
    claimed: list[Reminder] = []
    for item in rows:
        result = await db.execute(
            update(Reminder)
            .where(Reminder.id == item.id, Reminder.status == "pending")
            .values(status="sending")
        )
        if result.rowcount == 1:
            item.status = "sending"
            claimed.append(item)
    if claimed:
        await db.commit()
    return claimed


async def claim_due_todos(db: AsyncSession, current: datetime, limit: int = 20) -> list[Todo]:
    rows = (
        await db.execute(
            select(Todo)
            .where(
                Todo.status != "done",
                Todo.due_notified.is_(False),
                Todo.due_at.is_not(None),
                Todo.due_at <= current,
            )
            .order_by(Todo.due_at)
            .limit(limit)
        )
    ).scalars().all()
    claimed: list[Todo] = []
    for item in rows:
        result = await db.execute(
            update(Todo)
            .where(Todo.id == item.id, Todo.due_notified.is_(False))
            .values(due_notified=True)
        )
        if result.rowcount == 1:
            item.due_notified = True
            claimed.append(item)
    if claimed:
        await db.commit()
    return claimed
