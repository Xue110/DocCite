"""视觉能力路由：OSS 图片上传、8 类真实识别、识别历史。

图文问答已合并进 /api/chat/stream（智能问答），此处只保留识别相关能力。
"""
from __future__ import annotations

import time
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import User, VisionEvent, VisionRecord
from app.schemas import VisionDetectRequest
from app.security import get_current_user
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
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="图片内容为空")
    if len(content) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="图片不能超过 10MB")
    if not oss_ready():
        await _log_event(db, user.id, "upload", "error", 0, "oss", detail="对象存储未配置")
        raise HTTPException(status_code=400, detail="对象存储未配置，请在后台「图片存储」填写 OSS 凭证")

    started = time.perf_counter()
    try:
        uploaded = await upload_image(content, original, file.content_type or "")
    except Exception as exc:  # noqa: BLE001 - 统一记录监测日志
        await _log_event(db, user.id, "upload", "error", int((time.perf_counter() - started) * 1000), "oss", detail=str(exc))
        raise HTTPException(status_code=502, detail=f"图片上传到 OSS 失败：{exc}") from exc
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
        raise HTTPException(status_code=400, detail="对象存储未配置，无法读取图片，请先在后台填写 OSS 凭证")
    _validate_image_url(payload.image_url)

    started = time.perf_counter()
    capabilities = await vision_capabilities()
    engine = capabilities["active_engine"]
    try:
        detected = await run_detection(payload.image_url, detect_type)
    except Exception as exc:  # noqa: BLE001 - 真实调用失败不降级
        latency = int((time.perf_counter() - started) * 1000)
        await _log_event(db, user.id, "detect", "error", latency, engine, capabilities["vision_model"], str(exc))
        raise HTTPException(status_code=502, detail=f"识别失败：{exc}") from exc

    latency_ms = int((time.perf_counter() - started) * 1000)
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


@router.get("/history")
async def vision_history(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    await _require_vision(user, db)
    result = await db.execute(
        select(VisionRecord).where(VisionRecord.user_id == user.id).order_by(VisionRecord.id.desc()).limit(30)
    )
    return [
        {
            "id": item.id,
            "image_url": item.image_url,
            "detect_type": item.detect_type,
            "engine": item.engine,
            "items": (item.result or {}).get("items") or [],
            "created_at": item.created_at.isoformat() if item.created_at else "",
        }
        for item in result.scalars()
    ]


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
