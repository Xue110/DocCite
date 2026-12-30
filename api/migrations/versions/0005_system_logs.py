"""system_logs 表：系统日志（后台列表 + 监控大屏）。

Revision ID: 0005_system_logs
Revises: 0004_category_meta
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0005_system_logs"
down_revision = "0004_category_meta"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if "system_logs" in sa.inspect(bind).get_table_names():
        return
    op.create_table(
        "system_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("level", sa.String(16), nullable=False, server_default="error"),
        sa.Column("category", sa.String(40), nullable=False, server_default="system"),
        sa.Column("request_id", sa.String(32), nullable=False, server_default=""),
        sa.Column("method", sa.String(12), nullable=False, server_default=""),
        sa.Column("path", sa.String(300), nullable=False, server_default=""),
        sa.Column("status_code", sa.Integer(), nullable=True),
        sa.Column("summary", sa.String(400), nullable=False, server_default=""),
        sa.Column("detail", sa.Text(), nullable=False),
        sa.Column("hint", sa.String(400), nullable=False, server_default=""),
        sa.Column("location", sa.String(200), nullable=False, server_default=""),
        sa.Column("stack", sa.Text(), nullable=False),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("client_ip", sa.String(64), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    for column in ("level", "category", "request_id", "created_at"):
        op.create_index(f"ix_system_logs_{column}", "system_logs", [column])


def downgrade() -> None:
    op.drop_table("system_logs")
