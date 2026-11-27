from datetime import datetime, timezone
from typing import Optional

from core.database import Base
from sqlalchemy import DateTime, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ProjectVersion(Base):
    """草稿域不可变版本快照。files_json 为 [{path, language, content}] 文本快照。

    说明：files_hash 只做 (project_id, files_hash) 复合索引，不做唯一约束。
    恢复动作本质上是回到已有内容，若 hash 全项目唯一，rollback 版本将无法写入，
    与《项目历史版本功能技术方案》§8.2「每次恢复都建一条 rollback 版本」冲突；
    幂等改由服务层「与最新版本比较」保证（见 services/project_versions.py）。
    """

    __tablename__ = 'project_versions'
    __table_args__ = (
        UniqueConstraint('project_id', 'version_no', name='uq_project_versions_project_version'),
        Index('ix_project_versions_project_hash', 'project_id', 'files_hash'),
        {'extend_existing': True},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True, nullable=False, autoincrement=True)
    project_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(String, nullable=False, index=True)
    version_no: Mapped[int] = mapped_column(Integer, nullable=False)
    files_json: Mapped[str] = mapped_column(Text, nullable=False)
    files_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    file_count: Mapped[int] = mapped_column(Integer, nullable=False)
    total_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    change_source: Mapped[str] = mapped_column(String(16), nullable=False, default='agent')
    change_summary: Mapped[str] = mapped_column(String(200), nullable=False, default='')
    created_by: Mapped[str] = mapped_column(String, nullable=False, default='访客')
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=_utcnow)
