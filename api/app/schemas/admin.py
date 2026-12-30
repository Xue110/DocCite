"""admin 相关请求/响应模型。"""

from datetime import datetime

from pydantic import BaseModel, Field


class SettingsUpdate(BaseModel):
    llm_api_key: str = ""
    clear_api_key: bool = False
    llm_base_url: str = ""
    llm_model: str = ""
    llm_models: list[str] = []
    llm_model_catalog: list[dict] = []
    llm_timeout_seconds: float | None = None
    llm_input_price_per_million: float | None = None
    llm_cached_input_price_per_million: float | None = None
    llm_output_price_per_million: float | None = None
    llm_cheap_model: str = ""
    llm_cheap_input_price_per_million: float | None = None
    llm_cheap_output_price_per_million: float | None = None
    llm_economy_tasks: list[str] = []
    rag_top_k: int | None = None
    rag_min_score: float | None = None
    rag_hybrid_alpha: float | None = None
    agent_max_steps: int | None = None
    system_prompt: str = ""
    site_name: str = ""
    allow_registration: bool | None = None
    vision_engine: str = ""
    vision_model: str = ""
    baidu_vision_api_key: str = ""
    baidu_vision_secret_key: str = ""
    oss_access_key_id: str = ""
    oss_access_key_secret: str = ""
    oss_bucket: str = ""
    oss_endpoint: str = ""
    oss_prefix: str = ""
    oss_custom_domain: str = ""
    smtp_host: str = ""
    smtp_port: int | None = None
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_security: str = ""
    webhook_url: str = ""
    embedding_provider: str = ""
    embedding_model: str = ""
    embedding_base_url: str = ""
    monthly_budget_yuan: float | None = None
    llm_retry_max: int | None = None
    clear_vision_keys: bool = False
    clear_storage_keys: bool = False

class EmailTestRequest(BaseModel):
    to: str = ""

class WebhookTestRequest(BaseModel):
    text: str = ""

class VisionConfigUpdate(BaseModel):
    """视觉识别服务配置：引擎、视觉模型与百度视觉密钥。"""
    vision_engine: str = ""
    vision_model: str = ""
    baidu_vision_api_key: str = ""
    baidu_vision_secret_key: str = ""
    clear_vision_keys: bool = False

class StorageConfigUpdate(BaseModel):
    """图片存储配置：OSS 凭证、桶与访问域名。"""
    oss_access_key_id: str = ""
    oss_access_key_secret: str = ""
    oss_bucket: str = ""
    oss_endpoint: str = ""
    oss_prefix: str = ""
    oss_custom_domain: str = ""
    clear_storage_keys: bool = False

class AnnouncementIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=4000)
    published: bool = True

class AnnouncementOut(BaseModel):
    id: int
    title: str
    content: str
    published: bool
    created_at: datetime

    model_config = {"from_attributes": True}
