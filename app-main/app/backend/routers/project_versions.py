"""项目历史版本（草稿域）路由。

全部接口校验 `user_id` 归属（沿用 ProjectsService.get_by_id 模式），
路径与《项目历史版本功能技术方案》§8.4 一致：

- GET    /api/v1/projects/{project_id}/versions
- GET    /api/v1/projects/{project_id}/versions/{version_no}
- POST   /api/v1/projects/{project_id}/versions/{version_no}/restore
- DELETE /api/v1/projects/{project_id}/versions/{version_no}（仅非当前版本）
"""

from core.database import get_db
from dependencies.auth import get_current_user
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from schemas.auth import UserResponse
from schemas.project_versions import RestoreResult, VersionDetailDTO, VersionList
from services.project_versions import (
    DEFAULT_ACTOR,
    DEFAULT_LIST_LIMIT,
    ProjectVersionError,
    ProjectVersionsService,
)
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter(prefix="/api/v1/projects", tags=["project-versions"])


def _actor(current_user: UserResponse) -> str:
    """提交人展示名：用户名优先，其次邮箱，访客回退为「访客」。"""
    return (current_user.name or current_user.email or DEFAULT_ACTOR).strip() or DEFAULT_ACTOR


def _http_error(exc: ProjectVersionError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


@router.get("/{project_id}/versions", response_model=VersionList)
async def list_versions(
    project_id: int,
    limit: int = Query(DEFAULT_LIST_LIMIT, ge=1, le=50),
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ProjectVersionsService(db).list_versions(project_id, str(current_user.id), limit)
    except ProjectVersionError as exc:
        raise _http_error(exc) from exc


@router.get("/{project_id}/versions/{version_no}", response_model=VersionDetailDTO)
async def get_version(
    project_id: int,
    version_no: int,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ProjectVersionsService(db).get_version(project_id, str(current_user.id), version_no)
    except ProjectVersionError as exc:
        raise _http_error(exc) from exc


@router.post("/{project_id}/versions/{version_no}/restore", response_model=RestoreResult)
async def restore_version(
    project_id: int,
    version_no: int,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ProjectVersionsService(db).restore(
            project_id, str(current_user.id), version_no, _actor(current_user)
        )
    except ProjectVersionError as exc:
        raise _http_error(exc) from exc


@router.delete("/{project_id}/versions/{version_no}", status_code=204)
async def delete_version(
    project_id: int,
    version_no: int,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        await ProjectVersionsService(db).delete_version(project_id, str(current_user.id), version_no)
    except ProjectVersionError as exc:
        raise _http_error(exc) from exc
    return Response(status_code=204)
