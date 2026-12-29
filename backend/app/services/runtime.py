import json
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import SystemSetting

DEFAULT_PROMPT = "你是 DocCite 里的对话助手，回答简洁、可执行。请使用 Markdown 组织回答。"


@dataclass
class RuntimeConfig:
    llm_api_key: str
    llm_base_url: str
    llm_model: str
    llm_timeout_seconds: float
    llm_input_price_per_million: float
    llm_output_price_per_million: float
    rag_top_k: int
    rag_min_score: float
    agent_max_steps: int
    system_prompt: str
    site_name: str
    llm_models: list[str] = field(default_factory=list)
    llm_model_catalog: list[dict] = field(default_factory=list)
    vision_engine: str = "auto"
    vision_model: str = ""
    baidu_vision_api_key: str = ""
    baidu_vision_secret_key: str = ""
    oss_access_key_id: str = ""
    oss_access_key_secret: str = ""
    oss_bucket: str = ""
    oss_endpoint: str = "oss-cn-shanghai.aliyuncs.com"
    oss_prefix: str = "vision"
    oss_custom_domain: str = ""


_runtime: RuntimeConfig | None = None


def _from_env() -> RuntimeConfig:
    settings = get_settings()
    return RuntimeConfig(
        llm_api_key=settings.llm_api_key,
        llm_base_url=settings.llm_base_url,
        llm_model=settings.llm_model,
        llm_models=[settings.llm_model] if settings.llm_model else [],
        llm_model_catalog=normalize_catalog("", [settings.llm_model] if settings.llm_model else [], settings.llm_model, settings.llm_base_url),
        llm_timeout_seconds=settings.llm_timeout_seconds,
        llm_input_price_per_million=settings.llm_input_price_per_million,
        llm_output_price_per_million=settings.llm_output_price_per_million,
        rag_top_k=settings.rag_top_k,
        rag_min_score=settings.rag_min_score,
        agent_max_steps=settings.agent_max_steps,
        system_prompt=DEFAULT_PROMPT,
        site_name=settings.app_name,
        vision_engine=settings.vision_engine,
        vision_model=settings.vision_model,
        baidu_vision_api_key=settings.baidu_vision_api_key,
        baidu_vision_secret_key=settings.baidu_vision_secret_key,
        oss_access_key_id=settings.oss_access_key_id,
        oss_access_key_secret=settings.oss_access_key_secret,
        oss_bucket=settings.oss_bucket,
        oss_endpoint=settings.oss_endpoint,
        oss_prefix=settings.oss_prefix,
        oss_custom_domain=settings.oss_custom_domain,
    )


def get_runtime() -> RuntimeConfig:
    return _runtime or _from_env()


def mask_secret(value: str) -> str:
    text = value.strip()
    if not text:
        return ""
    if len(text) <= 8:
        return "********"
    return f"{'*' * 8}{text[-4:]}"


def _pick(values: dict[str, str], key: str, fallback: str) -> str:
    if key in values:
        return values[key]
    return fallback


def normalize_catalog(raw: str, models: list[str], default: str, base_url: str) -> list[dict]:
    entries: list[dict] = []
    seen: set[str] = set()
    text = (raw or "").strip()
    data = None
    if text:
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            data = None
    if isinstance(data, list):
        for item in data:
            if isinstance(item, str):
                model_id = item.strip()
                entry = {
                    "id": model_id,
                    "name": model_id,
                    "source": "cloud",
                    "base_url": base_url,
                    "enabled": model_id in models or not models,
                }
            elif isinstance(item, dict):
                model_id = str(item.get("id") or item.get("name") or "").strip()
                source = str(item.get("source") or "custom").strip()
                if source not in {"cloud", "local", "custom"}:
                    source = "custom"
                entry = {
                    "id": model_id,
                    "name": str(item.get("name") or model_id).strip() or model_id,
                    "source": source,
                    "base_url": str(item.get("base_url") or "").strip(),
                    "enabled": bool(item.get("enabled", model_id in models)),
                }
            else:
                continue
            if not model_id or model_id in seen:
                continue
            seen.add(model_id)
            entries.append(entry)
    for model_id in models:
        if model_id and model_id not in seen:
            entries.append({
                "id": model_id,
                "name": model_id,
                "source": "cloud",
                "base_url": base_url,
                "enabled": True,
            })
            seen.add(model_id)
    if default and default not in seen:
        entries.insert(0, {
            "id": default,
            "name": default,
            "source": "cloud",
            "base_url": base_url,
            "enabled": True,
        })
        seen.add(default)
    for entry in entries:
        if entry["id"] == default:
            entry["enabled"] = True
    return entries


