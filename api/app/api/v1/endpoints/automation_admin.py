"""后台：周期任务管理 + 中国法定节假日日历维护。"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import Automation, User
from app.core.security import require_permission, user_label_column
from app.services.automations import (
    FREQUENCY_LABELS,
    HOLIDAY_POLICY_LABELS,
    automation_to_dict,
    compute_next_run,
    compute_upcoming,
    normalize_hhmm,
    normalize_weekdays,
    schedule_error,
    schedule_kwargs,
    schedule_options,
)
from app.services.calendar_cn import calendar_status, get_calendar, save_calendar_overrides
from app.services.notify import is_valid_email
from app.services.reminders import beijing_iso, beijing_naive

router = APIRouter(prefix="/api/admin", tags=["admin-automations"])


class AutomationAdminUpdate(BaseModel):
    title: str | None = None
    task: str | None = None
    frequency: str | None = None
    time_of_day: str | None = None
    weekdays: list[int] | str | None = None
    weekday: int | None = None
    day_of_month: int | None = None
    month_of_year: int | None = None
    holiday_policy: str | None = None
    recipients: str | None = None
    enabled: bool | None = None


class CalendarOverridesIn(BaseModel):
    holidays: list[str] = Field(default_factory=list)
    workdays: list[str] = Field(default_factory=list)


class SchedulePreviewIn(BaseModel):
    frequency: str = "daily"
    time_of_day: str = "09:00"
    weekday: int | None = None
    day_of_month: int | None = None
    weekdays: list[int] | str | None = None
    month_of_year: int | None = None
    holiday_policy: str = "ignore"
    count: int = 5


def calendar_overview() -> dict:
    cal = get_calendar()
    today = beijing_naive(datetime.now(timezone.utc)).date()
    upcoming = cal.upcoming(today, 400)
    next_holiday = next((row for row in upcoming["holidays"]), None)
    return {
        "today": today.isoformat(),
        "today_label": cal.describe(today),
        "sources": cal.sources,
        **cal.coverage(),
        "status": calendar_status(today),
        "holiday_groups": upcoming["groups"],
        "makeup_workdays": upcoming["makeup_workdays"],
        "next_holiday": next_holiday,
        "overrides": cal.overrides,
        "frequencies": [{"value": key, "label": label} for key, label in FREQUENCY_LABELS.items()],
        "holiday_policies": [{"value": key, "label": label} for key, label in HOLIDAY_POLICY_LABELS.items()],
    }


@router.get("/automations")
async def list_automations_admin(
    admin: User = Depends(require_permission("admin.ops")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    rows = (await db.execute(select(Automation).order_by(Automation.id.desc()))).scalars().all()
    user_ids = {row.user_id for row in rows}
    emails: dict[int, str] = {}
    if user_ids:
        users = (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars().all()
        emails = {item.id: item.email for item in users}
    return {
        "items": [automation_to_dict(row, emails.get(row.user_id, "")) for row in rows],
        "options": schedule_options(),
        "calendar": calendar_overview(),
    }


@router.post("/automations/preview")
async def preview_schedule(
    payload: SchedulePreviewIn,
    admin: User = Depends(require_permission("admin.ops")),
) -> dict:
    error = schedule_error(
        payload.frequency, normalize_hhmm(payload.time_of_day), payload.weekday, payload.day_of_month,
        weekdays=payload.weekdays, month_of_year=payload.month_of_year, holiday_policy=payload.holiday_policy,
    )
    if error:
        raise HTTPException(status_code=400, detail=error)
    runs = compute_upcoming(
        count=payload.count,
        after=datetime.now(timezone.utc),
        frequency=payload.frequency,
        time_of_day=normalize_hhmm(payload.time_of_day),
        weekday=payload.weekday,
        day_of_month=payload.day_of_month,
        weekdays=payload.weekdays,
        month_of_year=payload.month_of_year,
        holiday_policy=payload.holiday_policy,
    )
    cal = get_calendar()
    return {
        "runs": [{"at": beijing_iso(moment), "text": moment.strftime("%Y-%m-%d %H:%M"), "label": cal.describe(moment.date())} for moment in runs],
    }


@router.patch("/automations/{automation_id}")
async def update_automation_admin(
    automation_id: int,
    payload: AutomationAdminUpdate,
    admin: User = Depends(require_permission("admin.ops")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    item = await db.get(Automation, automation_id)
    if item is None:
        raise HTTPException(status_code=404, detail="周期任务不存在")
    values = payload.model_dump(exclude_unset=True)
    frequency = str(values.get("frequency", item.frequency)).lower()
    time_of_day = normalize_hhmm(values.get("time_of_day", item.time_of_day))
    weekdays = normalize_weekdays(values["weekdays"]) if "weekdays" in values else (item.weekdays or "")
    weekday = values.get("weekday", item.weekday)
    day_of_month = values.get("day_of_month", item.day_of_month)
    month_of_year = values.get("month_of_year", item.month_of_year)
    holiday_policy = str(values.get("holiday_policy", item.holiday_policy or "ignore")).lower()
    error = schedule_error(
        frequency, time_of_day, weekday, day_of_month,
        weekdays=weekdays, month_of_year=month_of_year, holiday_policy=holiday_policy,
    )
    if error:
        raise HTTPException(status_code=400, detail=error)
    if "recipients" in values:
        raw = str(values["recipients"] or "").strip()
        bad = [piece.strip() for piece in raw.replace("，", ",").replace(";", ",").replace("；", ",").split(",")
               if piece.strip() and not is_valid_email(piece.strip())]
        if bad:
            raise HTTPException(status_code=400, detail=f"收件邮箱格式不正确：{bad[0]}")

    for key in ("title", "task", "recipients"):
        if key in values:
            setattr(item, key, str(values[key] or "").strip())
    item.frequency = frequency
    item.time_of_day = time_of_day
    item.weekdays = weekdays if frequency == "weekly" else ""
    item.weekday = (int(weekdays.split(",")[0]) if weekdays else weekday) if frequency == "weekly" else None
    item.day_of_month = day_of_month if frequency in {"monthly", "yearly"} else None
    item.month_of_year = month_of_year if frequency == "yearly" else None
    item.holiday_policy = holiday_policy
    enabled = bool(values.get("enabled", item.enabled))
    item.enabled = enabled
    item.next_run_at = (
        compute_next_run(frequency, time_of_day, item.weekday, item.day_of_month, datetime.now(timezone.utc), **schedule_kwargs(item))
        if enabled else None
    )
    await db.commit()
    await db.refresh(item)
    email = (await db.execute(select(user_label_column()).where(User.id == item.user_id))).scalar_one_or_none() or ""
    return automation_to_dict(item, str(email))


@router.delete("/automations/{automation_id}")
async def delete_automation_admin(
    automation_id: int,
    admin: User = Depends(require_permission("admin.ops")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    item = await db.get(Automation, automation_id)
    if item is None:
        raise HTTPException(status_code=404, detail="周期任务不存在")
    await db.delete(item)
    await db.commit()
    return {"ok": True, "id": automation_id}


@router.get("/calendar")
async def get_calendar_admin(admin: User = Depends(require_permission("admin.ops"))) -> dict:
    return calendar_overview()


@router.put("/calendar")
async def update_calendar_admin(
    payload: CalendarOverridesIn,
    admin: User = Depends(require_permission("admin.ops")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await save_calendar_overrides(db, payload.model_dump())
    return calendar_overview()
