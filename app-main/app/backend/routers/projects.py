import json
import logging
from datetime import date, datetime
from typing import Optional

from core.database import get_db
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator
from services.project_versions import ProjectVersionsService
from services.projects import ProjectsService
from sqlalchemy.ext.asyncio import AsyncSession
from dependencies.auth import get_current_user
from schemas.auth import UserResponse

logger = logging.getLogger(__name__)


router = APIRouter(prefix="/api/v1/entities/projects", tags=["projects"])


class ProjectsData(BaseModel):
    name: str
    prompt: str
    kind: str
    accent: str
    model: str
    files_json: str
    messages_json: str
    steps_json: str
    tokens: int


class ProjectsUpdateData(BaseModel):
    # 重命名走局部更新（exclude_unset=True）；名称去空白后不能为空，80 字符兜底
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    prompt: Optional[str] = None
    kind: Optional[str] = None
    accent: Optional[str] = None
    model: Optional[str] = None
    files_json: Optional[str] = None
    messages_json: Optional[str] = None
    steps_json: Optional[str] = None
    tokens: Optional[int] = None

    @field_validator("name")
    @classmethod
    def _normalize_name(cls, value: Optional[str]) -> str:
        # 显式传 null 也视为非法：name 是必填列，不能被清空
        if value is None:
            raise ValueError("项目名不能为空")
        name = value.strip()
        if not name:
            raise ValueError("项目名不能为空")
        return name


class ProjectsResponse(BaseModel):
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


class ProjectsListResponse(BaseModel):
    items: list[ProjectsResponse]
    total: int
    skip: int
    limit: int


def parse_query(value: str | None) -> dict | None:
    if not value:
        return None
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Invalid query JSON") from exc
    if not isinstance(parsed, dict):
        raise HTTPException(status_code=400, detail="Query must be a JSON object")
    return parsed


@router.get("", response_model=ProjectsListResponse)
async def query_items(
    query: str | None = Query(None),
    sort: str | None = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=2000),
    fields: str | None = Query(None),
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ProjectsService(db).get_list(
            skip=skip, limit=limit, query=parse_query(query), sort=sort, user_id=str(current_user.id)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/all", response_model=ProjectsListResponse)
async def query_all_items(
    query: str | None = Query(None),
    sort: str | None = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=2000),
    fields: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ProjectsService(db).get_list(
            skip=skip, limit=limit, query=parse_query(query), sort=sort
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/{item_id}", response_model=ProjectsResponse)
async def get_item(
    item_id: int,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await ProjectsService(db).get_by_id(item_id, str(current_user.id))
    if item is None:
        raise HTTPException(status_code=404, detail="Projects not found")
    return item


@router.post("", response_model=ProjectsResponse, status_code=201)
async def create_item(
    data: ProjectsData,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await ProjectsService(db).create(data.model_dump(exclude_unset=True), str(current_user.id))
    # §8.2 首版建点：项目首次生成（create）时建 v1；失败只记日志，不影响创建结果
    try:
        actor = (current_user.name or current_user.email or "访客").strip() or "访客"
        await ProjectVersionsService(db).create_version(
            item.id,
            str(current_user.id),
            change_source="create",
            change_summary=f"创建项目 · {item.prompt}",
            created_by=actor,
        )
    except Exception:  # noqa: BLE001 - 建点失败不得影响创建主流程
        logger.exception("首版建点失败 project=%s", item.id)
    return item


@router.put("/{item_id}", response_model=ProjectsResponse)
async def update_item(
    item_id: int,
    data: ProjectsUpdateData,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await ProjectsService(db).update(
        item_id, data.model_dump(exclude_unset=True), str(current_user.id)
    )
    if item is None:
        raise HTTPException(status_code=404, detail="Projects not found")
    return item


@router.delete("/{item_id}")
async def delete_item(
    item_id: int,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    deleted = await ProjectsService(db).delete(item_id, str(current_user.id))
    if not deleted:
        raise HTTPException(status_code=404, detail="Projects not found")
    return {"id": item_id, "deleted": True}
