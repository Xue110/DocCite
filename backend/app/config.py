from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT_DIR / ".env", BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "DocCite"
    # 不提供可预测的默认密钥：未配置时会生成并持久化本地随机密钥，生产环境可强制要求显式配置
    secret_key: str = ""
    require_secret_key: bool = False
    access_token_expire_minutes: int = 30
    allow_registration: bool = False
    database_url: str = ""
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174"

    llm_api_key: str = ""
    llm_base_url: str = "https://qianfan.baidubce.com/v2"
    llm_model: str = "deepseek-v4-pro"
    llm_timeout_seconds: float = 45.0
    # 千帆 DeepSeek-V4-Pro 折后价（元 / 百万 tokens）：未命中缓存输入 3、命中缓存输入 0.025、输出 6
    llm_input_price_per_million: float = 3.0
    llm_cached_input_price_per_million: float = 0.025
    llm_output_price_per_million: float = 6.0

    embedding_dim: int = 384
    embedding_provider: str = "local"
    embedding_model: str = ""
    embedding_base_url: str = ""
    monthly_budget_yuan: float = 0.0
    llm_retry_max: int = 2
    upload_dir: str = str(BACKEND_DIR / "uploads")
    pgdata_dir: str = ""
    use_embedded_postgres: bool = False

    rag_top_k: int = 4
    rag_min_score: float = 0.18
    agent_max_steps: int = 6

    # 视觉与对象存储：以下仅作为数据库未配置时的初始值，运行时以 SystemSetting 为准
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

    # 邮件通知（SMTP）：未在后台配置时使用这些默认值
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_security: str = "ssl"

    # 群机器人 Webhook（企业微信 / 钉钉 / 通用）：未在后台配置时使用这些默认值
    webhook_url: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
