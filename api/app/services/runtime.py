import json
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import SystemSetting

DEFAULT_PROMPT = "你是 DocCite 里的对话助手，回答简洁、可执行。请使用 Markdown 组织回答。"

# 可按任务路由到便宜模型的任务类型（配置在后台「模型与密钥」里勾选）
ECONOMY_TASK_LABELS: dict[str, str] = {
    "extract": "结构化抽取",
    "eval": "效果评测",
    "automation": "周期任务",
    "rag": "知识问答",
    "chat": "智能问答",
    "agent": "智能助手",
}
DEFAULT_ECONOMY_TASKS = ["extract", "eval", "automation"]


@dataclass
class RuntimeConfig:
    llm_api_key: str
    llm_base_url: str
    llm_model: str
    llm_timeout_seconds: float
    llm_input_price_per_million: float
    llm_output_price_per_million: float
    llm_cached_input_price_per_million: float
    rag_top_k: int
    rag_min_score: float
    agent_max_steps: int
    system_prompt: str
    site_name: str
    allow_registration: bool = False
    llm_cheap_model: str = ""
    llm_cheap_input_price_per_million: float = 1.0
    llm_cheap_output_price_per_million: float = 2.0
    llm_economy_tasks: list[str] = field(default_factory=list)
    rag_hybrid_alpha: float = 0.65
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
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_security: str = "ssl"
    webhook_url: str = ""
    embedding_provider: str = "local"
    embedding_model: str = ""
    embedding_base_url: str = ""
    monthly_budget_yuan: float = 0.0
    llm_retry_max: int = 2
    config_version: int = 0


_runtime: RuntimeConfig | None = None
_config_version: int = 0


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
        llm_cached_input_price_per_million=settings.llm_cached_input_price_per_million,
        llm_cheap_model="",
        llm_cheap_input_price_per_million=1.0,
        llm_cheap_output_price_per_million=2.0,
        llm_economy_tasks=list(DEFAULT_ECONOMY_TASKS),
        rag_hybrid_alpha=0.65,
        rag_top_k=settings.rag_top_k,
        rag_min_score=settings.rag_min_score,
        agent_max_steps=settings.agent_max_steps,
        system_prompt=DEFAULT_PROMPT,
        site_name=settings.app_name,
        allow_registration=settings.allow_registration,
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
        smtp_host=settings.smtp_host,
        smtp_port=settings.smtp_port,
        smtp_username=settings.smtp_username,
        smtp_password=settings.smtp_password,
        smtp_from=settings.smtp_from,
        smtp_security=settings.smtp_security,
        webhook_url=settings.webhook_url,
        embedding_provider=settings.embedding_provider,
        embedding_model=settings.embedding_model,
        embedding_base_url=settings.embedding_base_url,
        monthly_budget_yuan=settings.monthly_budget_yuan,
        llm_retry_max=settings.llm_retry_max,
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
                    "input_price_per_million": item.get("input_price_per_million"),
                    "cached_input_price_per_million": item.get("cached_input_price_per_million"),
                    "output_price_per_million": item.get("output_price_per_million"),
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


def parse_task_list(raw: str | None, fallback: list[str]) -> list[str]:
    if raw is None:
        return list(fallback)
    text = str(raw).strip()
    if not text:
        return []
    try:
        data = json.loads(text)
        if isinstance(data, list):
            return [str(item).strip() for item in data if str(item).strip() in ECONOMY_TASK_LABELS]
    except json.JSONDecodeError:
        pass
    return [item.strip() for item in text.split(",") if item.strip() in ECONOMY_TASK_LABELS]


def resolve_model(requested: str | None = None) -> str:
    runtime = get_runtime()
    allowed = runtime.llm_models or ([runtime.llm_model] if runtime.llm_model else [])
    if requested and requested in allowed:
        return requested
    return runtime.llm_model


def task_model(task: str, requested: str | None = None) -> str:
    """按任务类型选模型：显式指定的优先；配置了便宜模型且该任务属于省钱任务时用便宜模型。"""
    runtime = get_runtime()
    allowed = runtime.llm_models or ([runtime.llm_model] if runtime.llm_model else [])
    if requested and requested in allowed:
        return requested
    cheap = (runtime.llm_cheap_model or "").strip()
    if cheap and task in runtime.llm_economy_tasks and cheap != runtime.llm_model:
        if not allowed or cheap in allowed:
            return cheap
    return runtime.llm_model


