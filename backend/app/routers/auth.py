from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import User
from app.schemas import ChangePasswordIn, LogoutIn, RefreshIn, TokenOut, UserCreate, UserOut
from app.security import (
    get_current_user,
    get_user_by_email,
    hash_password,
    issue_token_pair,
    revoke_all_user_refresh_tokens,
    revoke_refresh_token,
    rotate_refresh_token,
    verify_password,
)
from app.seed import seed_user_handbook
from app.services.rate_limit import (
    check_lockout,
    check_rate_limit,
    clear_login_failures,
    record_failed_login,
)
from app.services.rbac import list_user_permissions
from app.services.runtime import get_runtime

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _user_agent(request: Request) -> str:
    return (request.headers.get("user-agent") or "")[:120]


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
    await seed_user_handbook(db, user.id)
    pair = await issue_token_pair(db, user.id, _user_agent(request))
    return TokenOut(**pair)


@router.post("/login", response_model=TokenOut)
async def login(
    payload: UserCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> TokenOut:
    ip = _client_ip(request)
    email = payload.email.lower()
    if not check_rate_limit("login", ip, 30, 60):
        raise HTTPException(status_code=429, detail="请求过于频繁，请稍后再试")
    locked = check_lockout(email, ip)
    if locked:
        raise HTTPException(
            status_code=429,
            detail=f"登录失败次数过多，请 {locked} 秒后再试",
            headers={"Retry-After": str(locked)},
        )
    user = await get_user_by_email(db, email)
    if user is None or not verify_password(payload.password, user.password_hash):
        locked = record_failed_login(email, ip)
        if locked:
            raise HTTPException(
                status_code=429,
                detail=f"登录失败次数过多，请 {locked} 秒后再试",
                headers={"Retry-After": str(locked)},
            )
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="邮箱或密码不正确")
    if user.status != "active":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号已停用")
    clear_login_failures(email, ip)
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
    if not verify_password(payload.old_password, user.password_hash):
        raise HTTPException(status_code=400, detail="原密码不正确")
    if payload.old_password == payload.new_password:
        raise HTTPException(status_code=400, detail="新密码不能与原密码相同")
    user.password_hash = hash_password(payload.new_password)
    await revoke_all_user_refresh_tokens(db, user.id)
    pair = await issue_token_pair(db, user.id, _user_agent(request))
    return TokenOut(**pair)


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> UserOut:
    return UserOut(
        id=user.id,
        email=user.email,
        role=user.role,
        status=user.status,
        permissions=await list_user_permissions(db, user),
    )
