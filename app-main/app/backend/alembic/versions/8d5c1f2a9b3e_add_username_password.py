"""add username/password authentication columns

Revision ID: 8d5c1f2a9b3e
Revises: f04fecfa2d6f
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "8d5c1f2a9b3e"
down_revision: Union[str, None] = "f04fecfa2d6f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.add_column(sa.Column("username", sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column("password_hash", sa.String(length=255), nullable=True))
        batch_op.create_index("ix_users_username", ["username"], unique=True)


def downgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.drop_index("ix_users_username")
        batch_op.drop_column("password_hash")
        batch_op.drop_column("username")