def is_cheap_model(model: str | None) -> bool:
    runtime = get_runtime()
    cheap = (runtime.llm_cheap_model or "").strip()
    return bool(cheap and model == cheap and cheap != runtime.llm_model)


def price_for_model(model: str | None) -> tuple[float, float, float]:
    """按模型目录返回 (输入单价, 缓存输入单价, 输出单价)，单位元/百万 tokens。

    目录里带单价的条目优先；未填单价时回退到「便宜模型 / 默认模型」两档口径。
    """
    runtime = get_runtime()
    cheap = (runtime.llm_cheap_model or "").strip()
    fallback_input = runtime.llm_cheap_input_price_per_million if cheap and model == cheap else runtime.llm_input_price_per_million
    fallback_output = runtime.llm_cheap_output_price_per_million if cheap and model == cheap else runtime.llm_output_price_per_million
    cached_price = runtime.llm_cached_input_price_per_million
    if model:
        for entry in runtime.llm_model_catalog:
            if str(entry.get("id") or "") != model:
                continue
            try:
                input_price = float(entry.get("input_price_per_million") or fallback_input)
                output_price = float(entry.get("output_price_per_million") or fallback_output)
                cached = float(entry.get("cached_input_price_per_million") or cached_price)
                return input_price, cached, output_price
            except (TypeError, ValueError):
                break
    return fallback_input, cached_price, fallback_output


def next_config_version() -> int:
    global _config_version
    _config_version += 1
    return _config_version


async def sync_runtime_if_changed(db: AsyncSession) -> bool:
    """多进程配置同步：发现 SystemSetting 中的版本号变化就重新加载运行时配置。"""
    global _config_version
    result = await db.execute(select(SystemSetting).where(SystemSetting.key == "config_version"))
    row = result.scalar_one_or_none()
    try:
        version = int(row.value) if row and row.value else 0
    except (TypeError, ValueError):
        version = 0
    if version == _config_version and _runtime is not None:
        return False
    values = {item.key: item.value for item in (await db.execute(select(SystemSetting))).scalars()}
    apply_runtime(values)
    _config_version = version
    return True


