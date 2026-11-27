from datetime import datetime, timezone
from typing import Optional

from core.database import Base
from sqlalchemy import DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class PublishedSite(Base):
    """一个项目对应一个发布站点，current_version_id 指向当前上线版本。"""

    __tablename__ = 'published_sites'
    __table_args__ = (
        UniqueConstraint('project_id', name='uq_published_sites_project_id'),
        UniqueConstraint('slug', name='uq_published_sites_slug'),
        {'extend_existing': True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True, nullable=False, autoincrement=True)
    project_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(String, nullable=False, index=True)
    slug: Mapped[str] = mapped_column(String(48), nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default='active')
    visibility: Mapped[str] = mapped_column(String(16), nullable=False, default='unlisted')
    password_hash: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    current_version_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    published_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    published_files_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=_utcnow)
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True, default=_utcnow, onupdate=_utcnow
    )


class PublishedVersion(Base):
    """不可变发布快照。files_json 为 [{path, language, content}] 文本快照。"""

    __tablename__ = 'published_versions'
    __table_args__ = (
        UniqueConstraint('site_id', 'version_no', name='uq_published_versions_site_version'),
        UniqueConstraint('site_id', 'files_hash', name='uq_published_versions_site_hash'),
        {'extend_existing': True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True, nullable=False, autoincrement=True)
    site_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    version_no: Mapped[int] = mapped_column(Integer, nullable=False)
    files_json: Mapped[str] = mapped_column(Text, nullable=False)
    files_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    entry_path: Mapped[str] = mapped_column(String(255), nullable=False, default='index.html')
    file_count: Mapped[int] = mapped_column(Integer, nullable=False)
    total_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    note: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    created_by: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=_utcnow)
