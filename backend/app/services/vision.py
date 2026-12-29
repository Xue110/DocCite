"""视觉识别服务：百度智能云视觉 API / 多模态大模型。

所有配置（引擎、模型、密钥）都来自数据库 SystemSetting，由后台「视觉识别服务」维护；OSS 配置见 oss.py 与后台「图片存储」。
未配置或上游失败时直接报错，不再返回演示数据。
"""
from __future__ import annotations

import base64
import json
import mimetypes
import time
from typing import Any

import httpx

from app.services.llm import complete, list_models, stream_complete, using_mock
from app.services.oss import get_object_bytes, oss_ready
from app.services.runtime import get_runtime

DETECT_TYPES: list[dict[str, str]] = [
    {"id": "1", "code": "ADVANCED_GENERAL", "name": "通用识别", "desc": "通用物体与场景标签"},
    {"id": "4", "code": "LOGO_SEARCH", "name": "Logo 识别", "desc": "品牌标识与位置"},
    {"id": "6", "code": "DISH", "name": "菜品识别", "desc": "菜品名称与热量"},
    {"id": "7", "code": "CAR", "name": "车型识别", "desc": "车辆品牌、年份与颜色"},
    {"id": "8", "code": "ANIMAL", "name": "动物识别", "desc": "动物物种"},
    {"id": "9", "code": "PLANT", "name": "植物识别", "desc": "植物种类"},
    {"id": "10", "code": "INGREDIENT", "name": "果蔬识别", "desc": "果蔬与食材"},
    {"id": "11", "code": "LANDMARK", "name": "地标识别", "desc": "景点与建筑地标"},
]

DETECT_TYPE_MAP = {item["code"]: item for item in DETECT_TYPES}

BAIDU_ENDPOINTS: dict[str, str] = {
    "ADVANCED_GENERAL": "https://aip.baidubce.com/rest/2.0/image-classify/v2/advanced_general",
    "LOGO_SEARCH": "https://aip.baidubce.com/rest/2.0/image-classify/v2/logo",
    "DISH": "https://aip.baidubce.com/rest/2.0/image-classify/v2/dish",
    "CAR": "https://aip.baidubce.com/rest/2.0/image-classify/v2/car",
    "ANIMAL": "https://aip.baidubce.com/rest/2.0/image-classify/v1/animal",
    "PLANT": "https://aip.baidubce.com/rest/2.0/image-classify/v1/plant",
    "INGREDIENT": "https://aip.baidubce.com/rest/2.0/image-classify/v1/ingredient",
    "LANDMARK": "https://aip.baidubce.com/rest/2.0/image-classify/v2/landmark",
}

_BAIDU_TOKEN_CACHE: tuple[str, float, str] | None = None

# 与源项目一致：请求百度返回每个候选的 baike_info（百科摘要、词条链接、配图）。
BAIKE_NUM = "6"
_VISION_MODEL_CACHE: tuple[str, float, bool] | None = None


class VisionError(RuntimeError):
    """视觉服务未就绪或调用失败。"""


def vision_settings() -> dict[str, str]:
    runtime = get_runtime()
    return {
        "engine": (runtime.vision_engine or "auto").strip().lower(),
        "vision_model": runtime.vision_model.strip(),
        "baidu_api_key": runtime.baidu_vision_api_key.strip(),
        "baidu_secret_key": runtime.baidu_vision_secret_key.strip(),
    }


def baidu_ready() -> bool:
    cfg = vision_settings()
    return bool(cfg["baidu_api_key"] and cfg["baidu_secret_key"])


async def vision_model_available() -> bool:
    """探测配置的视觉模型是否在当前账号可用，结果缓存 5 分钟。"""
    global _VISION_MODEL_CACHE
    name = vision_settings()["vision_model"]
    if not name or using_mock():
        return False
    if _VISION_MODEL_CACHE and _VISION_MODEL_CACHE[0] == name and time.time() - _VISION_MODEL_CACHE[1] < 300:
        return _VISION_MODEL_CACHE[2]
    try:
        available = name in await list_models()
    except Exception:  # noqa: BLE001 - 模型列表不可用时按不可用处理
        available = False
    _VISION_MODEL_CACHE = (name, time.time(), available)
    return available