def apply_runtime(values: dict[str, str]) -> RuntimeConfig:
    global _runtime, _config_version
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
        llm_cached_input_price_per_million=(
            float(values["llm_cached_input_price_per_million"])
            if values.get("llm_cached_input_price_per_million") not in (None, "")
            else base.llm_cached_input_price_per_million
        ),
        rag_top_k=int(float(values.get("rag_top_k") or base.rag_top_k)),
        rag_min_score=float(values.get("rag_min_score") or base.rag_min_score),
        rag_hybrid_alpha=float(values.get("rag_hybrid_alpha") if values.get("rag_hybrid_alpha") not in (None, "") else base.rag_hybrid_alpha),
        llm_cheap_model=_pick(values, "llm_cheap_model", base.llm_cheap_model).strip(),
        llm_cheap_input_price_per_million=float(
            values.get("llm_cheap_input_price_per_million") or base.llm_cheap_input_price_per_million
        ),
        llm_cheap_output_price_per_million=float(
            values.get("llm_cheap_output_price_per_million") or base.llm_cheap_output_price_per_million
        ),
        llm_economy_tasks=parse_task_list(values.get("llm_economy_tasks"), base.llm_economy_tasks),
        agent_max_steps=int(float(values.get("agent_max_steps") or base.agent_max_steps)),
        system_prompt=values.get("system_prompt") or base.system_prompt,
        site_name=values.get("site_name") or base.site_name,
        allow_registration=str(values.get("allow_registration", base.allow_registration)).lower() in {"1", "true", "yes", "on"},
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
        smtp_host=_pick(values, "smtp_host", base.smtp_host),
        smtp_port=int(float(values.get("smtp_port") or base.smtp_port)),
        smtp_username=_pick(values, "smtp_username", base.smtp_username),
        smtp_password=_pick(values, "smtp_password", base.smtp_password),
        smtp_from=_pick(values, "smtp_from", base.smtp_from),
        smtp_security=_pick(values, "smtp_security", base.smtp_security) or "ssl",
        webhook_url=_pick(values, "webhook_url", base.webhook_url),
        embedding_provider=_pick(values, "embedding_provider", base.embedding_provider) or "local",
        embedding_model=_pick(values, "embedding_model", base.embedding_model),
        embedding_base_url=_pick(values, "embedding_base_url", base.embedding_base_url),
        monthly_budget_yuan=float(values.get("monthly_budget_yuan") or base.monthly_budget_yuan),
        llm_retry_max=max(0, min(3, int(float(values.get("llm_retry_max") or base.llm_retry_max)))),
        config_version=int(float(values.get("config_version") or 0)),
    )
    _config_version = _runtime.config_version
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
        "llm_cached_input_price_per_million": str(current.llm_cached_input_price_per_million),
        "rag_top_k": str(current.rag_top_k),
        "rag_min_score": str(current.rag_min_score),
        "rag_hybrid_alpha": str(current.rag_hybrid_alpha),
        "llm_cheap_model": current.llm_cheap_model,
        "llm_cheap_input_price_per_million": str(current.llm_cheap_input_price_per_million),
        "llm_cheap_output_price_per_million": str(current.llm_cheap_output_price_per_million),
        "llm_economy_tasks": json.dumps(current.llm_economy_tasks, ensure_ascii=False),
        "agent_max_steps": str(current.agent_max_steps),
        "system_prompt": current.system_prompt,
        "site_name": current.site_name,
        "allow_registration": "true" if current.allow_registration else "false",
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
        "smtp_host": current.smtp_host,
        "smtp_port": str(current.smtp_port),
        "smtp_username": current.smtp_username,
        "smtp_password": current.smtp_password,
        "smtp_from": current.smtp_from,
        "smtp_security": current.smtp_security,
        "webhook_url": current.webhook_url,
        "embedding_provider": current.embedding_provider,
        "embedding_model": current.embedding_model,
        "embedding_base_url": current.embedding_base_url,
        "monthly_budget_yuan": str(current.monthly_budget_yuan),
        "llm_retry_max": str(current.llm_retry_max),
        "config_version": str(current.config_version + 1),
    }
    SECRET_KEYS = {
        "llm_api_key",
        "baidu_vision_api_key",
        "baidu_vision_secret_key",
        "oss_access_key_id",
        "oss_access_key_secret",
        "smtp_password",
        "webhook_url",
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
    from app.services.embeddings import embedding_profile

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
        "llm_cached_input_price_per_million": runtime.llm_cached_input_price_per_million,
        "rag_top_k": runtime.rag_top_k,
        "rag_min_score": runtime.rag_min_score,
        "rag_hybrid_alpha": runtime.rag_hybrid_alpha,
        "llm_cheap_model": runtime.llm_cheap_model,
        "llm_cheap_input_price_per_million": runtime.llm_cheap_input_price_per_million,
        "llm_cheap_output_price_per_million": runtime.llm_cheap_output_price_per_million,
        "llm_economy_tasks": runtime.llm_economy_tasks,
        "economy_task_labels": ECONOMY_TASK_LABELS,
        "agent_max_steps": runtime.agent_max_steps,
        "system_prompt": runtime.system_prompt,
        "site_name": runtime.site_name,
        "allow_registration": runtime.allow_registration,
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
        "smtp_host": runtime.smtp_host,
        "smtp_port": runtime.smtp_port,
        "smtp_username": runtime.smtp_username,
        "smtp_password_masked": mask_secret(runtime.smtp_password),
        "smtp_from": runtime.smtp_from,
        "smtp_security": runtime.smtp_security,
        "smtp_configured": bool(runtime.smtp_host.strip() and runtime.smtp_from.strip()),
        "webhook_url_masked": mask_secret(runtime.webhook_url),
        "webhook_configured": bool(runtime.webhook_url.strip()),
        "embedding_provider": runtime.embedding_provider,
        "embedding_model": runtime.embedding_model,
        "embedding_base_url": runtime.embedding_base_url,
        "embedding_profile": embedding_profile(runtime),
        "monthly_budget_yuan": runtime.monthly_budget_yuan,
        "llm_retry_max": runtime.llm_retry_max,
        "config_version": runtime.config_version,
    }
