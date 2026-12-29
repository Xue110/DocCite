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
    secret_key: str = "dev-only-change-me-please-use-32bytes+"
    access_token_expire_minutes: int = 60 * 24
    database_url: str = ""
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174"

    llm_api_key: str = ""
    llm_base_url: str = "https://qianfan.baidubce.com/v2"
    llm_model: str = "deepseek-v4-pro"
    llm_timeout_seconds: float = 45.0
    llm_input_price_per_million: float = 1.0
    llm_output_price_per_million: float = 2.0

    embedding_dim: int = 384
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


@lru_cache
def get_settings() -> Settings:
    return Settings()
