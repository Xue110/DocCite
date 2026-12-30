"""周期自动化任务：按天 / 周 / 月 / 年 / 工作日 / 节假日定时执行任务，把结果发邮件给指定收件人。

时间统一按北京时间、无时区存储（与 reminders 保持一致）。
节假日判断由 app.services.calendar_cn 提供（官方节假日 + 调休上班日 + 后台自定义覆盖）。
"""

from __future__ import annotations

import asyncio
import calendar
import json
import logging
import re
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import db as db_module
from app.models import Automation, Document, UsageLog, User
from app.services.calendar_cn import HolidayCalendar, get_calendar
from app.services.llm import LLMError, complete
from app.services.notify import NotifyError, is_valid_email, send_email
from app.services.reminders import beijing_iso, beijing_now, beijing_naive, format_beijing
from app.services.rag import visible_documents_clause
from app.services.runtime import task_model

logger = logging.getLogger(__name__)

CHECK_INTERVAL_SECONDS = 30
FREQUENCIES = {"daily", "weekly", "monthly", "yearly", "workday", "holiday"}
FREQUENCY_LABELS = {
    "daily": "每天",
    "weekly": "每周",
    "monthly": "每月",
    "yearly": "每年",
    "workday": "每个工作日",
    "holiday": "仅法定节假日",
}
HOLIDAY_POLICIES = {"ignore", "skip_holiday", "shift_workday", "only_holiday"}
HOLIDAY_POLICY_LABELS = {
    "ignore": "不判断节假日",
    "skip_holiday": "跳过法定节假日",
    "shift_workday": "遇周末/节假日顺延到最近工作日",
    "only_holiday": "仅法定节假日执行",
}
WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
MAX_RESULT_CHARS = 500
MAX_CANDIDATE_DAYS = 1600


def parse_hhmm(value: str | None) -> tuple[int, int] | None:
    text = str(value or "").strip().replace("：", ":")
    match = re.match(r"^(\d{1,2}):(\d{2})$", text)
    if not match:
        return None
    hour, minute = int(match.group(1)), int(match.group(2))
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        return None
    return hour, minute


def normalize_hhmm(value: str | None) -> str:
    parsed = parse_hhmm(value)
    if parsed is None:
        return ""
    return f"{parsed[0]:02d}:{parsed[1]:02d}"


def parse_weekdays(raw: str | list | None) -> list[int]:
    """把 "0,1,2" / [0, 1, 2] 归一化成 0-6 的去重升序列表。"""
    if isinstance(raw, str):
        pieces = re.split(r"[,，;；\s]+", raw.strip())
    elif isinstance(raw, (list, tuple, set)):
        pieces = list(raw)
    else:
        pieces = []
    result: list[int] = []
    for piece in pieces:
        try:
            value = int(str(piece).strip())
        except (TypeError, ValueError):
            continue
        if 0 <= value <= 6 and value not in result:
            result.append(value)
    return sorted(result)


def normalize_weekdays(raw: str | list | None) -> str:
    return ",".join(str(item) for item in parse_weekdays(raw))


def schedule_error(
    frequency: str,
    time_of_day: str,
    weekday: int | None,
    day_of_month: int | None,
    *,
    weekdays: str | list | None = None,
    month_of_year: int | None = None,
    holiday_policy: str = "ignore",
) -> str:
    if frequency not in FREQUENCIES:
        return f"频率只能是 {', '.join(sorted(FREQUENCIES))}"
    if parse_hhmm(time_of_day) is None:
        return "执行时间格式不正确，请使用 24 小时制 HH:MM，例如 09:00"
    if holiday_policy not in HOLIDAY_POLICIES:
        return f"节假日策略只能是 {', '.join(sorted(HOLIDAY_POLICIES))}"
    if frequency == "weekly" and not parse_weekdays(weekdays) and (weekday is None or not 0 <= weekday <= 6):
        return "每周任务需要指定星期几：weekdays 传数组如 [0,1,2,3,4]（0=周一 … 6=周日），或 weekday 传单个值"
    if frequency in {"monthly", "yearly"} and (day_of_month is None or not 1 <= day_of_month <= 31):
        return "每月/每年任务需要指定几号执行（1-31）"
    if frequency == "yearly" and (month_of_year is None or not 1 <= month_of_year <= 12):
        return "每年任务需要指定月份 month_of_year（1-12）"
    return ""


