from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import db as db_module
from app.models import Reminder, Todo, User
from app.services.notify import NotifyError, is_valid_email, send_email, send_webhook, webhook_configured

logger = logging.getLogger(__name__)

BEIJING_TZ = ZoneInfo("Asia/Shanghai")
CHECK_INTERVAL_SECONDS = 10


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def beijing_now() -> datetime:
    return datetime.now(BEIJING_TZ)


def beijing_naive(value: datetime) -> datetime:
    """MySQL DATETIME 不保存时区，统一按北京时间存储无时区时间。"""
    if value.tzinfo is None:
        return value
    return value.astimezone(BEIJING_TZ).replace(tzinfo=None)


def beijing_iso(value: datetime | None) -> str:
    if value is None:
        return ""
    aware = value.replace(tzinfo=BEIJING_TZ) if value.tzinfo is None else value.astimezone(BEIJING_TZ)
    return aware.isoformat()


def format_beijing(moment: datetime | None) -> str:
    if moment is None:
        return ""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=BEIJING_TZ)
    return moment.astimezone(BEIJING_TZ).strftime("%Y-%m-%d %H:%M")


def parse_remind_at(value: str | None) -> datetime | None:
    """解析 ISO 8601 时间；没带时区时按北京时间理解。"""
    text = str(value or "").strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=BEIJING_TZ)
    return moment


def reminder_due_error(moment: datetime | None, now: datetime | None = None) -> str:
    if moment is None:
        return "提醒时间格式不正确，请使用 ISO 8601，例如 2026-12-30T09:00:00+08:00"
    current = now or now_utc()
    if moment <= current - timedelta(minutes=1):
        return "提醒时间必须晚于当前时间"
    return ""


async def _deliver_reminder(item: Reminder) -> tuple[bool, str]:
    """按渠道投递一条提醒，返回（是否至少一个渠道成功, 错误说明）。"""
    channel = (item.channel or "email").lower()
    content = (item.content or "").strip() or item.title
    message = f"提醒：{item.title}\n{content}"
    errors: list[str] = []
    delivered = False
    if channel in {"email", "both"}:
        if not (item.to_email or "").strip():
            errors.append("没有填写收件邮箱")
        else:
            try:
                await send_email(item.to_email, f"提醒：{item.title}", content)
                delivered = True
            except NotifyError as exc:
                errors.append(str(exc))
    if channel in {"webhook", "both"}:
        if not webhook_configured():
            errors.append("群机器人 Webhook 尚未配置")
        else:
            try:
                await send_webhook(message)
                delivered = True
            except NotifyError as exc:
                errors.append(str(exc))
    if channel not in {"email", "webhook", "both"}:
        errors.append("不支持的发送渠道")
    return delivered, "；".join(errors)


async def _mark_reminder_failure(db: AsyncSession, item: Reminder, reason: str) -> None:
    from app.services.scheduler_retry import MAX_RETRIES, alert_dead_letter, next_retry_at

    item.retry_count = int(item.retry_count or 0) + 1
    if item.retry_count <= MAX_RETRIES:
        item.status = "pending"
        item.remind_at = beijing_naive(next_retry_at(datetime.now(timezone.utc), item.retry_count))
        item.error = f"第 {item.retry_count}/{MAX_RETRIES} 次重试：{reason}"[:300]
    else:
        item.status = "failed"
        item.error = reason[:300]
        await alert_dead_letter("定时提醒", item.title, reason)


async def process_due_reminders(db: AsyncSession) -> int:
    """原子抢占并发送到点的提醒（邮件 / 群机器人），失败按退避重试，返回本轮处理数量。"""
    from app.services.scheduler_lock import claim_due_reminders

    current = beijing_naive(datetime.now(timezone.utc))
    rows = await claim_due_reminders(db, current)
    for item in rows:
        try:
            delivered, errors = await _deliver_reminder(item)
            if delivered:
                item.status = "sent"
                item.sent_at = beijing_naive(datetime.now(timezone.utc))
                item.error = errors[:300]
                item.retry_count = 0
            else:
                await _mark_reminder_failure(db, item, errors or "发送失败")
        except Exception as exc:  # noqa: BLE001 - 单条失败不能拖垮调度循环
            await _mark_reminder_failure(db, item, f"发送失败：{str(exc)[:200]}")
        await db.commit()
    return len(rows)


async def process_due_todos(db: AsyncSession) -> int:
    """给到点未完成的待办发送到期提醒（邮件，配置了群机器人时同时推送）。"""
    from app.services.scheduler_lock import claim_due_todos
    from app.services.scheduler_retry import MAX_RETRIES, alert_dead_letter, next_retry_at

    current = beijing_naive(datetime.now(timezone.utc))
    rows = await claim_due_todos(db, current)
    for item in rows:
        try:
            owner = (await db.execute(select(User).where(User.id == item.user_id))).scalar_one_or_none()
            recipient = (item.assignee_email or (owner.email if owner else "") or "").strip()
            due_text = format_beijing(item.due_at)
            title = f"待办到期提醒：{item.title}"
            body = (
                f"待办「{item.title}」已到截止时间（{due_text}）。\n"
                f"负责人：{item.assignee_email or (owner.email if owner else '')}\n请及时处理。"
            )
            errors: list[str] = []
            delivered = False
            if recipient and is_valid_email(recipient):
                try:
                    await send_email(recipient, title, body)
                    delivered = True
                except NotifyError as exc:
                    errors.append(str(exc))
            if webhook_configured():
                try:
                    await send_webhook(f"{title}\n{body}")
                    delivered = True
                except NotifyError as exc:
                    errors.append(str(exc))
            if not delivered and not errors:
                errors.append("没有可用的通知方式（未配置 SMTP 与群机器人）")
            reason = "；".join(errors)[:300]
            item.due_error = reason
            if not delivered:
                item.due_retry_count = int(item.due_retry_count or 0) + 1
                if item.due_retry_count <= MAX_RETRIES:
                    item.due_notified = False
                    item.due_at = beijing_naive(next_retry_at(datetime.now(timezone.utc), item.due_retry_count))
                    item.due_error = f"第 {item.due_retry_count}/{MAX_RETRIES} 次重试：{reason}"[:300]
                else:
                    await alert_dead_letter("待办到期提醒", item.title, reason)
            else:
                item.due_retry_count = 0
        except Exception as exc:  # noqa: BLE001
            reason = f"发送失败：{str(exc)[:200]}"
            item.due_error = reason
            item.due_retry_count = int(item.due_retry_count or 0) + 1
            if item.due_retry_count <= MAX_RETRIES:
                item.due_notified = False
                item.due_at = beijing_naive(next_retry_at(datetime.now(timezone.utc), item.due_retry_count))
            else:
                await alert_dead_letter("待办到期提醒", item.title, reason)
        await db.commit()
    return len(rows)


async def reminder_worker(stop_event: asyncio.Event) -> None:
    """后台轮询到点提醒。应用启动时创建，关闭时取消。"""
    while not stop_event.is_set():
        try:
            if db_module.SessionLocal is not None:
                async with db_module.SessionLocal() as db:
                    await process_due_reminders(db)
                    await process_due_todos(db)
        except Exception:  # noqa: BLE001 - 调度器必须持续运行
            logger.exception("处理定时提醒时出错")
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=CHECK_INTERVAL_SECONDS)
        except asyncio.TimeoutError:
            continue
