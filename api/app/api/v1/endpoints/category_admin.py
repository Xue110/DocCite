"""后台分类管理：改名、合并、排序、配色与新建。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import CategoryMeta, User
from app.schemas import CategoryCreate, CategoryItem, CategoryMerge, CategoryUpdate
from app.core.security import require_permission
from app.services.category_service import list_category_rows, normalize_icon, normalize_tone, update_category

router = APIRouter(prefix="/api/admin/categories", tags=["admin-categories"])


@router.get("")
async def admin_categories(
    admin: User = Depends(require_permission("admin.settings")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _ = admin
    rows = await list_category_rows(db)
    return {"categories": [CategoryItem(**row).model_dump() for row in rows]}


@router.post("")
async def create_category(
    payload: CategoryCreate,
    admin: User = Depends(require_permission("admin.settings")),
    db: AsyncSession = Depends(get_db),
) -> CategoryItem:
    _ = admin
    name = payload.name.strip()[:80]
    exists = await db.scalar(select(CategoryMeta.id).where(CategoryMeta.name == name))
    if exists:
        raise HTTPException(status_code=400, detail=f"分类「{name}」已存在")
    row = CategoryMeta(
        name=name,
        origin_name="",
        description=payload.description.strip()[:200] or "自定义分类",
        icon=normalize_icon(payload.icon),
        tone=normalize_tone(payload.tone),
        sort_order=int(payload.sort_order),
        standard=False,
    )
    db.add(row)
    await db.commit()
    return CategoryItem(name=name, description=row.description, icon=row.icon, tone=row.tone, sort_order=row.sort_order, count=0, standard=False)


@router.patch("/{name}")
async def patch_category(
    name: str,
    payload: CategoryUpdate,
    admin: User = Depends(require_permission("admin.settings")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _ = admin
    try:
        return await update_category(
            db,
            name,
            new_name=payload.name,
            description=payload.description,
            icon=payload.icon,
            tone=payload.tone,
            sort_order=payload.sort_order,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/merge")
async def merge_categories(
    payload: CategoryMerge,
    admin: User = Depends(require_permission("admin.settings")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _ = admin
    from app.services.category_service import merge_category

    try:
        return await merge_category(db, payload.source.strip(), payload.target.strip())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{name}")
async def delete_category(
    name: str,
    admin: User = Depends(require_permission("admin.settings")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _ = admin
    from app.services.category_service import delete_category

    try:
        await delete_category(db, name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True}