def enabled_model_ids(catalog: list[dict], default: str) -> list[str]:
    ids = [str(item.get("id") or "").strip() for item in catalog if item.get("enabled") and str(item.get("id") or "").strip()]
    if default and default not in ids:
        ids.insert(0, default)
    return ids


def parse_models(raw: str, default: str) -> list[str]:
    items: list[str] = []
    text = (raw or "").strip()
    if text:
        try:
            data = json.loads(text)
            if isinstance(data, list):
                items = [str(item).strip() for item in data if str(item).strip()]
        except json.JSONDecodeError:
            items = [item.strip() for item in text.split(",") if item.strip()]
    if default and default not in items:
        items.insert(0, default)
    return items or ([default] if default else [])


def resolve_model(requested: str | None = None) -> str:
    runtime = get_runtime()
    allowed = runtime.llm_models or ([runtime.llm_model] if runtime.llm_model else [])
    if requested and requested in allowed:
        return requested
    return runtime.llm_model


def apply_runtime(values: dict[str, str]) -> RuntimeConfig:
    global _runtime
    base = _from_env()
    model_name = _pick(values, "llm_model", base.llm_model) or base.llm_model
    base_url = _pick(values, "llm_base_url", base.llm_base_url) or base.llm_base_url
    catalog = normalize_catalog(
        _pick(values, "llm_model_catalog", ""),
        parse_models(_pick(values, "llm_models", ""), model_name),
        model_name,
        base_url,
    )
    _runtime = RuntimeConfig(
        llm_api_key=_pick(values, "llm_api_key", base.llm_api_key),
        llm_base_url=base_url,
        llm_model=model_name,
        llm_models=enabled_model_ids(catalog, model_name),
        llm_model_catalog=catalog,
        llm_timeout_seconds=float(values.get("llm_timeout_seconds") or base.llm_timeout_seconds),
        llm_input_price_per_million=float(values.get("llm_input_price_per_million") or base.llm_input_price_per_million),
        llm_output_price_per_million=float(values.get("llm_output_price_per_million") or base.llm_output_price_per_million),
        rag_top_k=int(float(values.get("rag_top_k") or base.rag_top_k)),
        rag_min_score=float(values.get("rag_min_score") or base.rag_min_score),
        agent_max_steps=int(float(values.get("agent_max_steps") or base.agent_max_steps)),
        system_prompt=values.get("system_prompt") or base.system_prompt,
        site_name=values.get("site_name") or base.site_name,
        vision_engine=_pick(values, "vision_engine", base.vision_engine) or "auto",
        vision_model=_pick(values, "vision_model", base.vision_model),
        baidu_vision_api_key=_pick(values, "baidu_vision_api_key", base.baidu_vision_api_key),
        baidu_vision_secret_key=_pick(values, "baidu_vision_secret_key", base.baidu_vision_secret_key),
        oss_access_key_id=_pick(values, "oss_access_key_id", base.oss_access_key_id),
        oss_access_key_secret=_pick(values, "oss_access_key_secret", base.oss_access_key_secret),
        oss_bucket=_pick(values, "oss_bucket", base.oss_bucket),
        oss_endpoint=_pick(values, "oss_endpoint", base.oss_endpoint) or base.oss_endpoint,
        oss_prefix=_pick(values, "oss_prefix", base.oss_prefix) or "vision",
        oss_custom_domain=_pick(values, "oss_custom_domain", base.oss_custom_domain),
    )
    return _runtime


async def load_runtime(db: AsyncSession) -> RuntimeConfig:
    result = await db.execute(select(SystemSetting))
    values = {item.key: item.value for item in result.scalars()}
    base = _from_env()
    bootstrap = {
        "llm_api_key": base.llm_api_key,
        "llm_base_url": base.llm_base_url,
        "llm_model": base.llm_model,
    }
    dirty = False
    for key, fallback in bootstrap.items():
        if key not in values and str(fallback).strip():
            db.add(SystemSetting(key=key, value=str(fallback)))
            values[key] = str(fallback)
            dirty = True
    if dirty:
        await db.commit()
    return apply_runtime(values)


