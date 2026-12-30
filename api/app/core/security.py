from datetime import datetime, timedelta, timezone
import logging
import os
import re
from pathlib import Path
import secrets

import bcrypt
import hashlib
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db import get_db
from app.models import RefreshToken, User

bearer = HTTPBearer(auto_error=False)

logger = logging.getLogger("doccite.security")
_SECRET_FILE_NAME = "doccite_secret.key"
_WEAK_SECRETS = {
    "dev-only-change-me-please-use-32bytes+",
    "please-change-this",
    "change-me",
    "change-this-secret-key",
    "secret",
}
_cached_secret: str | None = None


def _secret_file_path() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    directory = base / "knowledge-workbench"
    directory.mkdir(parents=True, exist_ok=True)
    return directory / _SECRET_FILE_NAME


def get_secret_key() -> str:
    """取得签名密钥：拒绝源码里的弱默认值，未配置时生成并复用本地随机密钥。"""
    global _cached_secret
    if _cached_secret:
        return _cached_secret
    settings = get_settings()
    candidate = settings.secret_key.strip()
    if len(candidate) >= 32 and candidate.lower() not in _WEAK_SECRETS:
        _cached_secret = candidate
        return candidate
    if settings.require_secret_key:
        raise RuntimeError("已启用严格密钥模式：必须通过环境变量 SECRET_KEY 配置至少 32 字节的随机密钥")
    path = _secret_file_path()
    if path.exists():
        stored = path.read_text(encoding="utf-8").strip()
        if len(stored) >= 32 and stored.lower() not in _WEAK_SECRETS:
            _cached_secret = stored
            return stored
    generated = secrets.token_urlsafe(48)
    path.write_text(generated, encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    logger.warning("未配置安全 SECRET_KEY，已生成本地随机密钥并保存至 %s", path)
    _cached_secret = generated
    return generated


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))


def create_access_token(user_id: int) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=settings.access_token_expire_minutes)
    return jwt.encode(
        {"sub": str(user_id), "type": "access", "iat": now, "exp": expire},
        get_secret_key(),
        algorithm="HS256",
    )


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="请先登录")
    try:
        payload = jwt.decode(creds.credentials, get_secret_key(), algorithms=["HS256"])
        if payload.get("type") != "access":
            raise ValueError("不是访问令牌")
        user_id = int(payload["sub"])
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录已失效") from exc

    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户不存在")
    if user.status != "active":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号已停用")
    return user


async def get_optional_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
) -> User | None:
    """可选登录态：未带令牌或令牌无效返回 None，不抛 401。"""
    if creds is None:
        return None
    try:
        payload = jwt.decode(creds.credentials, get_secret_key(), algorithms=["HS256"])
        if payload.get("type") != "access":
            return None
        user_id = int(payload["sub"])
    except Exception:
        return None
    user = await db.get(User, user_id)
    if user is None or user.status != "active":
        return None
    return user


async def get_current_admin(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> User:
    from app.services.rbac import has_any_admin_permission

    if not await has_any_admin_permission(db, user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="需要后台权限")
    return user


def require_any_permission(*codes: str):
    async def _checker(
        user: User = Depends(get_current_user),
        db: AsyncSession = Depends(get_db),
    ) -> User:
        from app.services.rbac import has_permission

        for code in codes:
            if await has_permission(db, user, code):
                return user
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"缺少权限：{' / '.join(codes)}")

    return _checker


def require_permission(code: str):
    async def _checker(
        user: User = Depends(get_current_user),
        db: AsyncSession = Depends(get_db),
    ) -> User:
        from app.services.rbac import has_permission

        if not await has_permission(db, user, code):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"缺少权限：{code}")
        return user

    return _checker


async def get_user_by_email(db: AsyncSession, email: str) -> User | None:
    result = await db.execute(select(User).where(User.email == email.lower()))
    return result.scalar_one_or_none()


async def get_user_by_phone(db: AsyncSession, phone: str) -> User | None:
    result = await db.execute(select(User).where(User.phone == phone))
    return result.scalar_one_or_none()


async def get_user_by_username(db: AsyncSession, username: str) -> User | None:
    result = await db.execute(select(User).where(User.username == username))
    return result.scalar_one_or_none()


_PHONE_RE = re.compile(r"^1[3-9]\d{9}$")


def user_display_name(user: User | None) -> str:
    """统一展示名：用户名优先，其次邮箱、手机号。"""
    if user is None:
        return ""
    return (user.username or user.email or user.phone or f"用户{user.id}").strip()


def user_label_column():
    """SQL 层的展示名表达式，供后台列表在手机号账号没有邮箱时兜底。"""
    from sqlalchemy import func

    return func.coalesce(User.username, User.email, User.phone)


async def get_user_by_identifier(db: AsyncSession, identifier: str) -> User | None:
    """按邮箱 / 手机号 / 用户名查找用户。"""
    text = (identifier or "").strip()
    if not text:
        return None
    if "@" in text:
        return await get_user_by_email(db, text)
    if _PHONE_RE.match(text):
        return await get_user_by_phone(db, text)
    return await get_user_by_username(db, text)


REFRESH_TOKEN_TTL_DAYS = 14


def _hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


async def issue_token_pair(db: AsyncSession, user_id: int, user_agent: str = "") -> dict[str, str]:
    """签发短期 access token 与一次性 refresh token（数据库仅存哈希）。"""
    raw_refresh = secrets.token_urlsafe(48)
    db.add(
        RefreshToken(
            user_id=user_id,
            token_hash=_hash_token(raw_refresh),
            user_agent=(user_agent or "")[:120],
            expires_at=datetime.now(timezone.utc) + timedelta(days=REFRESH_TOKEN_TTL_DAYS),
        )
    )
    await db.commit()
    return {"access_token": create_access_token(user_id), "refresh_token": raw_refresh}


async def rotate_refresh_token(
    db: AsyncSession, raw_token: str, user_agent: str = ""
) -> tuple[User, dict[str, str]]:
    """轮换 refresh token；检测到重用（已吊销令牌再次使用）时吊销该用户全部令牌。"""
    token_hash = _hash_token(raw_token)
    result = await db.execute(
        select(RefreshToken).where(RefreshToken.token_hash == token_hash).with_for_update()
    )
    row = result.scalar_one_or_none()
    now = datetime.now(timezone.utc)
    if row is None:
        raise HTTPException(status_code=401, detail="登录已失效，请重新登录")
    expires = row.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    if row.revoked_at is not None or expires < now:
        await revoke_all_user_refresh_tokens(db, row.user_id)
        raise HTTPException(status_code=401, detail="登录状态异常，请重新登录")
    user = await db.get(User, row.user_id)
    if user is None or user.status != "active":
        raise HTTPException(status_code=401, detail="账号不可用")
    row.revoked_at = now
    await db.flush()
    pair = await issue_token_pair(db, user.id, user_agent)
    return user, pair


async def revoke_refresh_token(db: AsyncSession, raw_token: str) -> None:
    if not raw_token:
        return
    row = (
        await db.execute(
            select(RefreshToken).where(RefreshToken.token_hash == _hash_token(raw_token)).with_for_update()
        )
    ).scalar_one_or_none()
    if row is not None and row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        await db.commit()


async def revoke_all_user_refresh_tokens(db: AsyncSession, user_id: int) -> None:
    await db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=datetime.now(timezone.utc))
    )
    await db.commit()
