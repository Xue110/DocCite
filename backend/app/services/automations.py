"""周期自动化任务：按天 / 周 / 月定时执行任务，把结果发邮件给指定收件人。

时间统一按北京时间、无时区存储（与 reminders 保持一致）。
"""

from __future__ import annotations

import asyncio
import calendar
import json
import logging
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import db as db_module
from app.models import Automation, Document, UsageLog, User
from app.services.llm import LLMError, complete
from app.services.notify import NotifyError, is_valid_email, send_email
from app.services.reminders import beijing_now, beijing_naive, format_beijing
from app.services.rag import visible_documents_clause
from app.services.runtime import task_model

logger = logging.getLogger(__name__)

CHECK_INTERVAL_SECONDS = 30
FREQUENCIES = {"daily", "weekly", "monthly"}
WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
MAX_RESULT_CHARS = 500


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


def schedule_error(frequency: str, time_of_day: str, weekday: int | None, day_of_month: int | None) -> str:
    if frequency not in FREQUENCIES:
        return "频率只能是 daily（每天）、weekly（每周）或 monthly（每月）"
    if parse_hhmm(time_of_day) is None:
        return "执行时间格式不正确，请使用 24 小时制 HH:MM，例如 09:00"
    if frequency == "weekly" and (weekday is None or not 0 <= weekday <= 6):
        return "每周任务需要指定星期几：0 表示周一 … 6 表示周日"
    if frequency == "monthly" and (day_of_month is None or not 1 <= day_of_month <= 31):
        return "每月任务需要指定几号执行（1-31）"
    return ""


def compute_next_run(
    frequency: str,
    time_of_day: str,
    weekday: int | None,
    day_of_month: int | None,
    after: datetime,
) -> datetime:
    """计算 after 之后的下一次执行时间（北京时间，无时区）。"""
    base = beijing_naive(after) if after.tzinfo is not None else after
    parsed = parse_hhmm(time_of_day) or (9, 0)
    hour, minute = parsed

    if frequency == "weekly" and weekday is not None:
        delta = (weekday - base.weekday()) % 7
        candidate = (base + timedelta(days=delta)).replace(hour=hour, minute=minute, second=0, microsecond=0)
        if candidate <= base:
            candidate += timedelta(days=7)
        return candidate

    if frequency == "monthly":
        day = day_of_month or 1
        year, month = base.year, base.month
        for _ in range(24):
            last_day = calendar.monthrange(year, month)[1]
            candidate = datetime(year, month, min(day, last_day), hour, minute)
            if candidate > base:
                return candidate
            month += 1
            if month > 12:
                month = 1
                year += 1
        return base + timedelta(days=30)

    candidate = base.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if candidate <= base:
        candidate += timedelta(days=1)
    return candidate


def describe_schedule(frequency: str, time_of_day: str, weekday: int | None, day_of_month: int | None) -> str:
    hhmm = normalize_hhmm(time_of_day) or time_of_day
    if frequency == "daily":
        return f"每天 {hhmm}"
    if frequency == "weekly":
        return f"每{WEEKDAY_LABELS[weekday] if weekday is not None and 0 <= weekday <= 6 else '周'} {hhmm}"
    if frequency == "monthly":
        return f"每月 {day_of_month or 1} 号 {hhmm}"
    return f"{frequency} {hhmm}"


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


async def run_automation(db: AsyncSession, item: Automation) -> None:
    """执行一次自动化任务并发送结果。调用方负责提交事务。"""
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
    except (NotifyError, LLMError) as exc:
        item.last_status = "failed"
        item.last_result = str(exc)[:MAX_RESULT_CHARS]
    except Exception as exc:  # noqa: BLE001 - 单条失败不能拖垮调度循环
        item.last_status = "failed"
        item.last_result = f"执行失败：{str(exc)[:200]}"
    finally:
        moment = datetime.now(timezone.utc)
        item.next_run_at = compute_next_run(item.frequency, item.time_of_day, item.weekday, item.day_of_month, moment)


async def process_due_automations(db: AsyncSession) -> int:
    current = beijing_naive(datetime.now(timezone.utc))
    rows = (
        await db.execute(
            select(Automation)
            .where(Automation.enabled.is_(True), Automation.next_run_at.is_not(None), Automation.next_run_at <= current)
            .order_by(Automation.next_run_at)
            .limit(10)
        )
    ).scalars().all()
    if not rows:
        return 0
    # 先把下次执行时间往后推，避免执行耗时期间被下一轮重复触发
    for item in rows:
        item.next_run_at = compute_next_run(
            item.frequency, item.time_of_day, item.weekday, item.day_of_month, datetime.now(timezone.utc)
        )
    await db.commit()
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
    item.next_run_at = compute_next_run(item.frequency, item.time_of_day, item.weekday, item.day_of_month, moment)


def beijing_now_dt() -> datetime:
    return beijing_now()
