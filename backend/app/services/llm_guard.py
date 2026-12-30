"""LLM 调用防护：熔断、瞬态错误退避重试与用户月度预算上限。"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone

import httpx
from sqlalchemy import func, select

from app import db as db_module
from app.models import UsageLog
from app.services.llm import LLMError
from app.services.runtime import get_runtime

logger = logging.getLogger(__name__)

RETRYABLE_STATUS = {429, 500, 502, 503, 504}
RETRY_BASE_DELAY = 0.5
FAILURE_THRESHOLD = 5
COOLDOWN_SECONDS = 30


class BudgetExceededError(LLMError):
    def __init__(self, message: str):
        super().__init__(message, 403)


class LLMCircuitBreaker:
    """连续失败达到阈值后短暂熔断，避免雪崩式重复请求上游。"""

    def __init__(self) -> None:
        self.failures = 0
        self.opened_until = 0.0

    def check(self) -> None:
        if self.opened_until > time.monotonic():
            remaining = int(self.opened_until - time.monotonic()) + 1
            raise LLMError(f"模型服务暂时不可用，已触发熔断，请 {remaining} 秒后重试", 503)

    def record_success(self) -> None:
        self.failures = 0
        self.opened_until = 0.0

    def record_failure(self) -> None:
        self.failures += 1
        if self.failures >= FAILURE_THRESHOLD:
            self.opened_until = time.monotonic() + COOLDOWN_SECONDS
            logger.warning("LLM 连续失败 %s 次，熔断 %s 秒", self.failures, COOLDOWN_SECONDS)


breaker = LLMCircuitBreaker()


async def retry_transient(fn, *, max_retries: int | None = None) -> httpx.Response:
    """只对超时/429/5xx 做有限退避重试；业务错误立即抛出。"""
    retries = max_retries if max_retries is not None else max(0, get_runtime().llm_retry_max)
    last_exc: Exception | None = None
    for attempt in range(retries + 1):
        try:
            response = await fn()
            if response.status_code in RETRYABLE_STATUS and attempt < retries:
                await asyncio.sleep(RETRY_BASE_DELAY * (2 ** attempt))
                continue
            return response
        except (httpx.TimeoutException, httpx.ConnectError) as exc:
            last_exc = exc
            if attempt >= retries:
                raise
            await asyncio.sleep(RETRY_BASE_DELAY * (2 ** attempt))
    raise LLMError(f"模型请求失败：{last_exc}") from last_exc


async def check_user_budget(user_id: int | None) -> None:
    """按用户当月已记账费用检查月度预算；预算为 0 表示不限制。"""
    budget = float(get_runtime().monthly_budget_yuan or 0)
    if budget <= 0 or user_id is None or db_module.SessionLocal is None:
        return
    now = datetime.now(timezone.utc)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    async with db_module.SessionLocal() as db:
        used = await db.scalar(
            select(func.coalesce(func.sum(UsageLog.cost), 0.0)).where(
                UsageLog.user_id == user_id, UsageLog.created_at >= month_start
            )
        )
    used = float(used or 0)
    if used >= budget:
        raise BudgetExceededError(f"本月费用已达预算上限 ¥{budget:.2f}（已用 ¥{used:.2f}），请联系管理员调整预算")