def _iter_candidate_dates(
    frequency: str,
    base_date,
    weekday: int | None,
    day_of_month: int | None,
    weekdays: str | list | None,
    month_of_year: int | None,
):
    """按频率生成候选日期（不含节假日过滤）。"""
    if frequency in {"monthly", "yearly"}:
        day = day_of_month or 1
        if frequency == "yearly":
            month = month_of_year or 1
            for year in range(base_date.year, base_date.year + 8):
                last_day = calendar.monthrange(year, month)[1]
                yield date(year, month, min(day, last_day))
        else:
            year, month = base_date.year, base_date.month
            for _ in range(96):
                last_day = calendar.monthrange(year, month)[1]
                yield date(year, month, min(day, last_day))
                month += 1
                if month > 12:
                    month = 1
                    year += 1
        return

    selected = parse_weekdays(weekdays)
    if frequency == "weekly" and not selected and weekday is not None and 0 <= weekday <= 6:
        selected = [weekday]
    for offset in range(MAX_CANDIDATE_DAYS):
        day = base_date + timedelta(days=offset)
        if frequency == "weekly" and day.weekday() not in selected:
            continue
        yield day


def _allowed_date(day, frequency: str, holiday_policy: str, cal: HolidayCalendar):
    """返回 (是否执行, 实际执行日期)；实际执行日期可能因顺延策略改变。"""
    if frequency == "workday":
        return cal.is_workday(day), day
    if frequency == "holiday":
        return cal.is_holiday(day), day
    if holiday_policy == "skip_holiday":
        return not cal.is_holiday(day), day
    if holiday_policy == "only_holiday":
        return cal.is_holiday(day), day
    if holiday_policy == "shift_workday":
        if cal.is_workday(day):
            return True, day
        return True, cal.next_workday(day)
    return True, day


def compute_next_run(
    frequency: str,
    time_of_day: str,
    weekday: int | None,
    day_of_month: int | None,
    after: datetime,
    *,
    weekdays: str | list | None = None,
    month_of_year: int | None = None,
    holiday_policy: str = "ignore",
    cal: HolidayCalendar | None = None,
) -> datetime:
    """计算 after 之后的下一次执行时间（北京时间，无时区）。

    支持 daily / weekly（可多选星期）/ monthly / yearly / workday（跳过节假日与周末、含调休上班日）
    / holiday（仅法定节假日），并可用 holiday_policy 对任意频率做跳过 / 顺延 / 仅节假日处理。
    """
    base = beijing_naive(after) if after.tzinfo is not None else after
    hour, minute = parse_hhmm(time_of_day) or (9, 0)
    calendar_data = cal or get_calendar()

    for candidate_date in _iter_candidate_dates(frequency, base.date(), weekday, day_of_month, weekdays, month_of_year):
        allowed, actual_date = _allowed_date(candidate_date, frequency, holiday_policy, calendar_data)
        if not allowed:
            continue
        candidate = datetime(actual_date.year, actual_date.month, actual_date.day, hour, minute)
        if candidate > base:
            return candidate
    return base + timedelta(days=1)


def compute_upcoming(count: int = 5, after: datetime | None = None, **kwargs) -> list[datetime]:
    """预览未来若干次执行时间（供后台/前端校验周期设置）。"""
    cursor = after or datetime.now(timezone.utc)
    result: list[datetime] = []
    for _ in range(max(1, min(count, 12))):
        cursor = compute_next_run(after=cursor, **kwargs)
        result.append(cursor)
    return result


def describe_schedule(
    frequency: str,
    time_of_day: str,
    weekday: int | None,
    day_of_month: int | None,
    *,
    weekdays: str | list | None = None,
    month_of_year: int | None = None,
    holiday_policy: str = "ignore",
) -> str:
    hhmm = normalize_hhmm(time_of_day) or time_of_day
    if frequency == "daily":
        text = f"每天 {hhmm}"
    elif frequency == "weekly":
        selected = parse_weekdays(weekdays)
        if not selected and weekday is not None and 0 <= weekday <= 6:
            selected = [weekday]
        text = f"每{'、'.join(WEEKDAY_LABELS[item] for item in selected) if selected else '周'} {hhmm}"
    elif frequency == "monthly":
        text = f"每月 {day_of_month or 1} 号 {hhmm}"
    elif frequency == "yearly":
        text = f"每年 {month_of_year or 1} 月 {day_of_month or 1} 日 {hhmm}"
    elif frequency == "workday":
        text = f"每个工作日 {hhmm}（自动跳过周末与法定节假日，调休上班日照常执行）"
    elif frequency == "holiday":
        text = f"仅法定节假日 {hhmm}"
    else:
        text = f"{frequency} {hhmm}"
    if frequency not in {"workday", "holiday"} and holiday_policy != "ignore":
        text += f" · {HOLIDAY_POLICY_LABELS.get(holiday_policy, holiday_policy)}"
    return text


