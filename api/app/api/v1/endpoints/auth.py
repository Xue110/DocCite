import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import AuthTicket, SmsCode, User
from app.schemas import (
    ChangePasswordIn,
    LogoutIn,
    PhoneLoginIn,
    PhoneRegisterIn,
    RefreshIn,
    SmsSendIn,
    SsoExchangeIn,
    TokenOut,
    UserCreate,
    UserOut,
)
from app.core.security import (
    get_current_user,
    get_optional_user,
    get_user_by_email,
    get_user_by_identifier,
    get_user_by_phone,
    get_user_by_username,
    hash_password,
    issue_token_pair,
    revoke_all_user_refresh_tokens,
    revoke_refresh_token,
    rotate_refresh_token,
    verify_password,
)
from app.db.seed import seed_user_handbook
from app.services import sms
import logging
from app.services.rate_limit import (
    check_lockout,
    check_rate_limit,
    clear_login_failures,
    record_failed_login,
)
from app.services.rbac import ensure_user_role, get_user_role_codes, list_user_permissions
from app.services.runtime import get_runtime

logger = logging.getLogger("doccite.auth")
router = APIRouter(prefix="/api/auth", tags=["auth"])

PHONE_LABEL = "手机号"


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _user_agent(request: Request) -> str:
    return (request.headers.get("user-agent") or "")[:120]


def _to_user_out(user: User, permissions: list[str], roles: list[str]) -> UserOut:
    return UserOut(
        id=user.id,
        email=user.email,
        username=user.username,
        phone=user.phone,
        role=user.role,
        roles=roles,
        status=user.status,
        permissions=permissions,
    )


def _normalize_username(username: str) -> str:
    return username.strip()


async def _verify_scene_code(db: AsyncSession, phone: str, scene: str, code: str) -> None:
    ok, message = await sms.verify_sms_code(db, phone, scene, code)
    if not ok:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)


@router.post("/register", response_model=TokenOut)
async def register(
    payload: UserCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> TokenOut:
    if not get_runtime().allow_registration:
        raise HTTPException(status_code=403, detail="管理员已关闭自助注册，请联系管理员开通账号")
    ip = _client_ip(request)
    if not check_rate_limit("register", ip, 10, 3600):
        raise HTTPException(status_code=429, detail="注册过于频繁，请稍后再试")
    email = payload.email.lower()
    if await get_user_by_email(db, email):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="这个邮箱已经注册")
    user = User(email=email, password_hash=hash_password(payload.password), role="user", status="active")
    db.add(user)
    await db.flush()
    await ensure_user_role(db, user, "user")
    await seed_user_handbook(db, user.id)
    pair = await issue_token_pair(db, user.id, _user_agent(request))
    return TokenOut(**pair)


@router.post("/sms/send")
async def send_sms_code(
    payload: SmsSendIn,
    request: Request,
    user: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """发送手机号验证码：scene = register（注册）/ login（登录）/ change_password（修改密码）。"""
    ip = _client_ip(request)
    phone = payload.phone.strip()
    scene = payload.scene
    if not check_rate_limit("sms-send-ip", ip, 20, 600):
        raise HTTPException(status_code=429, detail="获取验证码过于频繁，请稍后再试")
    if not check_rate_limit(f"sms-send-{scene}-ip", ip, 10, 3600):
        raise HTTPException(status_code=429, detail="该操作获取验证码过于频繁，请稍后再试")

    if scene == "register":
        if not get_runtime().allow_registration:
            raise HTTPException(status_code=403, detail="管理员已关闭自助注册，请联系管理员开通账号")
        if await get_user_by_phone(db, phone):
            raise HTTPException(status_code=409, detail="该手机号已注册，请直接登录")
    elif scene == "login":
        if await get_user_by_phone(db, phone) is None:
            raise HTTPException(status_code=404, detail="该手机号尚未注册，请先注册")
    elif scene == "change_password":
        if user is None:
            raise HTTPException(status_code=401, detail="请先登录后再修改密码")
        if not user.phone:
            raise HTTPException(status_code=400, detail="当前账号未绑定手机号，请使用原密码修改")
        if user.phone != phone:
            raise HTTPException(status_code=403, detail="只能向当前账号绑定的手机号发送验证码")

    wait = await sms.recent_send_seconds(db, phone)
    if wait > 0:
        raise HTTPException(
            status_code=429,
            detail=f"发送过于频繁，请 {wait} 秒后再试",
            headers={"Retry-After": str(wait)},
        )
    since = sms._utcnow() - timedelta(hours=24)
    count = (
        await db.execute(select(func.count(SmsCode.id)).where(SmsCode.phone == phone, SmsCode.created_at >= since))
    ).scalar_one()
    if count >= 10:
        raise HTTPException(status_code=429, detail="该手机号今日获取验证码次数过多，请明天再试")

    try:
        result = await sms.issue_sms_code(db, phone, scene, ip)
    except sms.SmsError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **result, "message": "验证码已发送，请注意查收"}


