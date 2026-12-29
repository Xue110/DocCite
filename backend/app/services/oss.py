"""阿里云 OSS 对象存储：签名 V1 直传与读取，无需额外 SDK 依赖。

配置来自数据库 SystemSetting（见 services/runtime.py），后台「图片存储」页可维护。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import time
import uuid
from datetime import datetime, timezone
from urllib.parse import quote

import httpx

from app.services.runtime import get_runtime


class OSSError(RuntimeError):
    """OSS 配置缺失或调用失败。"""


def oss_config() -> dict[str, str]:
    runtime = get_runtime()
    return {
        "access_key_id": runtime.oss_access_key_id.strip(),
        "access_key_secret": runtime.oss_access_key_secret.strip(),
        "bucket": runtime.oss_bucket.strip(),
        "endpoint": runtime.oss_endpoint.strip().replace("https://", "").replace("http://", "").rstrip("/"),
        "prefix": (runtime.oss_prefix.strip() or "vision").strip("/"),
        "custom_domain": runtime.oss_custom_domain.strip().rstrip("/"),
    }


def oss_ready() -> bool:
    cfg = oss_config()
    return bool(cfg["access_key_id"] and cfg["access_key_secret"] and cfg["bucket"] and cfg["endpoint"])


def _gmt_now() -> str:
    return datetime.now(timezone.utc).strftime("%a, %d %b %Y %H:%M:%S GMT")


def _authorization(cfg: dict[str, str], verb: str, key: str, content_type: str, date: str) -> str:
    canonical_resource = f"/{cfg['bucket']}/{key}"
    payload = f"{verb}\n\n{content_type}\n{date}\n{canonical_resource}"
    signature = base64.b64encode(
        hmac.new(cfg["access_key_secret"].encode("utf-8"), payload.encode("utf-8"), hashlib.sha1).digest()
    ).decode("ascii")
    return f"OSS {cfg['access_key_id']}:{signature}"


def _object_url(cfg: dict[str, str], key: str, signed: bool = False) -> str:
    encoded = quote(key, safe="/")
    if cfg["custom_domain"]:
        base = cfg["custom_domain"]
        if not base.startswith("http"):
            base = "https://" + base
        return f"{base}/{encoded}"
    return f"https://{cfg['bucket']}.{cfg['endpoint']}/{encoded}"


def _require_config() -> dict[str, str]:
    cfg = oss_config()
    if not oss_ready():
        raise OSSError("对象存储未配置：请在后台「图片存储」填写 AccessKey、Bucket 与 Endpoint")
    return cfg


async def upload_image(content: bytes, filename: str, content_type: str = "") -> dict[str, str]:
    """上传图片到 OSS，返回可直接访问的 URL 与对象 Key。"""
    cfg = _require_config()
    suffix = ""
    if "." in filename:
        suffix = "." + filename.rsplit(".", 1)[-1].lower()[:8]
        if not suffix[1:].isalnum():
            suffix = ""
    key = f"{cfg['prefix']}/{uuid.uuid4().hex}{suffix or '.png'}"
    mime = content_type or _guess_mime(suffix)
    date = _gmt_now()
    headers = {
        "Date": date,
        "Content-Type": mime,
        "Authorization": _authorization(cfg, "PUT", key, mime, date),
    }
    url = _object_url(cfg, key)
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.put(url, content=content, headers=headers)
    if response.status_code >= 400:
        raise OSSError(f"OSS 上传失败（{response.status_code}）：{response.text[:200]}")
    return {"url": _object_url(cfg, key), "key": key, "size": str(len(content))}


async def get_object_bytes(url: str) -> bytes:
    """读取对象内容；自建签名请求，私有 Bucket 也可用。"""
    cfg = _require_config()
    prefix = f"https://{cfg['bucket']}.{cfg['endpoint']}/"
    custom = f"{cfg['custom_domain']}/" if cfg["custom_domain"] else ""
    key = ""
    if url.startswith(prefix):
        key = url[len(prefix):].split("?", 1)[0]
    elif custom and url.startswith(custom):
        key = url[len(custom):].split("?", 1)[0]
    if not key:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.get(url)
        if response.status_code >= 400:
            raise OSSError(f"读取图片失败（{response.status_code}）")
        return response.content
    from urllib.parse import unquote

    key = unquote(key)
    date = _gmt_now()
    headers = {
        "Date": date,
        "Authorization": _authorization(cfg, "GET", key, "", date),
    }
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.get(_object_url(cfg, key), headers=headers)
    if response.status_code >= 400:
        raise OSSError(f"OSS 读取图片失败（{response.status_code}）：{response.text[:200]}")
    return response.content


def _guess_mime(suffix: str) -> str:
    return {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".bmp": "image/bmp",
        ".gif": "image/gif",
    }.get(suffix, "application/octet-stream")


async def test_connection() -> dict[str, object]:
    """写入一个极小的健康检查对象，验证凭证与桶权限。"""
    cfg = _require_config()
    key = f"{cfg['prefix']}/_healthcheck/{uuid.uuid4().hex}.txt"
    date = _gmt_now()
    mime = "text/plain"
    headers = {
        "Date": date,
        "Content-Type": mime,
        "Authorization": _authorization(cfg, "PUT", key, mime, date),
    }
    started = time.perf_counter()
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.put(_object_url(cfg, key), content=b"doccite-oss-healthcheck", headers=headers)
    latency = int((time.perf_counter() - started) * 1000)
    if response.status_code >= 400:
        raise OSSError(f"OSS 连接失败（{response.status_code}）：{response.text[:200]}")
    return {
        "ok": True,
        "bucket": cfg["bucket"],
        "endpoint": cfg["endpoint"],
        "latency_ms": latency,
        "sample_url": _object_url(cfg, key),
    }
