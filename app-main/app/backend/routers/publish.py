"""应用发布（Publish）路由。

- `api_router`：管理端，前缀 `/api/v1/publish`，全部需要登录
- `public_router`：公开端，无前缀，托管 `/s/{slug}/...`

注意：`main.py` 的 `include_routers_from_package` 只识别模块级 `router` /
`admin_router`，且支持 list 形式，因此必须暴露 `router = [api_router, public_router]`。
"""

from typing import Optional

from core.database import get_db
from dependencies.auth import get_current_user
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from schemas.auth import UserResponse
from schemas.publish import (
    PublishRequest,
    PublishResult,
    PublishSettingsRequest,
    RestoreResult,
    SiteDetail,
    SiteDTO,
    SiteList,
    SlugAvailability,
    VersionRef,
)
from services.publish import (
    PublishError,
    PublishService,
    public_security_headers,
)
from sqlalchemy.ext.asyncio import AsyncSession

api_router = APIRouter(prefix="/api/v1/publish", tags=["publish"])
# redirect_slashes=False：/s/{slug} 的 308 由下面的显式路由负责，
# 避免 FastAPI 默认的 307 抢先处理。
public_router = APIRouter(tags=["publish-public"], redirect_slashes=False)

# main.py 自动发现依赖这两个名字之一，且只有 list 形式才能同时注册两个 router
router = [api_router, public_router]


def _http_error(exc: PublishError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


# ---------------------------------------------------------------------------
# 管理端（全部需要登录，所有查询都带 user_id）
# ---------------------------------------------------------------------------


@api_router.get("/sites", response_model=SiteList)
async def list_sites(
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await PublishService(db).list_sites(str(current_user.id), request)
    except PublishError as exc:
        raise _http_error(exc) from exc


@api_router.get("/projects/{project_id}", response_model=SiteDetail)
async def get_project_site(
    project_id: int,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await PublishService(db).detail(project_id, str(current_user.id), request)
    except PublishError as exc:
        raise _http_error(exc) from exc


@api_router.post("/projects/{project_id}/publish", response_model=PublishResult)
async def publish_project(
    project_id: int,
    request: Request,
    payload: Optional[PublishRequest] = None,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await PublishService(db).publish(
            project_id, str(current_user.id), payload or PublishRequest(), request
        )
    except PublishError as exc:
        raise _http_error(exc) from exc


@api_router.patch("/projects/{project_id}", response_model=SiteDTO)
async def update_project_site(
    project_id: int,
    payload: PublishSettingsRequest,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await PublishService(db).update_settings(
            project_id, str(current_user.id), payload, request
        )
    except PublishError as exc:
        raise _http_error(exc) from exc


@api_router.post("/projects/{project_id}/rollback", response_model=SiteDTO)
async def rollback_project_site(
    project_id: int,
    payload: VersionRef,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await PublishService(db).rollback(
            project_id, str(current_user.id), payload.version, request
        )
    except PublishError as exc:
        raise _http_error(exc) from exc


@api_router.post("/projects/{project_id}/restore", response_model=RestoreResult)
async def restore_project_draft(
    project_id: int,
    payload: VersionRef,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await PublishService(db).restore(
            project_id, str(current_user.id), payload.version, request
        )
    except PublishError as exc:
        raise _http_error(exc) from exc


@api_router.post("/projects/{project_id}/unpublish", response_model=SiteDTO)
async def unpublish_project_site(
    project_id: int,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await PublishService(db).unpublish(project_id, str(current_user.id), request)
    except PublishError as exc:
        raise _http_error(exc) from exc


@api_router.delete("/projects/{project_id}/site", status_code=204)
async def delete_project_site(
    project_id: int,
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        await PublishService(db).delete_site(project_id, str(current_user.id))
    except PublishError as exc:
        raise _http_error(exc) from exc
    return Response(status_code=204)


@api_router.get("/slug-available", response_model=SlugAvailability)
async def check_slug_available(
    slug: str = Query(..., min_length=1, max_length=64),
    project_id: Optional[int] = Query(None),
    current_user: UserResponse = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await PublishService(db).slug_available(slug, project_id)


# ---------------------------------------------------------------------------
# 公开端（匿名只读，全部响应都带安全头）
# ---------------------------------------------------------------------------

_PUBLIC_ERROR_PAGE = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>{title}</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1115;color:#e6e8eb;font-family:system-ui,-apple-system,'Segoe UI',sans-serif">
<div style="text-align:center;padding:24px">
<h1 style="font-size:20px;font-weight:600;margin:0 0 8px">{title}</h1>
<p style="margin:0;font-size:14px;color:#9aa4b2">{message}</p>
</div>
</body>
</html>"""


def _public_error(status_code: int, request: Request, title: str, message: str) -> Response:
    headers = public_security_headers(request)
    headers["X-Robots-Tag"] = "noindex, nofollow"
    headers["Content-Type"] = "text/html; charset=utf-8"
    return Response(
        content=_PUBLIC_ERROR_PAGE.format(title=title, message=message),
        status_code=status_code,
        headers=headers,
    )


def _etag_matches(header: Optional[str], etag: str) -> bool:
    if not header:
        return False
    target = etag.removeprefix("W/").strip()
    for candidate in header.split(","):
        if candidate.strip().removeprefix("W/").strip() == target:
            return True
    return False


async def _serve_public(
    request: Request,
    slug: str,
    file_path: str,
    db: AsyncSession,
    head_only: bool,
) -> Response:
    service = PublishService(db)
    try:
        resolved = await service.resolve_public(slug, file_path)
    except PublishError as exc:
        if exc.status_code == 503:
            return _public_error(503, request, "页面暂不可访问", "该页面暂未开放访问")
        return _public_error(404, request, "页面不存在", "你访问的页面不存在或已下线")

    site = resolved["site"]
    path = resolved["path"]
    etag = service.etag_for(site, path)

    headers = public_security_headers(request)
    headers["ETag"] = etag
    if site.visibility != "public" or site.status != "active":
        headers["X-Robots-Tag"] = "noindex, nofollow"

    if _etag_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=headers)

    raw = resolved["content"].encode("utf-8")
    headers["Content-Type"] = resolved["content_type"]
    headers["Content-Length"] = str(len(raw))
    if head_only:
        return Response(content=b"", status_code=200, headers=headers)
    return Response(content=raw, status_code=200, headers=headers)


@public_router.get("/s/{slug}", include_in_schema=False)
async def public_redirect(slug: str, request: Request):
    """补齐尾部斜杠：否则 `./style.css` 会被解析成 `/s/style.css`。"""
    suffix = f"?{request.url.query}" if request.url.query else ""
    headers = public_security_headers(request)
    headers["Cache-Control"] = "no-cache"
    return RedirectResponse(url=f"/s/{slug}/{suffix}", status_code=308, headers=headers)


@public_router.api_route("/s/{slug}/", methods=["GET", "HEAD"], include_in_schema=False)
async def public_entry(
    slug: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    return await _serve_public(request, slug, "", db, request.method.upper() == "HEAD")


@public_router.api_route("/s/{slug}/{file_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
async def public_file(
    slug: str,
    file_path: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    return await _serve_public(request, slug, file_path, db, request.method.upper() == "HEAD")