@router.post("/phone/register", response_model=TokenOut)
async def register_with_phone(
    payload: PhoneRegisterIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> TokenOut:
    """手机号 + 验证码 + 用户名 + 密码注册。"""
    if not get_runtime().allow_registration:
        raise HTTPException(status_code=403, detail="管理员已关闭自助注册，请联系管理员开通账号")
    ip = _client_ip(request)
    if not check_rate_limit("register", ip, 10, 3600):
        raise HTTPException(status_code=429, detail="注册过于频繁，请稍后再试")
    phone = payload.phone.strip()
    username = _normalize_username(payload.username)
    if await get_user_by_phone(db, phone):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="该手机号已经注册，请直接登录")
    if await get_user_by_username(db, username):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="这个用户名已被使用，换一个试试")
    await _verify_scene_code(db, phone, "register", payload.code)
    user = User(
        email=None,
        phone=phone,
        username=username,
        password_hash=hash_password(payload.password),
        role="user",
        status="active",
    )
    db.add(user)
    await db.flush()
    await ensure_user_role(db, user, "user")
    await seed_user_handbook(db, user.id)
    pair = await issue_token_pair(db, user.id, _user_agent(request))
    logger.info("新用户通过手机号注册：id=%s phone=%s username=%s", user.id, phone, username)
    return TokenOut(**pair)


@router.post("/phone/login", response_model=TokenOut)
async def login_with_phone(
    payload: PhoneLoginIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> TokenOut:
    """手机号 + 验证码登录。"""
    ip = _client_ip(request)
    if not check_rate_limit("phone-login", ip, 30, 60):
        raise HTTPException(status_code=429, detail="请求过于频繁，请稍后再试")
    phone = payload.phone.strip()
    user = await get_user_by_phone(db, phone)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="该手机号尚未注册，请先注册")
    ok, message = await sms.verify_sms_code(db, phone, "login", payload.code)
    if not ok:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)
    if user.status != "active":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号已停用")
    pair = await issue_token_pair(db, user.id, _user_agent(request))
    return TokenOut(**pair)


@router.post("/login", response_model=TokenOut)
async def login(
    payload: dict,  # 兼容旧版 {email, password} 与新版 {identifier, password}
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> TokenOut:
    data = payload or {}
    identifier = str(data.get("identifier") or data.get("email") or "").strip()
    password = str(data.get("password") or "")
    ip = _client_ip(request)
    if not identifier or not password:
        raise HTTPException(status_code=422, detail="请输入账号和密码")
    if not check_rate_limit("login", ip, 30, 60):
        raise HTTPException(status_code=429, detail="请求过于频繁，请稍后再试")
    lock_key = identifier.lower()
    locked = check_lockout(lock_key, ip)
    if locked:
        raise HTTPException(
            status_code=429,
            detail=f"登录失败次数过多，请 {locked} 秒后再试",
            headers={"Retry-After": str(locked)},
        )
    user = await get_user_by_identifier(db, identifier)
    if user is None or not verify_password(password, user.password_hash):
        locked = record_failed_login(lock_key, ip)
        if locked:
            raise HTTPException(
                status_code=429,
                detail=f"登录失败次数过多，请 {locked} 秒后再试",
                headers={"Retry-After": str(locked)},
            )
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="账号或密码不正确")
    if user.status != "active":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号已停用")
    clear_login_failures(lock_key, ip)
    pair = await issue_token_pair(db, user.id, _user_agent(request))
    return TokenOut(**pair)