def schedule_kwargs(item) -> dict:
    """从 Automation 记录构造调度参数，供所有调用点复用。"""
    return {
        "weekdays": getattr(item, "weekdays", "") or "",
        "month_of_year": getattr(item, "month_of_year", None),
        "holiday_policy": getattr(item, "holiday_policy", "") or "ignore",
    }


def automation_to_dict(item: Automation, owner_email: str = "") -> dict:
    """统一的周期任务输出（含可读周期描述与北京时间），前后台共用。"""
    options = schedule_kwargs(item)
    return {
        "id": item.id,
        "user_id": item.user_id,
        "owner_email": owner_email,
        "title": item.title,
        "task": item.task,
        "frequency": item.frequency,
        "time_of_day": item.time_of_day,
        "weekday": item.weekday,
        "day_of_month": item.day_of_month,
        "weekdays": item.weekdays or "",
        "month_of_year": item.month_of_year,
        "holiday_policy": item.holiday_policy or "ignore",
        "schedule_text": describe_schedule(item.frequency, item.time_of_day, item.weekday, item.day_of_month, **options),
        "recipients": item.recipients or "",
        "enabled": bool(item.enabled),
        "next_run_at": beijing_iso(item.next_run_at) if item.next_run_at else None,
        "next_run_text": format_beijing(item.next_run_at),
        "last_run_at": beijing_iso(item.last_run_at) if item.last_run_at else None,
        "last_status": item.last_status or "",
        "last_result": item.last_result or "",
        "created_at": beijing_iso(item.created_at) if item.created_at else "",
    }


def schedule_options() -> dict:
    """周期能力选项，供后台配置页与前台说明使用。"""
    return {
        "frequencies": [{"value": key, "label": label} for key, label in FREQUENCY_LABELS.items()],
        "holiday_policies": [{"value": key, "label": label} for key, label in HOLIDAY_POLICY_LABELS.items()],
        "weekday_labels": WEEKDAY_LABELS,
    }


def parse_recipients(raw: str) -> list[str]:
    result: list[str] = []
    for piece in re.split(r"[,，;；\s]+", raw or ""):
        email = piece.strip()
        if email and email not in result:
            result.append(email)
    return result


async def _recent_context(db: AsyncSession, user_id: int, limit: int = 8) -> str:
    """收集用户可见的最近文档，作为自动任务的资料来源。"""
    stmt = (
        select(Document)
        .where(visible_documents_clause(user_id), Document.status == "ready")
        .order_by(Document.id.desc())
        .limit(limit)
    )
    documents = (await db.execute(stmt)).scalars().all()
    lines: list[str] = []
    for doc in documents:
        content = (doc.content or "").strip()
        if not content:
            continue
        snippet = re.sub(r"\s+", " ", content)[:500]
        lines.append(f"- 《{doc.filename}》（分类：{doc.category}）：{snippet}")
    return "\n".join(lines) if lines else "（知识库里暂时没有可用文档）"


def _parse_llm_output(raw: str, fallback_subject: str) -> tuple[str, str]:
    text = (raw or "").strip()
    cleaned = text
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```[a-zA-Z]*\s*", "", cleaned)
        cleaned = re.sub(r"```\s*$", "", cleaned).strip()
    data = None
    try:
        data = json.loads(cleaned)
    except ValueError:
        match = re.search(r"\{[\s\S]*\}", cleaned)
        if match:
            try:
                data = json.loads(match.group(0))
            except ValueError:
                data = None
    if isinstance(data, dict):
        subject = str(data.get("subject") or "").strip() or fallback_subject
        body = str(data.get("body") or "").strip() or cleaned
        return subject[:180], body[:20000]
    return fallback_subject, text[:20000] or "本次任务没有生成内容。"


