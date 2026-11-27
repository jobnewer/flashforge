"""add published sites and versions

Revision ID: c1a4d8e29f30
Revises: 70291f83353c, 8d5c1f2a9b3e
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c1a4d8e29f30"
down_revision: Union[str, Sequence[str], None] = ("70291f83353c", "8d5c1f2a9b3e")
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "published_sites",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("slug", sa.String(length=48), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="active"),
        sa.Column("visibility", sa.String(length=16), nullable=False, server_default="unlisted"),
        sa.Column("password_hash", sa.String(length=255), nullable=True),
        sa.Column("current_version_id", sa.Integer(), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("published_files_hash", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", name="uq_published_sites_project_id"),
        sa.UniqueConstraint("slug", name="uq_published_sites_slug"),
    )
    op.create_index("ix_published_sites_id", "published_sites", ["id"], unique=False)
    op.create_index("ix_published_sites_project_id", "published_sites", ["project_id"], unique=False)
    op.create_index("ix_published_sites_user_id", "published_sites", ["user_id"], unique=False)

    op.create_table(
        "published_versions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("files_json", sa.Text(), nullable=False),
        sa.Column("files_hash", sa.String(length=64), nullable=False),
        sa.Column("entry_path", sa.String(length=255), nullable=False, server_default="index.html"),
        sa.Column("file_count", sa.Integer(), nullable=False),
        sa.Column("total_bytes", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=True),
        sa.Column("created_by", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("site_id", "version_no", name="uq_published_versions_site_version"),
        sa.UniqueConstraint("site_id", "files_hash", name="uq_published_versions_site_hash"),
    )
    op.create_index("ix_published_versions_id", "published_versions", ["id"], unique=False)
    op.create_index("ix_published_versions_site_id", "published_versions", ["site_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_published_versions_site_id", table_name="published_versions")
    op.drop_index("ix_published_versions_id", table_name="published_versions")
    op.drop_table("published_versions")
    op.drop_index("ix_published_sites_user_id", table_name="published_sites")
    op.drop_index("ix_published_sites_project_id", table_name="published_sites")
    op.drop_index("ix_published_sites_id", table_name="published_sites")
    op.drop_table("published_sites")
