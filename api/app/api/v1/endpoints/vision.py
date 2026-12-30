"""视觉能力路由：OSS 图片上传、8 类真实识别、识别历史。

图文问答已合并进 /api/chat/stream（智能问答），此处只保留识别相关能力。
"""
from __future__ import annotations

import time
import uuid
from datetime import date, datetime, time as dt_time, timedelta

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import UsageLog, User, VisionEvent, VisionRecord
from app.schemas import VisionDetectRequest
from app.core.security import get_current_user
from app.services.documents import UploadTooLargeError, read_upload_limit
from app.services.oss import oss_config, oss_ready, upload_image
from app.services.rbac import has_permission
from app.services.vision import DETECT_TYPE_MAP, run_detection, vision_capabilities

router = APIRouter(prefix="/api/vision", tags=["vision"])

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"}
MAX_IMAGE_BYTES = 10 * 1024 * 1024


async def _require_vision(user: User, db: AsyncSession) -> None:
    if not await has_permission(db, user, "vision.use"):
        raise HTTPException(status_code=403, detail="没有视觉助手权限")


def _validate_image_url(url: str) -> None:
    """只允许本系统 OSS 上的图片，避免把任意地址传给上游读取。"""
    cfg = oss_config()
    bases = [f"https://{cfg['bucket']}.{cfg['endpoint']}/"]
    if cfg["custom_domain"]:
        domain = cfg["custom_domain"] if cfg["custom_domain"].startswith("http") else "https://" + cfg["custom_domain"]
        bases.append(domain.rstrip("/") + "/")
    if not any(url.startswith(base) for base in bases):
        raise HTTPException(status_code=400, detail="图片地址无效，请重新上传图片")


async def _log_event(
    db: AsyncSession,
    user_id: int,
    kind: str,
    status: str,
    latency_ms: int,
    engine: str = "",
    model: str = "",
    detail: str = "",
) -> None:
    db.add(
        VisionEvent(
            user_id=user_id,
            kind=kind,
            engine=engine,
            model=model,
            status=status,
            latency_ms=latency_ms,
            detail=detail[:1000],
        )
    )
    await db.commit()


