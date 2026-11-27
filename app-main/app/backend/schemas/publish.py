from datetime import datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, field_serializer

PublishVisibility = Literal["public", "unlisted"]


def _iso_utc(value: Optional[datetime]) -> Optional[str]:
    """SQLite 存的是 naive UTC，统一按 UTC 输出，避免前端按本地时区解析。"""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


class PublishRequest(BaseModel):
    title: Optional[str] = None
    slug: Optional[str] = None
    visibility: Optional[PublishVisibility] = None
    note: Optional[str] = None


class PublishSettingsRequest(BaseModel):
    title: Optional[str] = None
    slug: Optional[str] = None
    visibility: Optional[PublishVisibility] = None


class VersionRef(BaseModel):
    version: int


class SiteDTO(BaseModel):
    project_id: int
    project_name: str
    project_exists: bool
    slug: str
    url: str
    title: str
    status: str
    visibility: str
    current_version: Optional[int] = None
    published_at: Optional[datetime] = None
    has_unpublished_changes: bool = False
    version_count: int = 0
    created_at: Optional[datetime] = None

    @field_serializer("published_at", "created_at")
    def _serialize_times(self, value: Optional[datetime]) -> Optional[str]:
        return _iso_utc(value)


class VersionDTO(BaseModel):
    version: int
    file_count: int
    total_bytes: int
    entry_path: str = "index.html"
    note: Optional[str] = None
    created_at: Optional[datetime] = None
    current: bool = False

    @field_serializer("created_at")
    def _serialize_times(self, value: Optional[datetime]) -> Optional[str]:
        return _iso_utc(value)


class PublishResult(BaseModel):
    site: SiteDTO
    version: VersionDTO
    created: bool
    unchanged: bool
    cancelled_rollback: bool = False
    url: str


class SiteDetail(BaseModel):
    site: SiteDTO
    versions: list[VersionDTO]


class SiteList(BaseModel):
    items: list[SiteDTO]
    total: int


class SlugAvailability(BaseModel):
    slug: str
    available: bool
    reason: Optional[str] = None


class ProjectDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    prompt: str
    kind: str
    accent: str
    model: str
    files_json: str
    messages_json: str
    steps_json: str
    tokens: int
    user_id: str
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class RestoreResult(BaseModel):
    project: ProjectDTO
    site: SiteDTO