@router.post("/refresh", response_model=TokenOut)
async def refresh(
    payload: RefreshIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> TokenOut:
    ip = _client_ip(request)
    if not check_rate_limit("refresh", ip, 60, 60):
        raise HTTPException(status_code=429, detail="刷新登录态过于频繁")
    _, pair = await rotate_refresh_token(db, payload.refresh_token, _user_agent(request))
    return TokenOut(**pair)


@router.post("/logout")
async def logout(
    payload: LogoutIn,
    db: AsyncSession = Depends(get_db),
) -> dict:
    await revoke_refresh_token(db, payload.refresh_token)
    return {"ok": True}


@router.post("/change-password", response_model=TokenOut)
async def change_password(
    payload: ChangePasswordIn,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> TokenOut:
    if not check_rate_limit("change-password", str(user.id), 5, 60):
        raise HTTPException(status_code=429, detail="修改密码过于频繁，请稍后再试")
    if payload.old_password and payload.old_password == payload.new_password:
        raise HTTPException(status_code=400, detail="新密码不能与原密码相同")
    if user.phone:
        # 已绑定手机号：必须通过绑定手机号的短信验证码；若同时填写原密码也会校验
        if not payload.sms_code.strip():
            raise HTTPException(status_code=400, detail="请输入绑定手机号收到的短信验证码")
        if payload.old_password and not verify_password(payload.old_password, user.password_hash):
            raise HTTPException(status_code=400, detail="原密码不正确")
        ok, message = await sms.verify_sms_code(db, user.phone, "change_password", payload.sms_code)
        if not ok:
            raise HTTPException(status_code=400, detail=message)
    else:
        # 未绑定手机号的历史账号：沿用原密码校验
        if not payload.old_password:
            raise HTTPException(status_code=400, detail="请输入原密码")
        if not verify_password(payload.old_password, user.password_hash):
            raise HTTPException(status_code=400, detail="原密码不正确")
    if payload.old_password and payload.old_password == payload.new_password:
        raise HTTPException(status_code=400, detail="新密码不能与原密码相同")
    user.password_hash = hash_password(payload.new_password)
    await revoke_all_user_refresh_tokens(db, user.id)
    pair = await issue_token_pair(db, user.id, _user_agent(request))
    return TokenOut(**pair)


@router.post("/profile")
async def update_profile(
    payload: dict,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """修改个人信息：用户名（2-30 位字母/数字/下划线/中文）与邮箱（可留空）。"""
    import re

    raw = str(payload.get("username") if payload.get("username") is not None else (user.username or "")).strip()
    if not re.match(r"^[\w\u4e00-\u9fa5.-]{2,30}$", raw):
        raise HTTPException(status_code=400, detail="用户名需为 2-30 位中英文、数字、下划线或短横线")
    existing = await get_user_by_username(db, raw)
    if existing is not None and existing.id != user.id:
        raise HTTPException(status_code=409, detail="这个用户名已被使用")

    email_value: str | None = user.email
    if "email" in payload:
        email_raw = str(payload.get("email") or "").strip().lower()
        if email_raw:
            if len(email_raw) > 254 or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email_raw):
                raise HTTPException(status_code=400, detail="请输入正确的邮箱地址")
            other = await get_user_by_email(db, email_raw)
            if other is not None and other.id != user.id:
                raise HTTPException(status_code=409, detail="这个邮箱已被其他账号使用")
            email_value = email_raw
        else:
            email_value = None

    user.username = raw
    user.email = email_value
    await db.commit()
    return {"ok": True, "username": raw, "email": email_value}


SSO_TICKET_TTL_SECONDS = 60


def _hash_ticket(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _as_utc(value: datetime) -> datetime:
    """数据库取出的时间可能不带时区（MySQL / PostgreSQL 行为不同），统一按 UTC 处理。"""
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


@router.post("/sso/ticket")
async def create_sso_ticket(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """签发一次性跨端登录票据：前台与后台是不同域名，切换角色时用票据交接登录态。"""
    ip = _client_ip(request)
    if not check_rate_limit("sso-ticket", str(user.id), 20, 60):
        raise HTTPException(status_code=429, detail="切换身份过于频繁，请稍后再试")
    raw = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    # 顺手清理过期超过一天的旧票据，避免表无限增长
    stale = select(AuthTicket).where(AuthTicket.expires_at < now - timedelta(days=1))
    for item in (await db.execute(stale)).scalars().all():
        await db.delete(item)
    db.add(
        AuthTicket(
            user_id=user.id,
            ticket_hash=_hash_ticket(raw),
            client_ip=ip,
            expires_at=now + timedelta(seconds=SSO_TICKET_TTL_SECONDS),
        )
    )
    await db.commit()
    return {"code": raw, "expires_in": SSO_TICKET_TTL_SECONDS}


@router.post("/sso/exchange", response_model=TokenOut)
async def exchange_sso_ticket(
    payload: SsoExchangeIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> TokenOut:
    """用一次性票据换取登录态：票据 60 秒内有效、只能使用一次。"""
    ip = _client_ip(request)
    if not check_rate_limit("sso-exchange", ip, 30, 60):
        raise HTTPException(status_code=429, detail="登录态交接过于频繁，请稍后再试")
    ticket = (
        await db.execute(
            select(AuthTicket).where(
                AuthTicket.ticket_hash == _hash_ticket(payload.code.strip()),
                AuthTicket.used.is_(False),
            )
        )
    ).scalar_one_or_none()
    if ticket is None:
        raise HTTPException(status_code=400, detail="切换票据无效或已使用，请重新登录后再切换")
    if _as_utc(ticket.expires_at) < datetime.now(timezone.utc):
        ticket.used = True
        await db.commit()
        raise HTTPException(status_code=400, detail="切换票据已过期，请重新登录后再切换")
    user = await db.get(User, ticket.user_id)
    if user is None or user.status != "active":
        raise HTTPException(status_code=403, detail="账号不存在或已停用")
    ticket.used = True
    await db.commit()
    pair = await issue_token_pair(db, user.id, _user_agent(request))
    return TokenOut(**pair)


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> UserOut:
    return _to_user_out(user, await list_user_permissions(db, user), await get_user_role_codes(db, user))
