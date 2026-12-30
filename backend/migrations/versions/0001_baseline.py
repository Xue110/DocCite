"""基线迁移：对已存在的库做幂等列补齐，新库可先 create_all 后 stamp。

Revision ID: 0001_baseline
Revises:
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0001_baseline"
down_revision = None
branch_labels = None
depends_on = None

# (table, column, mysql_ddl, postgres_ddl)
COLUMNS = [
    ("todos", "assignee_id", "INT NULL", "INTEGER"),
    ("todos", "assignee_email", "VARCHAR(255) NOT NULL DEFAULT ''", "VARCHAR(255) DEFAULT ''"),
    ("todos", "due_at", "DATETIME NULL", "TIMESTAMPTZ"),
    ("todos", "due_notified", "TINYINT(1) NOT NULL DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
    ("todos", "due_error", "TEXT NULL", "TEXT"),
    ("reminders", "channel", "VARCHAR(20) NOT NULL DEFAULT 'email'", "VARCHAR(20) DEFAULT 'email'"),
    ("documents", "version", "INT NOT NULL DEFAULT 1", "INTEGER DEFAULT 1"),
    ("documents", "updated_at", "DATETIME NULL", "TIMESTAMPTZ"),
    ("agent_runs", "parent_id", "INT NULL", "INTEGER"),
    ("automations", "weekdays", "VARCHAR(40) NOT NULL DEFAULT ''", "VARCHAR(40) DEFAULT ''"),
    ("automations", "month_of_year", "INT NULL", "INTEGER"),
    ("automations", "holiday_policy", "VARCHAR(20) NOT NULL DEFAULT 'ignore'", "VARCHAR(20) DEFAULT 'ignore'"),
]


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_tables = set(insp.get_table_names())
    for table, column, mysql_ddl, pg_ddl in COLUMNS:
        if table not in existing_tables:
            continue
        cols = {item["name"] for item in insp.get_columns(table)}
        if column in cols:
            continue
        ddl = mysql_ddl if bind.dialect.name in {"mysql", "mariadb"} else pg_ddl
        op.execute(sa.text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))


def downgrade() -> None:
    # 基线迁移不做破坏性删列，避免历史数据丢失
    pass
