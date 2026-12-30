"""调度失败重试与死信标记字段。

Revision ID: 0003_scheduler_retry
Revises: 0002_search_metadata
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0003_scheduler_retry"
down_revision = "0002_search_metadata"
branch_labels = None
depends_on = None

COLUMNS = [
    ("automations", "retry_count", "INT NOT NULL DEFAULT 0", "INTEGER DEFAULT 0"),
    ("automations", "dead_letter", "TINYINT(1) NOT NULL DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
    ("reminders", "retry_count", "INT NOT NULL DEFAULT 0", "INTEGER DEFAULT 0"),
    ("todos", "due_retry_count", "INT NOT NULL DEFAULT 0", "INTEGER DEFAULT 0"),
]


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())
    for table, column, mysql_ddl, pg_ddl in COLUMNS:
        if table not in tables or column in {c["name"] for c in insp.get_columns(table)}:
            continue
        ddl = mysql_ddl if bind.dialect.name in {"mysql", "mariadb"} else pg_ddl
        op.execute(sa.text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))


def downgrade() -> None:
    pass