async def _mark_failure(db: AsyncSession, item: Automation, reason: str) -> None:
    """失败退避重试；超过上限标记死信并告警。"""
    from app.services.scheduler_retry import MAX_RETRIES, alert_dead_letter, next_retry_at

    item.last_status = "failed"
    item.last_result = reason[:MAX_RESULT_CHARS]
    item.retry_count = int(item.retry_count or 0) + 1
    if item.retry_count <= MAX_RETRIES:
        item.last_status = "retrying"
        item.next_run_at = next_retry_at(datetime.now(timezone.utc), item.retry_count)
        item.last_result = f"第 {item.retry_count}/{MAX_RETRIES} 次重试：{reason}"[:MAX_RESULT_CHARS]
    else:
        item.dead_letter = True
        item.last_status = "failed"
        await alert_dead_letter("周期任务", item.title, reason)


async def run_automation(db: AsyncSession, item: Automation) -> None:
    """执行一次已抢占的自动化任务并发送结果。调用方负责提交事务。"""
    now = beijing_naive(datetime.now(timezone.utc))
    user = (await db.execute(select(User).where(User.id == item.user_id))).scalar_one_or_none()
    owner_email = (user.email if user else "").strip()
    recipients = parse_recipients(item.recipients) or ([owner_email] if owner_email else [])

    item.last_run_at = now
    try:
        context = await _recent_context(db, item.user_id)
        system_prompt = (
            "你是 DocCite 的周期任务助手。请根据用户设定的周期任务和提供的知识库资料完成本次任务，"
            "把结果写成一封可直接发送的邮件。只输出 JSON，不要 Markdown 代码块："
            '{"subject": "邮件主题", "body": "邮件正文"}。'
            "正文使用纯文本分点，条理清晰、信息具体；没有资料时如实说明并给出可执行建议。"
        )
        user_prompt = (
            f"任务标题：{item.title}\n"
            f"任务说明：{item.task or item.title}\n"
            f"执行时间：{format_beijing(now)}\n"
            f"知识库资料：\n{context}"
        )
        result = await complete(
            [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.3,
            model=task_model("automation"),
            user_id=item.user_id,
        )
        db.add(
            UsageLog(
                user_id=item.user_id,
                kind="automation",
                model=str(result.get("model") or ""),
                prompt_tokens=int(result.get("prompt_tokens") or 0),
                completion_tokens=int(result.get("completion_tokens") or 0),
                cost=float(result.get("cost") or 0),
                latency_ms=int(result.get("latency_ms") or 0),
            )
        )
        subject, body = _parse_llm_output(str(result.get("content") or ""), item.title)
        if not recipients:
            raise NotifyError("没有可用的收件人邮箱")
        errors: list[str] = []
        sent = 0
        for email in recipients:
            if not is_valid_email(email):
                errors.append(f"{email} 格式不正确")
                continue
            try:
                await send_email(email, subject, body)
                sent += 1
            except NotifyError as exc:
                errors.append(f"{email}：{exc}")
        if sent == 0:
            raise NotifyError("；".join(errors) or "邮件发送失败")
        note = f"已发送给 {sent} 人" + (f"，{len(errors)} 人失败" if errors else "")
        item.last_status = "success"
        item.last_result = f"{subject} · {note}"[:MAX_RESULT_CHARS]
        item.retry_count = 0
        item.dead_letter = False
    except (NotifyError, LLMError) as exc:
        await _mark_failure(db, item, str(exc))
    except Exception as exc:  # noqa: BLE001 - 单条失败不能拖垮调度循环
        await _mark_failure(db, item, f"执行失败：{str(exc)[:200]}")


async def process_due_automations(db: AsyncSession) -> int:
    from app.services.scheduler_lock import claim_due_automations

    current = beijing_naive(datetime.now(timezone.utc))
    rows = await claim_due_automations(db, current)
    for item in rows:
        await run_automation(db, item)
        await db.commit()
    return len(rows)


async def automation_worker(stop_event: asyncio.Event) -> None:
    while not stop_event.is_set():
        try:
            if db_module.SessionLocal is not None:
                async with db_module.SessionLocal() as db:
                    await process_due_automations(db)
        except Exception:  # noqa: BLE001 - 调度器必须持续运行
            logger.exception("处理周期自动化任务时出错")
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=CHECK_INTERVAL_SECONDS)
        except asyncio.TimeoutError:
            continue


def enable_automation(item: Automation, now_aware: datetime | None = None) -> None:
    moment = now_aware or datetime.now(timezone.utc)
    item.enabled = True
    item.next_run_at = compute_next_run(
        item.frequency, item.time_of_day, item.weekday, item.day_of_month, moment, **schedule_kwargs(item)
    )


def beijing_now_dt() -> datetime:
    return beijing_now()