@router.get("/config")
async def vision_config(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await _require_vision(user, db)
    return await vision_capabilities()


@router.post("/upload")
async def upload_vision_image(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await _require_vision(user, db)
    original = (file.filename or "image.png").rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    ext = "." + original.rsplit(".", 1)[-1].lower() if "." in original else ""
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="仅支持 JPG / PNG / WEBP / BMP / GIF 图片")
    try:
        content = await read_upload_limit(file, MAX_IMAGE_BYTES)
    except UploadTooLargeError as exc:
        raise HTTPException(status_code=413, detail="图片不能超过 10MB") from exc
    if not content:
        raise HTTPException(status_code=400, detail="图片内容为空")
    if not oss_ready():
        await _log_event(db, user.id, "upload", "error", 0, "oss", detail="对象存储未配置")
        raise HTTPException(status_code=400, detail="图片上传服务暂不可用，请联系管理员")

    started = time.perf_counter()
    try:
        uploaded = await upload_image(content, original, file.content_type or "")
    except Exception as exc:  # noqa: BLE001 - 统一记录监测日志
        await _log_event(db, user.id, "upload", "error", int((time.perf_counter() - started) * 1000), "oss", detail=str(exc))
        raise HTTPException(status_code=502, detail="图片上传失败，请稍后重试") from exc
    await _log_event(db, user.id, "upload", "ok", int((time.perf_counter() - started) * 1000), "oss", detail=uploaded["key"])
    return {
        "id": uuid.uuid4().hex,
        "filename": original,
        "url": uploaded["url"],
        "key": uploaded["key"],
        "size": len(content),
    }


@router.post("/detect")
async def detect_image(
    payload: VisionDetectRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await _require_vision(user, db)
    detect_type = payload.detect_type.upper()
    if detect_type not in DETECT_TYPE_MAP:
        raise HTTPException(status_code=400, detail="不支持的识别类型")
    if not oss_ready():
        raise HTTPException(status_code=400, detail="图片识别服务暂不可用，请联系管理员")
    _validate_image_url(payload.image_url)

    started = time.perf_counter()
    capabilities = await vision_capabilities()
    engine = capabilities["active_engine"]
    try:
        detected = await run_detection(payload.image_url, detect_type)
    except Exception as exc:  # noqa: BLE001 - 真实调用失败不降级
        latency = int((time.perf_counter() - started) * 1000)
        await _log_event(db, user.id, "detect", "error", latency, engine, capabilities["vision_model"], str(exc))
        raise HTTPException(status_code=502, detail="图片识别失败，请稍后重试") from exc

    latency_ms = int((time.perf_counter() - started) * 1000)
    usage = detected.pop("usage", None) if isinstance(detected, dict) else None
    if usage:
        db.add(
            UsageLog(
                user_id=user.id,
                kind="vision",
                model=str(usage.get("model") or ""),
                prompt_tokens=int(usage.get("prompt_tokens") or 0),
                completion_tokens=int(usage.get("completion_tokens") or 0),
                cost=float(usage.get("cost") or 0),
                latency_ms=int(usage.get("latency_ms") or latency_ms),
            )
        )
    record = VisionRecord(
        user_id=user.id,
        image_url=payload.image_url,
        filename=payload.image_url.rsplit("/", 1)[-1].split("?", 1)[0],
        detect_type=detect_type,
        engine=detected.get("engine") or engine,
        result=detected,
    )
    db.add(record)
    await _log_event(
        db,
        user.id,
        "detect",
        "ok",
        latency_ms,
        record.engine,
        str(detected.get("model") or capabilities["vision_model"] or ""),
        f"{detect_type} · {len(detected.get('items') or [])} 条结果",
    )
    await db.refresh(record)
    return {
        "id": record.id,
        "image_url": record.image_url,
        "detect_type": detect_type,
        "engine": record.engine,
        "items": detected.get("items") or [],
        "log_id": detected.get("log_id", ""),
        "latency_ms": latency_ms,
        "created_at": record.created_at.isoformat() if record.created_at else "",
    }


def _parse_day(value: str | None, end: bool = False) -> datetime | None:
    text = (value or "").strip()
    if not text:
        return None
    try:
        day = date.fromisoformat(text[:10])
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="日期格式应为 YYYY-MM-DD") from exc
    start = datetime.combine(day, dt_time.min)
    return start + timedelta(days=1) if end else start


def _record_payload(item: VisionRecord) -> dict:
    return {
        "id": item.id,
        "image_url": item.image_url,
        "detect_type": item.detect_type,
        "engine": item.engine,
        "items": (item.result or {}).get("items") or [],
        "created_at": item.created_at.isoformat() if item.created_at else "",
    }


@router.get("/history")
async def vision_history(
    detect_type: str | None = Query(default=None),
    keyword: str | None = Query(default=None),
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
    limit: int = Query(default=30, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    await _require_vision(user, db)
    stmt = select(VisionRecord).where(VisionRecord.user_id == user.id)
    code = (detect_type or "").strip().upper()
    if code:
        if code not in DETECT_TYPE_MAP:
            raise HTTPException(status_code=400, detail="不支持的识别类型")
        stmt = stmt.where(VisionRecord.detect_type == code)
    start_at = _parse_day(start_date)
    end_at = _parse_day(end_date, end=True)
    if start_at and end_at and start_at >= end_at:
        raise HTTPException(status_code=400, detail="开始日期不能晚于结束日期")
    if start_at:
        stmt = stmt.where(VisionRecord.created_at >= start_at)
    if end_at:
        stmt = stmt.where(VisionRecord.created_at < end_at)
    result = await db.execute(stmt.order_by(VisionRecord.id.desc()))
    rows = list(result.scalars())

    needle = (keyword or "").strip().lower()
    if needle:
        def matches(item: VisionRecord) -> bool:
            if needle in (item.filename or "").lower():
                return True
            if needle in DETECT_TYPE_MAP.get(item.detect_type, {}).get("name", "").lower():
                return True
            for row in (item.result or {}).get("items") or []:
                if isinstance(row, dict) and needle in str(row.get("name") or "").lower():
                    return True
            return False

        rows = [item for item in rows if matches(item)]
    return [_record_payload(item) for item in rows[:limit]]


@router.delete("/history/{record_id}")
async def delete_vision_record(
    record_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await _require_vision(user, db)
    record = await db.get(VisionRecord, record_id)
    if record is None or record.user_id != user.id:
        raise HTTPException(status_code=404, detail="记录不存在")
    await db.delete(record)
    await db.commit()
    return {"ok": True}
