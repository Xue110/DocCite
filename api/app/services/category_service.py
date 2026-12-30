"""分类目录服务：标准分类 + 后台元数据覆盖、改名、合并与排序。"""

from __future__ import annotations

from collections import Counter

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CategoryMeta, Document
from app.services.document_catalog import CATEGORIES

TONES = {"indigo", "violet", "blue", "teal", "amber", "rose", "cyan", "orange", "slate", "green"}
ICONS = {
    "book", "shield", "code", "clipboard", "calendar", "graduation", "users",
    "trending", "scale", "help", "folder", "file", "star",
}
DEFAULT_CATEGORY = "个人资料"


def normalize_tone(value: str) -> str:
    return value if value in TONES else "slate"


def normalize_icon(value: str) -> str:
    return value if value in ICONS else "folder"


async def category_counts(db: AsyncSession, user_id: int | None = None) -> Counter:
    stmt = select(Document.category, func.count(Document.id)).group_by(Document.category)
    if user_id is not None:
        from app.services.rag import visible_documents_clause

        stmt = stmt.where(visible_documents_clause(user_id))
    rows = (await db.execute(stmt)).all()
    return Counter({str(name or "未分类"): int(count) for name, count in rows})


async def list_category_rows(db: AsyncSession, user_id: int | None = None) -> list[dict]:
    counts = await category_counts(db, user_id)
    metas = {row.name: row for row in (await db.execute(select(CategoryMeta))).scalars().all()}
    renamed_origins = {row.origin_name for row in metas.values() if row.origin_name}
    rows: dict[str, dict] = {}

    for idx, item in enumerate(CATEGORIES):
        if item["name"] in renamed_origins:
            continue
        rows[item["name"]] = {
            "name": item["name"],
            "description": item["description"],
            "icon": item["icon"],
            "tone": item["tone"],
            "sort_order": idx,
            "standard": True,
            "count": counts.get(item["name"], 0),
        }

    for name, meta in metas.items():
        rows[name] = {
            "name": meta.name,
            "description": meta.description,
            "icon": meta.icon,
            "tone": meta.tone,
            "sort_order": meta.sort_order,
            "standard": bool(meta.standard or meta.origin_name),
            "count": counts.get(meta.name, 0),
        }

    for name, count in counts.items():
        if name not in rows:
            rows[name] = {
                "name": name,
                "description": "自定义分类",
                "icon": "folder",
                "tone": "slate",
                "sort_order": 100,
                "standard": False,
                "count": count,
            }
    if DEFAULT_CATEGORY not in rows:
        rows[DEFAULT_CATEGORY] = {
            "name": DEFAULT_CATEGORY,
            "description": "个人上传资料的默认分类",
            "icon": "folder",
            "tone": "slate",
            "sort_order": 99,
            "standard": False,
            "count": 0,
        }
    return sorted(rows.values(), key=lambda item: (item["sort_order"], item["name"]))


async def ensure_category(db: AsyncSession, name: str) -> None:
    """上传时若分类尚无元数据则自动登记，保证后台可见。"""
    clean = (name or "").strip()[:80] or DEFAULT_CATEGORY
    exists = await db.scalar(select(CategoryMeta.id).where(CategoryMeta.name == clean))
    if exists:
        return
    origin = "" if any(item["name"] == clean for item in CATEGORIES) else ""
    db.add(
        CategoryMeta(
            name=clean,
            origin_name=origin,
            description="自定义分类",
            icon="folder",
            tone="slate",
            sort_order=100,
            standard=bool(origin),
        )
    )
    await db.commit()


async def update_category(
    db: AsyncSession,
    name: str,
    *,
    new_name: str | None = None,
    description: str | None = None,
    icon: str | None = None,
    tone: str | None = None,
    sort_order: int | None = None,
) -> dict:
    target = (new_name or name).strip()[:80]
    if not target:
        raise ValueError("分类名称不能为空")
    existing = await db.scalar(select(CategoryMeta).where(CategoryMeta.name == name))
    if existing is None:
        origin = next((item for item in CATEGORIES if item["name"] == name), None)
        existing = CategoryMeta(
            name=name,
            origin_name="" if origin else "",
            description=origin["description"] if origin else "自定义分类",
            icon=origin["icon"] if origin else "folder",
            tone=origin["tone"] if origin else "slate",
            sort_order=CATEGORIES.index(origin) if origin else 100,
            standard=bool(origin),
        )
        db.add(existing)
        await db.flush()
    if target != name:
        conflict = await db.scalar(select(CategoryMeta.id).where(CategoryMeta.name == target))
        if conflict:
            raise ValueError(f"分类「{target}」已存在")
        await db.execute(update(Document).where(Document.category == name).values(category=target))
        existing.name = target
        if not existing.origin_name:
            existing.origin_name = name
    if description is not None:
        existing.description = description.strip()[:200]
    if icon is not None:
        existing.icon = normalize_icon(icon)
    if tone is not None:
        existing.tone = normalize_tone(tone)
    if sort_order is not None:
        existing.sort_order = int(sort_order)
    await db.commit()
    return {"name": existing.name, "description": existing.description, "icon": existing.icon, "tone": existing.tone, "sort_order": existing.sort_order}


async def merge_category(db: AsyncSession, source: str, target: str) -> dict:
    if source == target:
        raise ValueError("源分类与目标分类不能相同")
    rows = await list_category_rows(db)
    names = {row["name"] for row in rows}
    if source not in names or target not in names:
        raise ValueError("源分类或目标分类不存在")
    result = await db.execute(update(Document).where(Document.category == source).values(category=target))
    meta = await db.scalar(select(CategoryMeta).where(CategoryMeta.name == source))
    if meta is not None:
        await db.delete(meta)
    await db.commit()
    return {"moved": int(result.rowcount or 0), "source": source, "target": target}


async def delete_category(db: AsyncSession, name: str) -> None:
    counts = await category_counts(db)
    if counts.get(name, 0) > 0:
        raise ValueError("该分类下仍有文档，请先移动或合并后再删除")
    meta = await db.scalar(select(CategoryMeta).where(CategoryMeta.name == name))
    if meta is not None:
        await db.delete(meta)
        await db.commit()
