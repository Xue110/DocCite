import os
import shutil
import subprocess
from pathlib import Path

from sqlalchemy import text

from app.config import get_settings
from app import db
from app.db import create_tables, init_engine

_embedded = None


def _ascii_runtime_dir() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    path = base / "knowledge-workbench"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _ensure_ascii_postgres_binaries() -> Path:
    """Windows 上 PostgreSQL 不能从含中文的路径启动，所以把二进制复制到 LocalAppData。"""
    import embedded_postgres._commands as commands

    source = Path(commands.POSTGRES_BIN_PATH).parent
    target = _ascii_runtime_dir() / "pginstall"
    marker = target / "bin" / "postgres.exe"
    if not marker.exists():
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(source, target)
    commands.POSTGRES_BIN_PATH = target / "bin"
    return target / "bin"


def _initdb_if_needed(bin_dir: Path, pgdata: Path) -> None:
    if (pgdata / "PG_VERSION").exists():
        return
    pgdata.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["LC_ALL"] = "C"
    env["LANG"] = "C"
    subprocess.run(
        [
            str(bin_dir / "initdb.exe"),
            "-D",
            str(pgdata),
            "--auth=trust",
            "--auth-local=trust",
            "--encoding=utf8",
            "--locale=C",
            "-U",
            "postgres",
        ],
        check=True,
        env=env,
    )


def start_database() -> str:
    global _embedded
    settings = get_settings()
    if settings.database_url:
        init_engine(settings.database_url)
        return settings.database_url

    if not settings.use_embedded_postgres:
        raise RuntimeError("请配置 DATABASE_URL，连接本地 MySQL：localhost:3306")

    import embedded_postgres

    bin_dir = _ensure_ascii_postgres_binaries()
    pgdata = _ascii_runtime_dir() / "pgdata"
    _initdb_if_needed(bin_dir, pgdata)
    _embedded = embedded_postgres.get_server(str(pgdata))
    uri = _embedded.get_uri()
    init_engine(uri)
    return uri


async def migrate_schema() -> None:
    if db.engine is None:
        raise RuntimeError("数据库尚未初始化")
    statements = [
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(20) DEFAULT 'user'",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'active'",
        "ALTER TABLE documents ADD COLUMN IF NOT EXISTS scope VARCHAR(20) DEFAULT 'personal'",
        "ALTER TABLE documents ADD COLUMN IF NOT EXISTS category VARCHAR(80) DEFAULT '未分类'",
        "ALTER TABLE documents ADD COLUMN IF NOT EXISTS content TEXT DEFAULT ''",
        "ALTER TABLE users ALTER COLUMN role TYPE VARCHAR(40)",
    ]
    async with db.engine.begin() as conn:
        for statement in statements:
            await conn.execute(text(statement))


async def prepare_schema() -> None:
    if db.engine is None:
        raise RuntimeError("数据库尚未初始化")
    dialect = db.engine.dialect.name
    if dialect == "postgresql":
        async with db.engine.begin() as conn:
            await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    await create_tables()
    if dialect == "postgresql":
        await migrate_schema()
    if db.SessionLocal is None:
        raise RuntimeError("数据库尚未初始化")
    from app.seed import seed_system
    from app.services.runtime import load_runtime

    async with db.SessionLocal() as session:
        await seed_system(session)
        await load_runtime(session)