async def resolve_chat_model() -> tuple[str, bool]:
    """返回（问答模型，是否支持图片直读）；无视觉模型时回退到文本模型 + 识别上下文。"""
    cfg = vision_settings()
    if await vision_model_available():
        return cfg["vision_model"], True
    runtime = get_runtime()
    return runtime.llm_model, False


def _resolve_engine(preferred: str, baidu: bool, llm: bool) -> str:
    if preferred == "baidu" and baidu:
        return "baidu"
    if preferred == "llm" and llm:
        return "llm"
    if preferred == "auto":
        if baidu:
            return "baidu"
        if llm:
            return "llm"
    return "unconfigured"


async def vision_capabilities() -> dict[str, Any]:
    cfg = vision_settings()
    baidu = baidu_ready()
    llm = not using_mock() and await vision_model_available()
    engine = _resolve_engine(cfg["engine"], baidu, llm)
    return {
        "types": DETECT_TYPES,
        "engine": cfg["engine"],
        "baidu_ready": baidu,
        "llm_ready": llm,
        "vision_model": cfg["vision_model"],
        "active_engine": engine,
        "chat_vision_ready": llm,
        "oss_ready": oss_ready(),
        "llm_configured": not using_mock(),
    }


async def _baidu_access_token() -> str:
    global _BAIDU_TOKEN_CACHE
    cfg = vision_settings()
    now = time.time()
    if _BAIDU_TOKEN_CACHE and _BAIDU_TOKEN_CACHE[0] == cfg["baidu_api_key"] and _BAIDU_TOKEN_CACHE[1] > now + 120:
        return _BAIDU_TOKEN_CACHE[2]
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.get(
            "https://aip.baidubce.com/oauth/2.0/token",
            params={
                "grant_type": "client_credentials",
                "client_id": cfg["baidu_api_key"],
                "client_secret": cfg["baidu_secret_key"],
            },
        )
    if response.status_code >= 400:
        raise VisionError(f"百度视觉鉴权失败：{response.status_code} {response.text[:200]}")
    data = response.json()
    token = str(data.get("access_token") or "")
    if not token:
        raise VisionError(f"百度视觉未返回 access_token：{data.get('error_description') or data.get('error') or ''}")
    _BAIDU_TOKEN_CACHE = (cfg["baidu_api_key"], now + float(data.get("expires_in") or 2592000) * 0.9, token)
    return token


def _score(value: Any) -> float:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return 0.0
    return max(0.0, min(1.0, num))


def _parse_baidu_result(detect_type: str, data: dict[str, Any]) -> list[dict[str, Any]]:
    raw = data.get("result") or []
    items: list[dict[str, Any]] = []
    if detect_type == "LANDMARK" and isinstance(raw, dict):
        row = {**raw, "name": raw.get("landmark") or raw.get("name") or "未知地标", "score": raw.get("score") if raw.get("score") is not None else 0.9}
        if not row.get("baike_info") and isinstance(data.get("baike_info"), dict):
            row["baike_info"] = data["baike_info"]
        raw = [row]
    if not isinstance(raw, list):
        return []
    for row in raw:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or row.get("keyword") or row.get("landmark") or "").strip()
        if not name:
            continue
        baike = row.get("baike_info") or {}
        extra: dict[str, Any] = {}
        if row.get("calorie") is not None:
            extra["calorie"] = row.get("calorie")
        if row.get("year"):
            extra["year"] = row.get("year")
        if detect_type == "CAR" and data.get("color_result"):
            extra["color"] = data["color_result"]
        location = row.get("location") or (data.get("location_result") if detect_type == "CAR" else None)
        items.append(
            {
                "name": name,
                "score": _score(row.get("score") if row.get("score") is not None else row.get("probability")),
                "root": str(row.get("root") or ""),
                "description": str(baike.get("description") or ""),
                "baike_url": str(baike.get("baike_url") or ""),
                "baike_image": str(baike.get("image_url") or ""),
                "location": location if isinstance(location, dict) else None,
                "extra": extra,
            }
        )
    return items


