import os
import shutil
import subprocess
from pathlib import Path

from sqlalchemy import text

from app.core.config import get_settings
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
        "ALTER TABLE todos ADD COLUMN IF NOT EXISTS assignee_id INTEGER",
        "ALTER TABLE todos ADD COLUMN IF NOT EXISTS assignee_email VARCHAR(255) DEFAULT ''",
        "ALTER TABLE todos ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ",
        "ALTER TABLE todos ADD COLUMN IF NOT EXISTS due_notified BOOLEAN DEFAULT FALSE",
        "ALTER TABLE todos ADD COLUMN IF NOT EXISTS due_error TEXT DEFAULT ''",
        "ALTER TABLE reminders ADD COLUMN IF NOT EXISTS channel VARCHAR(20) DEFAULT 'email'",
        "ALTER TABLE automations ADD COLUMN IF NOT EXISTS weekdays VARCHAR(40) DEFAULT ''",
        "ALTER TABLE automations ADD COLUMN IF NOT EXISTS month_of_year INTEGER",
        "ALTER TABLE automations ADD COLUMN IF NOT EXISTS holiday_policy VARCHAR(20) DEFAULT 'ignore'",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(20)",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(60)",
        "ALTER TABLE users ALTER COLUMN email DROP NOT NULL",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_phone ON users (phone)",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username ON users (username)",
        "CREATE TABLE IF NOT EXISTS sms_codes (id SERIAL PRIMARY KEY, phone VARCHAR(20) NOT NULL, scene VARCHAR(24) NOT NULL DEFAULT 'login', code_hash VARCHAR(128) NOT NULL DEFAULT '', used BOOLEAN NOT NULL DEFAULT FALSE, attempts INTEGER NOT NULL DEFAULT 0, client_ip VARCHAR(64) NOT NULL DEFAULT '', expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())",
        "CREATE INDEX IF NOT EXISTS ix_sms_codes_phone ON sms_codes (phone)",
        "CREATE INDEX IF NOT EXISTS ix_sms_codes_scene ON sms_codes (scene)",
        "CREATE TABLE IF NOT EXISTS auth_tickets (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ticket_hash VARCHAR(64) NOT NULL UNIQUE, used BOOLEAN NOT NULL DEFAULT FALSE, client_ip VARCHAR(64) NOT NULL DEFAULT '', expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())",
        "CREATE INDEX IF NOT EXISTS ix_auth_tickets_user_id ON auth_tickets (user_id)",
        "CREATE INDEX IF NOT EXISTS ix_auth_tickets_ticket_hash ON auth_tickets (ticket_hash)",
    ]
    async with db.engine.begin() as conn:
        for statement in statements:
            await conn.execute(text(statement))
        # 多角色关联：存量用户按原 role 回填一条 user_roles（没有关联记录时才补）
        await conn.execute(
            text(
                "INSERT INTO user_roles (user_id, role_id) "
                "SELECT u.id, r.id FROM users u JOIN roles r ON r.code = u.role "
                "WHERE NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id)"
            )
        )


