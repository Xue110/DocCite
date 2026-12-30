"""结构化切片与向量配置版本字段。

Revision ID: 0002_search_metadata
Revises: 0001_baseline
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0002_search_metadata"
down_revision = "0001_baseline"
branch_labels = None
depends_on = None

COLUMNS = [
    ("embedding_profile", "VARCHAR(80) NOT NULL DEFAULT 'local:hash-v1'", "VARCHAR(80) DEFAULT 'local:hash-v1'"),
    ("heading_path", "VARCHAR(300) NOT NULL DEFAULT ''", "VARCHAR(300) DEFAULT ''"),
    ("page_no", "INT NULL", "INTEGER"),
    ("source_url", "VARCHAR(500) NOT NULL DEFAULT ''", "VARCHAR(500) DEFAULT ''"),
]


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if "chunks" not in insp.get_table_names():
        return
    cols = {item["name"] for item in insp.get_columns("chunks")}
    for column, mysql_ddl, pg_ddl in COLUMNS:
        if column in cols:
            continue
        ddl = mysql_ddl if bind.dialect.name in {"mysql", "mariadb"} else pg_ddl
        op.execute(sa.text(f"ALTER TABLE chunks ADD COLUMN {column} {ddl}"))
    indexes = {idx["name"] for idx in insp.get_indexes("chunks")}
    if "ix_chunks_embedding_profile" not in indexes:
        op.execute(sa.text("CREATE INDEX ix_chunks_embedding_profile ON chunks (embedding_profile)"))


def downgrade() -> None:
    pass