async def detect_with_baidu(image_bytes: bytes, detect_type: str) -> dict[str, Any]:
    endpoint = BAIDU_ENDPOINTS.get(detect_type)
    if not endpoint:
        raise VisionError(f"不支持的识别类型：{detect_type}")
    token = await _baidu_access_token()
    encoded = base64.b64encode(image_bytes).decode("ascii")
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.post(
            endpoint,
            params={"access_token": token},
            data={"image": encoded, "baike_num": BAIKE_NUM},
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
    if response.status_code >= 400:
        raise VisionError(f"百度视觉接口返回 {response.status_code}：{response.text[:200]}")
    data = response.json()
    if data.get("error_code"):
        raise VisionError(f"百度视觉识别失败：{data.get('error_msg') or data.get('error_code')}")
    return {"items": _parse_baidu_result(detect_type, data), "log_id": str(data.get("log_id") or ""), "engine": "baidu"}


def image_data_uri(image_bytes: bytes, filename: str = "image.png") -> str:
    mime = mimetypes.guess_type(filename)[0] or "image/png"
    return f"data:{mime};base64,{base64.b64encode(image_bytes).decode('ascii')}"


async def detect_with_llm(image_bytes: bytes, detect_type: str, filename: str = "image.png") -> dict[str, Any]:
    cfg = vision_settings()
    if not cfg["vision_model"]:
        raise VisionError("未配置视觉模型，请在后台「视觉识别服务」设置视觉模型")
    meta = DETECT_TYPE_MAP.get(detect_type, DETECT_TYPES[0])
    uri = image_data_uri(image_bytes, filename)
    prompt = (
        f"你是图像识别引擎，请识别图片中属于「{meta['name']}」的内容。"
        "严格只输出 JSON 数组，不要 Markdown 代码块或额外说明，最多 5 条，格式："
        '[{"name":"名称","score":0.0到1.0的置信度","root":"分类","description":"一句简洁说明"}, ...]'
    )
    result = await complete(
        [
            {"role": "system", "content": prompt},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "请识别这张图片并按要求输出 JSON 数组。"},
                    {"type": "image_url", "image_url": {"url": uri}},
                ],
            },
        ],
        model=cfg["vision_model"],
        temperature=0.1,
    )
    raw = str(result.get("content") or "").strip()
    if raw.startswith("```"):
        raw = raw.split("```", 2)[1].lstrip("json").strip()
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise VisionError(f"视觉模型返回内容无法解析：{raw[:120]}") from exc
    if not isinstance(parsed, list):
        raise VisionError("视觉模型未返回识别数组")
    items = []
    for row in parsed[:5]:
        if not isinstance(row, dict) or not row.get("name"):
            continue
        items.append(
            {
                "name": str(row["name"]),
                "score": _score(row.get("score")),
                "root": str(row.get("root") or meta["desc"]),
                "description": str(row.get("description") or ""),
                "baike_url": "",
                "baike_image": "",
                "location": None,
                "extra": {},
            }
        )
    return {
        "items": items,
        "log_id": f"llm-{int(time.time() * 1000)}",
        "engine": "llm",
        "model": result.get("model"),
        # 供路由层记账，不落进识别结果
        "usage": {
            "model": result.get("model") or cfg["vision_model"],
            "prompt_tokens": int(result.get("prompt_tokens") or 0),
            "completion_tokens": int(result.get("completion_tokens") or 0),
            "cost": float(result.get("cost") or 0),
            "latency_ms": int(result.get("latency_ms") or 0),
        },
    }


async def run_detection(image_url: str, detect_type: str) -> dict[str, Any]:
    """按当前配置执行真实识别，任何失败都抛出异常，不产生演示结果。"""
    capabilities = await vision_capabilities()
    engine = capabilities["active_engine"]
    if engine == "unconfigured":
        raise VisionError("真实识别引擎未就绪：请在后台「视觉识别服务」配置百度视觉密钥或可用的视觉模型")
    image_bytes = await get_object_bytes(image_url)
    filename = image_url.rsplit("/", 1)[-1].split("?", 1)[0] or "image.png"
    if engine == "baidu":
        return await detect_with_baidu(image_bytes, detect_type)
    return await detect_with_llm(image_bytes, detect_type, filename)


