"""调度失败退避重试与死信告警。"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta

from app.services.notify import NotifyError, send_webhook, webhook_configured

logger = logging.getLogger(__name__)

MAX_RETRIES = 3


def backoff_seconds(retry_count: int) -> int:
    """指数退避：1 分钟、2 分钟、4 分钟…上限 30 分钟。"""
    return min(60 * (2 ** max(0, retry_count - 1)), 1800)


async def alert_dead_letter(kind: str, title: str, error: str) -> None:
    """达到最大重试次数后向群机器人发死信告警；未配置 Webhook 时仅写日志。"""
    text = f"【DocCite 死信告警】{kind}「{title}」连续失败 {MAX_RETRIES + 1} 次：{error[:240]}"
    logger.error(text)
    if not webhook_configured():
        return
    try:
        await send_webhook(text)
    except NotifyError as exc:
        logger.warning("死信告警推送失败：%s", exc)


def next_retry_at(now: datetime, retry_count: int) -> datetime:
    return now + timedelta(seconds=backoff_seconds(retry_count))
