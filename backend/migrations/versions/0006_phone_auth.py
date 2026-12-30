"""users 增加手机号 / 用户名（邮箱可空）+ sms_codes 表：手机号验证码注册登录与改密。

Revision ID: 0006_phone_auth
Revises: 0005_system_logs
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0006_phone_auth"
down_revision = "0005_system_logs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {column["name"] for column in inspector.get_columns("users")}
    if "phone" not in columns:
        op.add_column("users", sa.Column("phone", sa.String(20), nullable=True))
    if "username" not in columns:
        op.add_column("users", sa.Column("username", sa.String(60), nullable=True))
    existing_indexes = {index["name"] for index in inspector.get_indexes("users")}
    if "ix_users_phone" not in existing_indexes:
        op.create_index("ix_users_phone", "users", ["phone"], unique=True)
    if "ix_users_username" not in existing_indexes:
        op.create_index("ix_users_username", "users", ["username"], unique=True)
    op.alter_column("users", "email", existing_type=sa.String(255), nullable=True)

    if "sms_codes" not in inspector.get_table_names():
        op.create_table(
            "sms_codes",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("phone", sa.String(20), nullable=False),
            sa.Column("scene", sa.String(24), nullable=False, server_default="login"),
            sa.Column("code_hash", sa.String(128), nullable=False, server_default=""),
            sa.Column("used", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("client_ip", sa.String(64), nullable=False, server_default=""),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        )
        op.create_index("ix_sms_codes_phone", "sms_codes", ["phone"])
        op.create_index("ix_sms_codes_scene", "sms_codes", ["scene"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "sms_codes" in inspector.get_table_names():
        op.drop_table("sms_codes")
    op.alter_column("users", "email", existing_type=sa.String(255), nullable=False)
    existing_indexes = {index["name"] for index in inspector.get_indexes("users")}
    for name in ("ix_users_phone", "ix_users_username"):
        if name in existing_indexes:
            op.drop_index(name, table_name="users")
    columns = {column["name"] for column in inspector.get_columns("users")}
    for name in ("phone", "username"):
        if name in columns:
            op.drop_column("users", name)
