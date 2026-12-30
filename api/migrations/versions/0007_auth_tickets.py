"""auth_tickets 表：前台 ↔ 后台一次性登录票据（单点登录态交接）。

Revision ID: 0007_auth_tickets
Revises: 0006_phone_auth
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0007_auth_tickets"
down_revision = "0006_phone_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "auth_tickets" in inspector.get_table_names():
        return
    op.create_table(
        "auth_tickets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("ticket_hash", sa.String(64), nullable=False),
        sa.Column("used", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("client_ip", sa.String(64), nullable=False, server_default=""),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_auth_tickets_user_id", "auth_tickets", ["user_id"])
    op.create_index("ix_auth_tickets_ticket_hash", "auth_tickets", ["ticket_hash"], unique=True)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "auth_tickets" in inspector.get_table_names():
        op.drop_table("auth_tickets")