async def save_settings(db: AsyncSession, payload: dict[str, str]) -> RuntimeConfig:
    current = get_runtime()
    merged = {
        "llm_api_key": current.llm_api_key,
        "llm_base_url": current.llm_base_url,
        "llm_model": current.llm_model,
        "llm_models": json.dumps(current.llm_models, ensure_ascii=False),
        "llm_model_catalog": json.dumps(current.llm_model_catalog, ensure_ascii=False),
        "llm_timeout_seconds": str(current.llm_timeout_seconds),
        "llm_input_price_per_million": str(current.llm_input_price_per_million),
        "llm_output_price_per_million": str(current.llm_output_price_per_million),
        "rag_top_k": str(current.rag_top_k),
        "rag_min_score": str(current.rag_min_score),
        "agent_max_steps": str(current.agent_max_steps),
        "system_prompt": current.system_prompt,
        "site_name": current.site_name,
        "vision_engine": current.vision_engine,
        "vision_model": current.vision_model,
        "baidu_vision_api_key": current.baidu_vision_api_key,
        "baidu_vision_secret_key": current.baidu_vision_secret_key,
        "oss_access_key_id": current.oss_access_key_id,
        "oss_access_key_secret": current.oss_access_key_secret,
        "oss_bucket": current.oss_bucket,
        "oss_endpoint": current.oss_endpoint,
        "oss_prefix": current.oss_prefix,
        "oss_custom_domain": current.oss_custom_domain,
    }
    SECRET_KEYS = {
        "llm_api_key",
        "baidu_vision_api_key",
        "baidu_vision_secret_key",
        "oss_access_key_id",
        "oss_access_key_secret",
    }
    CONTROL_KEYS = {"clear_api_key", "clear_vision_keys", "clear_storage_keys"}
    for key, value in payload.items():
        if key in CONTROL_KEYS:
            continue
        if key in SECRET_KEYS and value.strip() == "":
            continue
        merged[key] = value
    if "llm_model_catalog" in payload:
        catalog = normalize_catalog(payload["llm_model_catalog"], [], merged.get("llm_model") or current.llm_model, merged.get("llm_base_url") or current.llm_base_url)
        merged["llm_model_catalog"] = json.dumps(catalog, ensure_ascii=False)
        merged["llm_models"] = json.dumps(enabled_model_ids(catalog, merged.get("llm_model") or current.llm_model), ensure_ascii=False)
    if payload.get("clear_api_key") == "true":
        merged["llm_api_key"] = ""
    if payload.get("clear_vision_keys") == "true":
        merged["baidu_vision_api_key"] = ""
        merged["baidu_vision_secret_key"] = ""
    if payload.get("clear_storage_keys") == "true":
        merged["oss_access_key_id"] = ""
        merged["oss_access_key_secret"] = ""
    for key, value in merged.items():
        row = await db.get(SystemSetting, key)
        if row is None:
            db.add(SystemSetting(key=key, value=value))
        else:
            row.value = value
    await db.commit()
    return apply_runtime(merged)


def public_settings() -> dict:
    runtime = get_runtime()
    return {
        "llm_api_key_masked": mask_secret(runtime.llm_api_key),
        "llm_configured": bool(runtime.llm_api_key.strip()),
        "llm_base_url": runtime.llm_base_url,
        "llm_model": runtime.llm_model,
        "llm_models": runtime.llm_models,
        "llm_model_catalog": runtime.llm_model_catalog,
        "llm_timeout_seconds": runtime.llm_timeout_seconds,
        "llm_input_price_per_million": runtime.llm_input_price_per_million,
        "llm_output_price_per_million": runtime.llm_output_price_per_million,
        "rag_top_k": runtime.rag_top_k,
        "rag_min_score": runtime.rag_min_score,
        "agent_max_steps": runtime.agent_max_steps,
        "system_prompt": runtime.system_prompt,
        "site_name": runtime.site_name,
        "mock_llm": not runtime.llm_api_key.strip(),
        "vision_engine": runtime.vision_engine,
        "vision_model": runtime.vision_model,
        "baidu_vision_api_key_masked": mask_secret(runtime.baidu_vision_api_key),
        "baidu_vision_secret_key_masked": mask_secret(runtime.baidu_vision_secret_key),
        "baidu_vision_configured": bool(runtime.baidu_vision_api_key.strip() and runtime.baidu_vision_secret_key.strip()),
        "oss_access_key_id_masked": mask_secret(runtime.oss_access_key_id),
        "oss_access_key_secret_masked": mask_secret(runtime.oss_access_key_secret),
        "oss_bucket": runtime.oss_bucket,
        "oss_endpoint": runtime.oss_endpoint,
        "oss_prefix": runtime.oss_prefix,
        "oss_custom_domain": runtime.oss_custom_domain,
        "oss_configured": bool(
            runtime.oss_access_key_id.strip()
            and runtime.oss_access_key_secret.strip()
            and runtime.oss_bucket.strip()
            and runtime.oss_endpoint.strip()
        ),
    }
