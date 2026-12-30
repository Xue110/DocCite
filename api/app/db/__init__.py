from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


engine = None
SessionLocal: async_sessionmaker[AsyncSession] | None = None


def _async_url(url: str) -> str:
    if url.startswith("mysql+asyncmy://") or url.startswith("postgresql+asyncpg://"):
        return url
    if url.startswith("mysql+pymysql://"):
        return url.replace("mysql+pymysql://", "mysql+asyncmy://", 1)
    if url.startswith("mysql://"):
        return url.replace("mysql://", "mysql+asyncmy://", 1)
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+asyncpg://", 1)
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+asyncpg://", 1)
    return url


def init_engine(database_url: str) -> None:
    global engine, SessionLocal
    url = _async_url(database_url)
    connect_args: dict = {}
    if url.startswith("mysql+asyncmy://"):
        # MySQL 8 的 caching_sha2_password 在非 TLS 连接下要求允许公钥检索；
        # 服务端重启或认证缓存失效后，不显式开启会导致启动即报 2061 错误。
        connect_args["allow_public_key_retrieval"] = True
    engine = create_async_engine(url, pool_pre_ping=True, connect_args=connect_args)
    SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def get_db() -> AsyncIterator[AsyncSession]:
    if SessionLocal is None:
        raise RuntimeError("数据库尚未初始化")
    async with SessionLocal() as session:
        yield session


async def create_tables() -> None:
    if engine is None:
        raise RuntimeError("数据库尚未初始化")
    from app import models  # noqa: F401

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
