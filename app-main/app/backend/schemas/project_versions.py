from datetime import datetime, timezone
from typing import Any, Optional

from pydantic import BaseModel, field_serializer
from schemas.publish import ProjectDTO


def _iso_utc(value: Optional[datetime]) -> Optional[str]:
    """SQLite 存的是 naive UTC，统一按 UTC 输出，避免前端按本地时区解析。"""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


class VersionDTO(BaseModel):
    """版本列表项：不含文件内容，文件走详情接口。"""

    version: int
    created_at: Optional[datetime] = None
    change_source: str
    change_summary: str
    created_by: str
    file_count: int
    total_bytes: int
    current: bool = False

    @field_serializer("created_at")
    def _serialize_times(self, value: Optional[datetime]) -> Optional[str]:
        return _iso_utc(value)


class VersionDetailDTO(VersionDTO):
    files: list[dict[str, Any]]


class VersionList(BaseModel):
    items: list[VersionDTO]
    total: int


class RestoreResult(BaseModel):
    project: ProjectDTO
    version: VersionDTO
