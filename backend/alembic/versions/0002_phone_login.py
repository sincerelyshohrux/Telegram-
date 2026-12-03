"""phone number login (Telegram-style), optional usernames, first/last name

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-03

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: Union[str, None] = "0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "login_codes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("consumed", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_login_codes_phone"), "login_codes", ["phone"], unique=False)

    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("phone", sa.String(length=20), nullable=True))
        batch_op.add_column(sa.Column("first_name", sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column("last_name", sa.String(length=64), server_default="", nullable=False))

    # Accounts created with the old username/password flow get a placeholder number
    # (they can't log in by phone; recreate them with a real number).
    op.execute("UPDATE users SET first_name = display_name WHERE first_name IS NULL")
    op.execute("UPDATE users SET phone = '+000' || CAST(id AS VARCHAR) WHERE phone IS NULL")

    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.alter_column("phone", existing_type=sa.String(length=20), nullable=False)
        batch_op.alter_column("first_name", existing_type=sa.String(length=64), nullable=False)
        batch_op.alter_column(
            "display_name", existing_type=sa.String(length=64), type_=sa.String(length=129), existing_nullable=False
        )
        batch_op.alter_column("username", existing_type=sa.String(length=32), nullable=True)
        batch_op.drop_column("password_hash")
        batch_op.create_index(batch_op.f("ix_users_phone"), ["phone"], unique=True)


def downgrade() -> None:
    op.execute("UPDATE users SET username = 'user' || CAST(id AS VARCHAR) WHERE username IS NULL")
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_users_phone"))
        batch_op.add_column(sa.Column("password_hash", sa.String(length=255), server_default="", nullable=False))
        batch_op.alter_column("username", existing_type=sa.String(length=32), nullable=False)
        batch_op.alter_column(
            "display_name", existing_type=sa.String(length=129), type_=sa.String(length=64), existing_nullable=False
        )
        batch_op.drop_column("last_name")
        batch_op.drop_column("first_name")
        batch_op.drop_column("phone")

    op.drop_index(op.f("ix_login_codes_phone"), table_name="login_codes")
    op.drop_table("login_codes")
