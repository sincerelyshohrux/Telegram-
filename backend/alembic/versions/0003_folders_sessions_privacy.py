"""chat folders, device sessions, privacy settings

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-03

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: Union[str, None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "chat_folders",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=32), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.Column("include_private", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("include_groups", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("exclude_read", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_chat_folders_user_id"), "chat_folders", ["user_id"], unique=False)
    op.create_table(
        "chat_folder_chats",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("folder_id", sa.Integer(), nullable=False),
        sa.Column("chat_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["chat_id"], ["chats.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["folder_id"], ["chat_folders.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("folder_id", "chat_id", name="uq_chat_folder_chats"),
    )
    op.create_index(op.f("ix_chat_folder_chats_chat_id"), "chat_folder_chats", ["chat_id"], unique=False)

    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("last_seen_privacy", sa.String(length=16), server_default="everybody", nullable=False)
        )
        batch_op.add_column(sa.Column("phone_privacy", sa.String(length=16), server_default="nobody", nullable=False))

    with op.batch_alter_table("refresh_tokens", schema=None) as batch_op:
        batch_op.add_column(sa.Column("session_id", sa.String(length=36), nullable=True))
        batch_op.add_column(sa.Column("device", sa.String(length=128), server_default="", nullable=False))
        batch_op.add_column(sa.Column("ip", sa.String(length=64), server_default="", nullable=False))
        batch_op.add_column(sa.Column("session_started_at", sa.DateTime(timezone=True), nullable=True))
    # Existing tokens each become their own session
    op.execute("UPDATE refresh_tokens SET session_id = 'legacy-' || CAST(id AS VARCHAR) WHERE session_id IS NULL")
    op.execute("UPDATE refresh_tokens SET session_started_at = created_at WHERE session_started_at IS NULL")
    with op.batch_alter_table("refresh_tokens", schema=None) as batch_op:
        batch_op.alter_column("session_id", existing_type=sa.String(length=36), nullable=False)
        batch_op.alter_column("session_started_at", existing_type=sa.DateTime(timezone=True), nullable=False)
        batch_op.create_index(batch_op.f("ix_refresh_tokens_session_id"), ["session_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("refresh_tokens", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_refresh_tokens_session_id"))
        batch_op.drop_column("session_started_at")
        batch_op.drop_column("ip")
        batch_op.drop_column("device")
        batch_op.drop_column("session_id")
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("phone_privacy")
        batch_op.drop_column("last_seen_privacy")
    op.drop_index(op.f("ix_chat_folder_chats_chat_id"), table_name="chat_folder_chats")
    op.drop_table("chat_folder_chats")
    op.drop_index(op.f("ix_chat_folders_user_id"), table_name="chat_folders")
    op.drop_table("chat_folders")