MYSQL_COLUMNS = [
    ("todos", "assignee_id", "ALTER TABLE todos ADD COLUMN assignee_id INT NULL"),
    ("todos", "assignee_email", "ALTER TABLE todos ADD COLUMN assignee_email VARCHAR(255) NOT NULL DEFAULT ''"),
    ("todos", "due_at", "ALTER TABLE todos ADD COLUMN due_at DATETIME NULL"),
    ("todos", "due_notified", "ALTER TABLE todos ADD COLUMN due_notified TINYINT(1) NOT NULL DEFAULT 0"),
    ("todos", "due_error", "ALTER TABLE todos ADD COLUMN due_error TEXT NULL"),
    ("reminders", "channel", "ALTER TABLE reminders ADD COLUMN channel VARCHAR(20) NOT NULL DEFAULT 'email'"),
    ("documents", "version", "ALTER TABLE documents ADD COLUMN version INT NOT NULL DEFAULT 1"),
    ("documents", "updated_at", "ALTER TABLE documents ADD COLUMN updated_at DATETIME NULL"),
    ("agent_runs", "parent_id", "ALTER TABLE agent_runs ADD COLUMN parent_id INT NULL"),
    ("automations", "weekdays", "ALTER TABLE automations ADD COLUMN weekdays VARCHAR(40) NOT NULL DEFAULT ''"),
    ("automations", "month_of_year", "ALTER TABLE automations ADD COLUMN month_of_year INT NULL"),
    ("automations", "holiday_policy", "ALTER TABLE automations ADD COLUMN holiday_policy VARCHAR(20) NOT NULL DEFAULT 'ignore'"),
    ("chunks", "embedding_profile", "ALTER TABLE chunks ADD COLUMN embedding_profile VARCHAR(80) NOT NULL DEFAULT 'local:hash-v1'"),
    ("chunks", "heading_path", "ALTER TABLE chunks ADD COLUMN heading_path VARCHAR(300) NOT NULL DEFAULT ''"),
    ("chunks", "page_no", "ALTER TABLE chunks ADD COLUMN page_no INT NULL"),
    ("chunks", "source_url", "ALTER TABLE chunks ADD COLUMN source_url VARCHAR(500) NOT NULL DEFAULT ''"),
    ("automations", "retry_count", "ALTER TABLE automations ADD COLUMN retry_count INT NOT NULL DEFAULT 0"),
    ("automations", "dead_letter", "ALTER TABLE automations ADD COLUMN dead_letter TINYINT(1) NOT NULL DEFAULT 0"),
    ("reminders", "retry_count", "ALTER TABLE reminders ADD COLUMN retry_count INT NOT NULL DEFAULT 0"),
    ("todos", "due_retry_count", "ALTER TABLE todos ADD COLUMN due_retry_count INT NOT NULL DEFAULT 0"),
    ("users", "phone", "ALTER TABLE users ADD COLUMN phone VARCHAR(20) NULL"),
    ("users", "username", "ALTER TABLE users ADD COLUMN username VARCHAR(60) NULL"),
]


async def migrate_schema_mysql() -> None:
    """MySQL 不支持 ADD COLUMN IF NOT EXISTS，这里逐列检查 information_schema 再补列。"""
    if db.engine is None:
        raise RuntimeError("数据库尚未初始化")
    async with db.engine.begin() as conn:
        for table, column, ddl in MYSQL_COLUMNS:
            result = await conn.execute(
                text(
                    "SELECT COUNT(*) FROM information_schema.columns "
                    "WHERE table_schema = DATABASE() AND table_name = :table_name AND column_name = :column_name"
                ),
                {"table_name": table, "column_name": column},
            )
            if not result.scalar():
                await conn.execute(text(ddl))
        # 手机号注册的账号可以没有邮箱，邮箱列改为可空
        await conn.execute(text("ALTER TABLE users MODIFY COLUMN email VARCHAR(255) NULL"))
        index_rows = (
            await conn.execute(
                text(
                    "SELECT index_name FROM information_schema.statistics "
                    "WHERE table_schema = DATABASE() AND table_name = 'users'"
                )
            )
        ).scalars().all()
        existing_indexes = {str(name).lower() for name in index_rows}
        for index_name, column in (("ix_users_phone", "phone"), ("ix_users_username", "username")):
            if index_name not in existing_indexes:
                await conn.execute(text(f"CREATE UNIQUE INDEX {index_name} ON users ({column})"))
        # 多角色关联：存量用户按原 role 回填一条 user_roles（没有关联记录时才补）
        await conn.execute(
            text(
                "INSERT INTO user_roles (user_id, role_id) "
                "SELECT u.id, r.id FROM users u JOIN roles r ON r.code = u.role "
                "WHERE NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id)"
            )
        )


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
    elif dialect in {"mysql", "mariadb"}:
        await migrate_schema_mysql()
    if db.SessionLocal is None:
        raise RuntimeError("数据库尚未初始化")
    from app.db.seed import seed_system
    from app.services.calendar_cn import load_calendar_overrides
    from app.services.runtime import load_runtime

    async with db.SessionLocal() as session:
        await seed_system(session)
        await load_runtime(session)
        await load_calendar_overrides(session)

    # 首次上线时把已有 agent_steps 补成可筛选的操作记录（已有记录则跳过）
    from app.services.agent_audit import backfill_agent_actions

    async with db.SessionLocal() as session:
        await backfill_agent_actions(session)

    # 向量配置或切片结构升级后自动重建过期索引
    try:
        from app.services.reindex import reindex_stale_documents

        async with db.SessionLocal() as session:
            await reindex_stale_documents(session)
    except Exception as exc:  # noqa: BLE001 - 索引重建失败不阻断服务启动
        import logging

        logging.getLogger(__name__).warning("切片索引自动重建跳过：%s", exc)