def summary_from_items(items: list[dict[str, Any]], detect_type: str) -> str:
    meta = DETECT_TYPE_MAP.get(detect_type, DETECT_TYPES[0])
    top = "、".join(f"{item['name']}({item['score'] * 100:.1f}%)" for item in items[:5] if item.get("name"))
    return f"识别类型：{meta['name']}；检测到：{top or '未检测到明确目标'}"


async def image_uri_for_model(image_url: str) -> str:
    """OSS 图片下载后转 data URI，保证多模态模型能读取（兼容私有 Bucket）。"""
    if not image_url:
        return ""
    data = await get_object_bytes(image_url)
    return image_data_uri(data, image_url.rsplit("/", 1)[-1].split("?", 1)[0] or "image.png")


def build_vision_messages(
    question: str,
    recognition_context: str,
    history: list[dict[str, Any]],
    image_data_uri: str = "",
) -> list[dict[str, Any]]:
    system = (
        "你是企业工作台里的视觉问答助手。结合用户提供的图片与识别结果回答问题，"
        "用简洁的 Markdown 表达；只描述能够确认的内容，不编造细节；信息不足时明确说明。"
    )
    if not image_data_uri:
        system += " 当前没有可直接读取的图片像素，请基于下方的识别上下文回答，不要臆测画面细节。"
    messages: list[dict[str, Any]] = [{"role": "system", "content": system}]
    for row in history[-8:]:
        role = row.get("role")
        content = str(row.get("content") or "").strip()
        if role in {"user", "assistant"} and content:
            messages.append({"role": role, "content": content})
    context_line = f"\n\n【识别上下文】\n{recognition_context.strip()}" if recognition_context.strip() else ""
    text = question.strip() + context_line
    if image_data_uri:
        messages.append(
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": text},
                    {"type": "image_url", "image_url": {"url": image_data_uri}},
                ],
            }
        )
    else:
        messages.append({"role": "user", "content": text})
    return messages


async def test_capabilities(scope: str = "all") -> dict[str, Any]:
    """后台连通性测试，按服务域拆分：storage 只测 OSS，vision 只测百度视觉与视觉模型。"""
    result: dict[str, Any] = {}
    if scope in {"all", "storage"}:
        if oss_ready():
            try:
                from app.services.oss import test_connection

                detail = await test_connection()
                result["oss"] = {"ok": True, **detail}
            except Exception as exc:  # noqa: BLE001 - 测试接口需汇总结果
                result["oss"] = {"ok": False, "error": str(exc)[:200]}
        else:
            result["oss"] = {"ok": False, "error": "未配置 OSS AccessKey / Bucket / Endpoint"}
    if scope in {"all", "vision"}:
        if baidu_ready():
            try:
                started = time.perf_counter()
                await _baidu_access_token()
                result["baidu"] = {"ok": True, "latency_ms": int((time.perf_counter() - started) * 1000)}
            except Exception as exc:  # noqa: BLE001
                result["baidu"] = {"ok": False, "error": str(exc)[:200]}
        else:
            result["baidu"] = {"ok": False, "error": "未配置百度视觉 API Key / Secret Key"}
        if vision_settings()["vision_model"] and not using_mock():
            available = await vision_model_available()
            result["vision_model"] = {
                "ok": available,
                "model": vision_settings()["vision_model"],
                "error": "" if available else "当前账号的模型列表中不存在该视觉模型，或模型列表接口不可用",
            }
        else:
            result["vision_model"] = {"ok": False, "error": "未配置视觉模型或 LLM API Key"}
    return result


async def stream_vision_answer(messages: list[dict[str, Any]], model: str):
    if using_mock():
        raise VisionError("LLM 未配置密钥，无法进行真实图文问答，请先在后台「模型与密钥」配置")
    async for event in stream_complete(messages, model=model):
        yield event
