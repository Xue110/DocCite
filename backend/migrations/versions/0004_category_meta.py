"""category_meta 表：后台分类管理（改名/合并/排序/配色）。

Revision ID: 0004_category_meta
Revises: 0003_scheduler_retry
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0004_category_meta"
down_revision = "0003_scheduler_retry"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if "category_meta" in sa.inspect(bind).get_table_names():
        return
    op.create_table(
        "category_meta",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("origin_name", sa.String(80), nullable=False, server_default=""),
        sa.Column("description", sa.String(200), nullable=False, server_default=""),
        sa.Column("icon", sa.String(40), nullable=False, server_default="folder"),
        sa.Column("tone", sa.String(40), nullable=False, server_default="slate"),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("standard", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_category_meta_name", "category_meta", ["name"])
    op.create_index("ix_category_meta_origin_name", "category_meta", ["origin_name"])


def downgrade() -> None:
    op.drop_table("category_meta")
