from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import User
from app.schemas import TokenOut, UserCreate, UserOut
from app.security import create_access_token, get_current_user, get_user_by_email, hash_password, verify_password
from app.seed import seed_user_handbook
from app.services.rbac import list_user_permissions

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register", response_model=TokenOut)
async def register(payload: UserCreate, db: AsyncSession = Depends(get_db)) -> TokenOut:
    email = payload.email.lower()
    if await get_user_by_email(db, email):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="这个邮箱已经注册")
    user = User(email=email, password_hash=hash_password(payload.password), role="user", status="active")
    db.add(user)
    await db.flush()
    await seed_user_handbook(db, user.id)
    await db.commit()
    await db.refresh(user)
    return TokenOut(access_token=create_access_token(user.id))


@router.post("/login", response_model=TokenOut)
async def login(payload: UserCreate, db: AsyncSession = Depends(get_db)) -> TokenOut:
    user = await get_user_by_email(db, payload.email.lower())
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="邮箱或密码不正确")
    if user.status != "active":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号已停用")
    return TokenOut(access_token=create_access_token(user.id))


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> UserOut:
    return UserOut(
        id=user.id,
        email=user.email,
        role=user.role,
        status=user.status,
        permissions=await list_user_permissions(db, user),
    )
