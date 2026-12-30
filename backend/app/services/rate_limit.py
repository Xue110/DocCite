"""进程内滑动窗口限流与登录失败锁定。

单实例部署足够；未来多实例可切换到 Redis 共享计数。
"""

from collections import deque
import time

_buckets: dict[str, deque[float]] = {}
_lockouts: dict[str, float] = {}


def _prune(now: float) -> None:
    if len(_buckets) > 5000 or len(_lockouts) > 5000:
        for key in [k for k, v in _lockouts.items() if v <= now]:
            _lockouts.pop(key, None)
        for key in [k for k, q in _buckets.items() if not q or q[-1] <= now - 3600]:
            _buckets.pop(key, None)


def check_rate_limit(scope: str, key: str, limit: int, window_seconds: float) -> bool:
    """返回 True 表示未超限。"""
    now = time.monotonic()
    _prune(now)
    bucket_key = f"{scope}:{key}"
    queue = _buckets.setdefault(bucket_key, deque())
    cutoff = now - window_seconds
    while queue and queue[0] <= cutoff:
        queue.popleft()
    if len(queue) >= limit:
        return False
    queue.append(now)
    return True


def remaining_lockout(email: str, ip: str) -> int:
    """返回登录锁定剩余秒数，0 表示未锁定。"""
    now = time.monotonic()
    _prune(now)
    remaining = 0
    for key in (f"login-email:{email.lower()}", f"login-ip:{ip}"):
        until = _lockouts.get(key, 0)
        if until > now:
            remaining = max(remaining, int(until - now) + 1)
    return remaining


def record_failed_login(
    email: str,
    ip: str,
    *,
    max_attempts: int = 5,
    lockout_seconds: float = 300,
) -> int:
    """记录一次登录失败，返回锁定剩余秒数（未锁定为 0）。"""
    now = time.monotonic()
    _prune(now)
    locked = 0
    for prefix, key in (("login-email", email.lower()), ("login-ip", ip)):
        bucket_key = f"fail:{prefix}:{key}"
        queue = _buckets.setdefault(bucket_key, deque())
        cutoff = now - lockout_seconds
        while queue and queue[0] <= cutoff:
            queue.popleft()
        queue.append(now)
        if len(queue) >= max_attempts:
            _lockouts[f"{prefix}:{key}"] = now + lockout_seconds
            locked = max(locked, int(lockout_seconds))
    return locked


def clear_login_failures(email: str, ip: str) -> None:
    for key in (f"login-email:{email.lower()}", f"login-ip:{ip}"):
        _lockouts.pop(key, None)
        _buckets.pop(f"fail:{key}", None)


def reset_all() -> None:
    """测试用：清空所有计数。"""
    _buckets.clear()
    _lockouts.clear()


check_lockout = remaining_lockout
