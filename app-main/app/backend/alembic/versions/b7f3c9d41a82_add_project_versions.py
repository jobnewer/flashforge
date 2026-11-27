"""add project versions (draft history)

Revision ID: b7f3c9d41a82
Revises: c1a4d8e29f30
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b7f3c9d41a82"
down_revision: Union[str, Sequence[str], None] = "c1a4d8e29f30"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "project_versions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("files_json", sa.Text(), nullable=False),
        sa.Column("files_hash", sa.String(length=64), nullable=False),
        sa.Column("file_count", sa.Integer(), nullable=False),
        sa.Column("total_bytes", sa.Integer(), nullable=False),
        sa.Column("change_source", sa.String(length=16), nullable=False, server_default="agent"),
        sa.Column("change_summary", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("created_by", sa.String(), nullable=False, server_default="访客"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "version_no", name="uq_project_versions_project_version"),
    )
    op.create_index("ix_project_versions_id", "project_versions", ["id"], unique=False)
    op.create_index("ix_project_versions_project_id", "project_versions", ["project_id"], unique=False)
    op.create_index("ix_project_versions_user_id", "project_versions", ["user_id"], unique=False)
    op.create_index(
        "ix_project_versions_project_hash",
        "project_versions",
        ["project_id", "files_hash"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_project_versions_project_hash", table_name="project_versions")
    op.drop_index("ix_project_versions_user_id", table_name="project_versions")
    op.drop_index("ix_project_versions_project_id", table_name="project_versions")
    op.drop_index("ix_project_versions_id", table_name="project_versions")
    op.drop_table("project_versions")
