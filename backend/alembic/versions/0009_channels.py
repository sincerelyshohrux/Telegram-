"""channels

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-03 09:50:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0009'
down_revision: Union[str, Sequence[str], None] = '0008'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

NEW_CHECK = "type IN ('private', 'group', 'channel')"
OLD_CHECK = "type IN ('private', 'group')"


def upgrade() -> None:
    with op.batch_alter_table('chats', schema=None) as batch_op:
        batch_op.add_column(sa.Column('description', sa.String(length=255), server_default='', nullable=False))
        batch_op.add_column(sa.Column('username', sa.String(length=32), nullable=True))
        batch_op.create_unique_constraint('uq_chats_username', ['username'])
        batch_op.drop_constraint('ck_chats_type', type_='check')
        batch_op.create_check_constraint('ck_chats_type', NEW_CHECK)


def downgrade() -> None:
    op.execute("DELETE FROM chats WHERE type = 'channel'")
    with op.batch_alter_table('chats', schema=None) as batch_op:
        batch_op.drop_constraint('ck_chats_type', type_='check')
        batch_op.create_check_constraint('ck_chats_type', OLD_CHECK)
        batch_op.drop_constraint('uq_chats_username', type_='unique')
        batch_op.drop_column('username')
        batch_op.drop_column('description')
