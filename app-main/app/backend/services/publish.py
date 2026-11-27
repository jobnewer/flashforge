"""应用发布（Publish）服务层。

按《应用发布功能技术方案》实现：
- 发布 = 不可变快照 + 指针（published_sites.current_version_id）
- 版本内容用 sha256 判等，保证重复发布幂等
- 公开端只做快照内精确路径匹配，不做文件系统拼接
"""

from __future__ import annotations

import hashlib
import json
import logging
import random
import re
import time
import unicodedata
from datetime import datetime, timezone
from typing import Any, Optional
from urllib.parse import unquote, urlsplit

from core.config import settings
from models.projects import Projects
from models.published import PublishedSite, PublishedVersion
from schemas.publish import ProjectDTO, SiteDTO, VersionDTO
from services.projects import ProjectsService
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

SLUG_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")
SLUG_MIN_LENGTH = 3
SLUG_MAX_LENGTH = 48
SLUG_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz"
RESERVED_SLUGS = {
    "s",
    "api",
    "admin",
    "login",
    "logout",
    "auth",
    "health",
    "static",
    "assets",
    "pub",
    "blog",
    "docs",
    "published",
    "publish",
    "project",
    "build",
    "templates",
    "usage",
    "community",
    "sitemap.xml",
    "robots.txt",
}

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
}

SANDBOX_DIRECTIVES = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock"

# 进程内滑动窗口限流（多实例部署会放宽 N 倍，可接受）
_write_hits: dict[str, list[float]] = {}


class PublishError(Exception):
    """带 HTTP 状态码的业务错误，由路由层转换为 HTTPException。"""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# 路径 / 内容 校验
# ---------------------------------------------------------------------------


def normalize_rel_path(raw: str) -> Optional[str]:
    """归一化快照内的相对路径；非法返回 None（绝对路径、反斜杠、..、空字节）。"""
    if not isinstance(raw, str):
        return None
    path = raw.replace("\\", "/").strip()
    while path.startswith("./"):
        path = path[2:]
    if not path or path.startswith("/") or "\x00" in path:
        return None
    parts = [segment for segment in path.split("/") if segment not in ("", ".")]
    if not parts or any(segment == ".." for segment in parts):
        return None
    return "/".join(parts)


def normalize_request_path(raw: str) -> Optional[str]:
    """归一化公开请求路径（先解码、再统一分隔符），非法返回 None。"""
    path = unquote(raw or "").replace("\\", "/")
    if path.startswith("/") or "\x00" in path:
        return None
    parts = [segment for segment in path.split("/") if segment not in ("", ".")]
    if any(segment == ".." for segment in parts):
        return None
    return "/".join(parts)


def normalize_files(raw_files: Any) -> list[dict[str, str]]:
    if not isinstance(raw_files, list):
        raise PublishError(422, "产物文件列表格式不正确，无法发布")
    normalized: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw_files:
        if not isinstance(item, dict):
            raise PublishError(422, "产物文件条目格式不正确，无法发布")
        raw_path = item.get("path")
        content = item.get("content")
        if not isinstance(raw_path, str) or not isinstance(content, str):
            raise PublishError(422, "产物文件缺少 path/content 字段，无法发布")
        path = normalize_rel_path(raw_path)
        if path is None:
            raise PublishError(422, f"产物中存在非法文件路径：{raw_path}")
        if path in seen:
            raise PublishError(422, f"产物中存在重复路径：{path}")
        seen.add(path)
        language = item.get("language")
        normalized.append(
            {
                "path": path,
                "language": language if isinstance(language, str) else "",
                "content": content,
            }
        )
    return normalized


def build_snapshot(raw_files: Any) -> tuple[list[dict[str, str]], str, int, int]:
    """校验发布产物，返回 (归一化文件, 入口路径, 文件数, UTF-8 总字节)。"""
    files = normalize_files(raw_files)
    entry = next((item["path"] for item in files if item["path"].lower() == "index.html"), None)
    if entry is None:
        raise PublishError(422, "当前产物没有根路径的 index.html，无法作为静态站点发布")
    if len(files) > settings.publish_max_files:
        raise PublishError(413, f"发布内容超过 {settings.publish_max_files} 个文件限制")
    total_bytes = 0
    for item in files:
        size = len(item["content"].encode("utf-8"))
        if size > settings.publish_max_file_bytes:
            raise PublishError(413, f"文件 {item['path']} 超过单文件大小限制")
        total_bytes += size
    if total_bytes > settings.publish_max_total_bytes:
        raise PublishError(413, "发布内容超过 5MB 限制")
    return files, entry, len(files), total_bytes


def compute_files_hash(files: list[dict[str, str]]) -> str:
    digest = hashlib.sha256()
    for item in sorted(files, key=lambda entry: entry["path"]):
        digest.update(item["path"].encode("utf-8"))
        digest.update(b"\x00")
        digest.update(item["content"].encode("utf-8"))
        digest.update(b"\x00")
    return digest.hexdigest()


def parse_project_files(files_json: Optional[str]) -> list[Any]:
    try:
        parsed = json.loads(files_json or "[]")
    except (TypeError, ValueError):
        return []
    return parsed if isinstance(parsed, list) else []


def draft_files_hash(files_json: Optional[str]) -> Optional[str]:
    """草稿内容 hash；产物不合法时返回 None（视为与线上不同）。"""
    try:
        files = normalize_files(parse_project_files(files_json))
    except PublishError:
        return None
    return compute_files_hash(files)


# ---------------------------------------------------------------------------
# slug
# ---------------------------------------------------------------------------


def slugify(title: str) -> str:
    base = unicodedata.normalize("NFKD", title.lower()).encode("ascii", "ignore").decode("ascii")
    base = re.sub(r"[^a-z0-9]+", "-", base).strip("-")
    return base[:32].strip("-") or "app"


def random_suffix(length: int = 6) -> str:
    return "".join(random.choice(SLUG_ALPHABET) for _ in range(length))


def generate_slug(title: str) -> str:
    return f"{slugify(title)}-{random_suffix()}"


def validate_slug(slug: str) -> Optional[str]:
    if not slug:
        return "请填写访问路径"
    if len(slug) < SLUG_MIN_LENGTH or len(slug) > SLUG_MAX_LENGTH:
        return f"访问路径长度需为 {SLUG_MIN_LENGTH} ~ {SLUG_MAX_LENGTH} 个字符"
    if not SLUG_PATTERN.match(slug):
        return "访问路径只能包含小写字母、数字与中划线，且首尾不能为中划线"
    if "--" in slug:
        return "访问路径不能包含连续的中划线"
    if slug.isdigit():
        return "访问路径不能是纯数字"
    if slug in RESERVED_SLUGS:
        return "该访问路径为系统保留字，请换一个"
    return None


# ---------------------------------------------------------------------------
# 源 / 安全头
# ---------------------------------------------------------------------------


# 反代连到后端时使用的内网地址；这类 origin 对浏览器不可达，不能用来拼对外链接
INTERNAL_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "::1"}


def _origin_parts(origin: str) -> Optional[tuple[str, str, Optional[int]]]:
    if not origin:
        return None
    try:
        parsed = urlsplit(origin.strip())
        port = parsed.port
    except ValueError:
        # 端口非法（如 "http://host:abc"），按不可解析处理
        return None
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").lower()
    if not scheme or not host:
        return None
    if port is None:
        port = 443 if scheme == "https" else 80 if scheme == "http" else None
    return scheme, host, port


def _format_origin(scheme: str, host: str, port: Optional[int]) -> str:
    default_port = 443 if scheme == "https" else 80
    host_part = f"[{host}]" if ":" in host else host
    if port in (None, default_port):
        return f"{scheme}://{host_part}"
    return f"{scheme}://{host_part}:{port}"


def _first_header(request: Any, name: str) -> str:
    headers = getattr(request, "headers", None) or {}
    return (headers.get(name) or "").split(",")[0].strip()


def _browser_host(request: Any) -> Optional[str]:
    """浏览器实际访问的主机名（X-Forwarded-Host / Origin / Referer 中第一个非内网主机）。"""
    candidates: list[str] = []
    forwarded_host = _first_header(request, "x-forwarded-host")
    if forwarded_host:
        proto = _first_header(request, "x-forwarded-proto") or "http"
        candidates.append(f"{proto}://{forwarded_host}")
    candidates.extend(_first_header(request, name) for name in ("origin", "referer"))
    for candidate in candidates:
        parts = _origin_parts(candidate)
        if parts is not None and parts[1] not in INTERNAL_HOSTS:
            return parts[1]
    return None


def origins_equal(left: str, right: str) -> bool:
    left_parts = _origin_parts(left)
    right_parts = _origin_parts(right)
    return left_parts is not None and left_parts == right_parts


def request_origin(request: Any) -> str:
    return f"{request.url.scheme}://{request.url.netloc}"


def site_public_url(slug: str, request: Any) -> str:
    """发布站点的对外访问链接。

    优先级：PUBLIC_SITE_ORIGIN > 请求自身的 origin > 浏览器主机名 + 后端端口。

    最后一条用于反向代理场景：代理（如 Vite 的 changeOrigin）会把 Host 改写成
    127.0.0.1:8000，直接拼出来就是 http://localhost:8000/s/xxx/，只有服务器
    自己打得开。公开站点本来就由后端直出，所以端口沿用 base_url，只把内网主机名
    换成浏览器实际访问的那个。需要完全控制时请配置 PUBLIC_SITE_ORIGIN。
    """
    configured = (settings.public_site_origin or "").strip().rstrip("/")
    if configured:
        return f"{configured}/s/{slug}/"

    parts = _origin_parts(str(request.base_url))
    if parts is None:
        return f"{str(request.base_url).rstrip('/')}/s/{slug}/"

    scheme, host, port = parts
    if host in INTERNAL_HOSTS:
        browser_host = _browser_host(request)
        if browser_host:
            host = browser_host

    return f"{_format_origin(scheme, host, port)}/s/{slug}/"


def is_request_on_public_origin(request: Any) -> bool:
    public_netloc = urlsplit((settings.public_site_origin or "").strip()).netloc.lower()
    return bool(public_netloc) and request.url.netloc.lower() == public_netloc


def public_security_headers(request: Any) -> dict[str, str]:
    """按请求 Host 动态决定是否下发 allow-same-origin（禁止主站 Host 拿到它）。"""
    same_site = origins_equal(request_origin(request), settings.main_site_origin)
    allow_same_origin = (
        not same_site
        and is_request_on_public_origin(request)
        and bool(settings.publish_sandbox_allow_same_origin)
    )
    sandbox = SANDBOX_DIRECTIVES
    if allow_same_origin:
        sandbox = f"{sandbox} allow-same-origin"
    return {
        "Content-Security-Policy": sandbox,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "Cache-Control": "no-cache",
    }


def content_type_for(path: str) -> str:
    lowered = path.lower()
    for extension, content_type in MIME_TYPES.items():
        if lowered.endswith(extension):
            return content_type
    return "application/octet-stream"


def log_publish_startup_warnings() -> None:
    """启动一致性检查：同源 + allow-same-origin 是禁止组合。"""
    if (settings.public_site_origin or "") and not settings.main_site_origin:
        logger.warning(
            "PUBLISH: MAIN_SITE_ORIGIN 未配置，所有请求都会按主站同源处理（不下发 allow-same-origin）"
        )
    if settings.publish_sandbox_allow_same_origin:
        same_site = origins_equal(settings.public_site_origin, settings.main_site_origin)
        no_public_origin = not (settings.public_site_origin or "").strip()
        if same_site or no_public_origin:
            settings.publish_sandbox_allow_same_origin = False
            logger.error(
                "PUBLISH: 公开站点与主站同源（或 PUBLIC_SITE_ORIGIN 为空），"
                "已强制关闭 allow-same-origin；对外公开必须使用独立子域"
            )
    if settings.publish_enabled and settings.publish_public_enabled and not (settings.public_site_origin or "").strip():
        logger.warning(
            "PUBLISH: PUBLIC_SITE_ORIGIN 未配置，公开页正以同域 sandbox 形态输出，仅适合内测；"
            "对外公开需要独立子域"
        )


def _require_write_enabled() -> None:
    if not settings.publish_enabled:
        raise PublishError(503, "发布功能暂未开放")


def _require_public_enabled() -> None:
    if not settings.publish_public_enabled:
        raise PublishError(503, "该页面暂不可访问")


def _check_rate_limit(user_id: str) -> None:
    limit = max(int(settings.publish_rate_limit_per_minute), 1)
    now = time.monotonic()
    hits = [stamp for stamp in _write_hits.get(user_id, []) if now - stamp < 60]
    if len(hits) >= limit:
        _write_hits[user_id] = hits
        raise PublishError(429, "操作过于频繁，请稍后再试")
    hits.append(now)
    _write_hits[user_id] = hits


# ---------------------------------------------------------------------------
# 服务
# ---------------------------------------------------------------------------


class PublishService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------ 查询 ------------------------------

    async def _get_project(self, project_id: int, user_id: str) -> Projects:
        project = await ProjectsService(self.db).get_by_id(project_id, user_id)
        if project is None:
            raise PublishError(404, "项目不存在或不属于当前用户")
        return project

    async def _get_site(self, project_id: int, user_id: str) -> Optional[PublishedSite]:
        result = await self.db.execute(
            select(PublishedSite).where(
                PublishedSite.project_id == project_id,
                PublishedSite.user_id == user_id,
            )
        )
        return result.scalar_one_or_none()

    async def _site_by_slug(self, slug: str) -> Optional[PublishedSite]:
        result = await self.db.execute(select(PublishedSite).where(PublishedSite.slug == slug))
        return result.scalar_one_or_none()

    async def _project_exists(self, project_id: int) -> bool:
        result = await self.db.execute(select(Projects.id).where(Projects.id == project_id))
        return result.scalar_one_or_none() is not None

    async def _version_by_id(self, version_id: Optional[int]) -> Optional[PublishedVersion]:
        if version_id is None:
            return None
        result = await self.db.execute(select(PublishedVersion).where(PublishedVersion.id == version_id))
        return result.scalar_one_or_none()

    async def _version_by_no(self, site_id: int, version_no: int) -> Optional[PublishedVersion]:
        result = await self.db.execute(
            select(PublishedVersion).where(
                PublishedVersion.site_id == site_id,
                PublishedVersion.version_no == version_no,
            )
        )
        return result.scalar_one_or_none()

    async def _version_by_hash(self, site_id: int, files_hash: str) -> Optional[PublishedVersion]:
        result = await self.db.execute(
            select(PublishedVersion).where(
                PublishedVersion.site_id == site_id,
                PublishedVersion.files_hash == files_hash,
            )
        )
        return result.scalar_one_or_none()

    async def _versions(self, site_id: int) -> list[PublishedVersion]:
        result = await self.db.execute(
            select(PublishedVersion)
            .where(PublishedVersion.site_id == site_id)
            .order_by(PublishedVersion.version_no.desc())
        )
        return list(result.scalars().all())

    async def _site_count(self, user_id: str) -> int:
        result = await self.db.execute(
            select(func.count()).select_from(PublishedSite).where(PublishedSite.user_id == user_id)
        )
        return int(result.scalar_one())

    async def _slug_taken(self, slug: str, project_id: Optional[int] = None) -> bool:
        statement = select(PublishedSite.id).where(PublishedSite.slug == slug)
        if project_id is not None:
            statement = statement.where(PublishedSite.project_id != project_id)
        result = await self.db.execute(statement)
        return result.scalar_one_or_none() is not None

    async def _allocate_slug(self, title: str) -> str:
        for _ in range(5):
            candidate = generate_slug(title)
            if not await self._slug_taken(candidate):
                return candidate
        raise PublishError(409, "无法生成可用的访问路径，请手动填写")

    # ------------------------------ DTO ------------------------------

    def _site_dto(
        self,
        site: PublishedSite,
        project: Optional[Projects],
        request: Any,
        version_count: int = 0,
        current_version: Optional[int] = None,
    ) -> SiteDTO:
        draft_hash = draft_files_hash(project.files_json) if project is not None else None
        return SiteDTO(
            project_id=site.project_id,
            project_name=project.name if project is not None else site.title,
            project_exists=project is not None,
            slug=site.slug,
            url=site_public_url(site.slug, request),
            title=site.title,
            status=site.status,
            visibility=site.visibility,
            current_version=current_version,
            published_at=site.published_at,
            has_unpublished_changes=(
                project is not None
                and (draft_hash is None or draft_hash != site.published_files_hash)
            ),
            version_count=version_count,
            created_at=site.created_at,
        )

    @staticmethod
    def _version_dto(version: PublishedVersion, current_version_id: Optional[int]) -> VersionDTO:
        return VersionDTO(
            version=version.version_no,
            file_count=version.file_count,
            total_bytes=version.total_bytes,
            entry_path=version.entry_path,
            note=version.note,
            created_at=version.created_at,
            current=version.id == current_version_id,
        )

    # ------------------------------ 管理端 ------------------------------

    async def list_sites(self, user_id: str, request: Any) -> dict[str, Any]:
        result = await self.db.execute(
            select(PublishedSite, Projects)
            .outerjoin(Projects, Projects.id == PublishedSite.project_id)
            .where(PublishedSite.user_id == user_id)
            .order_by(PublishedSite.published_at.desc())
        )
        rows = list(result.all())
        counts: dict[int, int] = {}
        if rows:
            site_ids = [site.id for site, _project in rows]
            count_rows = await self.db.execute(
                select(PublishedVersion.site_id, func.count())
                .where(PublishedVersion.site_id.in_(site_ids))
                .group_by(PublishedVersion.site_id)
            )
            counts = {site_id: int(total) for site_id, total in count_rows.all()}
        items: list[SiteDTO] = []
        for site, project in rows:
            current = await self._version_by_id(site.current_version_id)
            items.append(
                self._site_dto(
                    site,
                    project,
                    request,
                    version_count=counts.get(site.id, 0),
                    current_version=current.version_no if current is not None else None,
                )
            )
        return {"items": items, "total": len(items)}

    async def detail(self, project_id: int, user_id: str, request: Any) -> dict[str, Any]:
        project = await self._get_project(project_id, user_id)
        site = await self._get_site(project_id, user_id)
        if site is None:
            raise PublishError(404, "该项目尚未发布")
        versions = await self._versions(site.id)
        current = next((item for item in versions if item.id == site.current_version_id), None)
        return {
            "site": self._site_dto(
                site,
                project,
                request,
                version_count=len(versions),
                current_version=current.version_no if current is not None else None,
            ),
            "versions": [self._version_dto(item, site.current_version_id) for item in versions],
        }

    async def publish(self, project_id: int, user_id: str, payload: Any, request: Any) -> dict[str, Any]:
        _require_write_enabled()
        _check_rate_limit(user_id)

        project = await self._get_project(project_id, user_id)
        files, entry_path, file_count, total_bytes = build_snapshot(parse_project_files(project.files_json))
        files_hash = compute_files_hash(files)
        files_json = json.dumps(files, ensure_ascii=False, separators=(",", ":"))
        now = utcnow()

        site = await self._get_site(project_id, user_id)
        created = site is None
        title = (payload.title or (site.title if site is not None else project.name) or project.name).strip()[:120]
        visibility = payload.visibility or (site.visibility if site is not None else "unlisted")
        desired_slug = (payload.slug or "").strip() or None

        if desired_slug is not None:
            reason = validate_slug(desired_slug)
            if reason:
                raise PublishError(422, reason)
            if await self._slug_taken(desired_slug, project_id):
                raise PublishError(409, "该访问路径已被占用，请换一个")

        if site is None:
            if await self._site_count(user_id) >= int(settings.publish_max_sites_per_user):
                raise PublishError(409, "发布站点数量已达上限，请先下线并删除不再使用的站点")
            site = PublishedSite(
                project_id=project_id,
                user_id=user_id,
                slug=desired_slug or await self._allocate_slug(title),
                title=title,
                status="active",
                visibility=visibility,
                current_version_id=None,
                published_files_hash=None,
                published_at=now,
            )
            self.db.add(site)
            try:
                await self.db.flush()
            except IntegrityError:
                await self.db.rollback()
                site = await self._get_site(project_id, user_id)
                if site is None:
                    raise PublishError(409, "站点创建冲突，请重试")
                created = False
        else:
            if desired_slug is not None and desired_slug != site.slug:
                site.slug = desired_slug

        site.title = title
        site.visibility = visibility
        site.status = "active"
        site.published_at = now

        previous_hash = site.published_files_hash
        unchanged = False
        cancelled_rollback = False
        version_is_new = False
        version: Optional[PublishedVersion] = await self._version_by_hash(site.id, files_hash)

        if version is None:
            for _attempt in range(2):
                max_no_result = await self.db.execute(
                    select(func.max(PublishedVersion.version_no)).where(
                        PublishedVersion.site_id == site.id
                    )
                )
                max_no = int(max_no_result.scalar_one() or 0)
                candidate = PublishedVersion(
                    site_id=site.id,
                    version_no=max_no + 1,
                    files_json=files_json,
                    files_hash=files_hash,
                    entry_path=entry_path,
                    file_count=file_count,
                    total_bytes=total_bytes,
                    note=(payload.note or None),
                    created_by=user_id,
                    created_at=now,
                )
                self.db.add(candidate)
                try:
                    await self.db.flush()
                    version = candidate
                    version_is_new = True
                    break
                except IntegrityError:
                    # 并发同内容/同版本号：必须先回滚，否则后续查询全部失败
                    await self.db.rollback()
                    site = await self._get_site(project_id, user_id)
                    if site is None:
                        raise PublishError(409, "发布冲突，请重试")
                    project = await self._get_project(project_id, user_id)
                    # 回滚会丢弃本事务内的元数据改动，重新应用
                    if desired_slug is not None:
                        site.slug = desired_slug
                    site.title = title
                    site.visibility = visibility
                    site.status = "active"
                    site.published_at = now
                    version = await self._version_by_hash(site.id, files_hash)
                    if version is not None:
                        break
            if version is None:
                raise PublishError(409, "发布冲突，请重试")

        if not version_is_new:
            unchanged = previous_hash == files_hash and site.current_version_id == version.id
            cancelled_rollback = not unchanged and previous_hash is not None

        if not unchanged:
            site.current_version_id = version.id
            site.published_files_hash = version.files_hash

        try:
            await self.db.flush()
            # 先更新指针再清理旧版本，避免指针指向已删除行
            await self._apply_retention(site)
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise PublishError(409, "该访问路径已被占用，请换一个") from exc

        await self.db.refresh(site)
        versions = await self._versions(site.id)
        current = next((item for item in versions if item.id == site.current_version_id), version)
        dto = self._site_dto(
            site,
            project,
            request,
            version_count=len(versions),
            current_version=current.version_no,
        )
        logger.info(
            "publish: site_id=%s project_id=%s user_id=%s version=%s bytes=%s status=%s unchanged=%s",
            site.id,
            site.project_id,
            user_id,
            current.version_no,
            total_bytes,
            site.status,
            unchanged,
        )
        return {
            "site": dto,
            "version": self._version_dto(current, site.current_version_id),
            "created": created,
            "unchanged": unchanged,
            "cancelled_rollback": cancelled_rollback,
            "url": dto.url,
        }

    async def _apply_retention(self, site: PublishedSite) -> None:
        keep = max(int(settings.publish_versions_keep), 2)
        versions = await self._versions(site.id)
        keep_ids = {item.id for item in versions[:keep]}
        if site.current_version_id is not None:
            keep_ids.add(site.current_version_id)
        for item in versions:
            if item.id not in keep_ids:
                await self.db.delete(item)

    async def update_settings(self, project_id: int, user_id: str, payload: Any, request: Any) -> SiteDTO:
        _require_write_enabled()
        _check_rate_limit(user_id)
        project = await self._get_project(project_id, user_id)
        site = await self._get_site(project_id, user_id)
        if site is None:
            raise PublishError(404, "该项目尚未发布")

        desired_slug = (payload.slug or "").strip() or None
        if desired_slug is not None and desired_slug != site.slug:
            reason = validate_slug(desired_slug)
            if reason:
                raise PublishError(422, reason)
            if await self._slug_taken(desired_slug, project_id):
                raise PublishError(409, "该访问路径已被占用，请换一个")
            site.slug = desired_slug
        if payload.title is not None:
            site.title = payload.title.strip()[:120] or site.title
        if payload.visibility is not None:
            site.visibility = payload.visibility

        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise PublishError(409, "该访问路径已被占用，请换一个") from exc
        await self.db.refresh(site)

        versions = await self._versions(site.id)
        current = next((item for item in versions if item.id == site.current_version_id), None)
        return self._site_dto(
            site,
            project,
            request,
            version_count=len(versions),
            current_version=current.version_no if current is not None else None,
        )

    async def rollback(self, project_id: int, user_id: str, version_no: int, request: Any) -> SiteDTO:
        _require_write_enabled()
        _check_rate_limit(user_id)
        project = await self._get_project(project_id, user_id)
        site = await self._get_site(project_id, user_id)
        if site is None:
            raise PublishError(404, "该项目尚未发布")
        target = await self._version_by_no(site.id, version_no)
        if target is None:
            raise PublishError(404, "版本不存在")

        site.current_version_id = target.id
        site.published_files_hash = target.files_hash
        await self.db.commit()
        await self.db.refresh(site)

        versions = await self._versions(site.id)
        logger.info(
            "publish.rollback: site_id=%s project_id=%s user_id=%s version=%s",
            site.id,
            project_id,
            user_id,
            version_no,
        )
        return self._site_dto(
            site,
            project,
            request,
            version_count=len(versions),
            current_version=version_no,
        )

    async def restore(self, project_id: int, user_id: str, version_no: int, request: Any) -> dict[str, Any]:
        _require_write_enabled()
        _check_rate_limit(user_id)
        project = await self._get_project(project_id, user_id)
        site = await self._get_site(project_id, user_id)
        if site is None:
            raise PublishError(404, "该项目尚未发布")
        target = await self._version_by_no(site.id, version_no)
        if target is None:
            raise PublishError(404, "版本不存在")

        updated = await ProjectsService(self.db).update(
            project_id, {"files_json": target.files_json}, user_id
        )
        if updated is None:
            raise PublishError(404, "项目不存在或不属于当前用户")

        versions = await self._versions(site.id)
        current = next((item for item in versions if item.id == site.current_version_id), None)
        logger.info(
            "publish.restore: site_id=%s project_id=%s user_id=%s version=%s",
            site.id,
            project_id,
            user_id,
            version_no,
        )
        return {
            "project": ProjectDTO.model_validate(updated),
            "site": self._site_dto(
                site,
                updated,
                request,
                version_count=len(versions),
                current_version=current.version_no if current is not None else None,
            ),
        }

    async def unpublish(self, project_id: int, user_id: str, request: Any) -> SiteDTO:
        _require_write_enabled()
        _check_rate_limit(user_id)
        project = await self._get_project(project_id, user_id)
        site = await self._get_site(project_id, user_id)
        if site is None:
            raise PublishError(404, "该项目尚未发布")

        site.status = "offline"
        await self.db.commit()
        await self.db.refresh(site)

        versions = await self._versions(site.id)
        current = next((item for item in versions if item.id == site.current_version_id), None)
        logger.info(
            "publish.unpublish: site_id=%s project_id=%s user_id=%s", site.id, project_id, user_id
        )
        return self._site_dto(
            site,
            project,
            request,
            version_count=len(versions),
            current_version=current.version_no if current is not None else None,
        )

    async def delete_site(self, project_id: int, user_id: str) -> None:
        _require_write_enabled()
        _check_rate_limit(user_id)
        site = await self._get_site(project_id, user_id)
        if site is None:
            raise PublishError(404, "站点不存在或尚未发布")
        if await self._project_exists(project_id):
            raise PublishError(409, "源项目仍存在，请使用下线而不是删除站点")

        versions = await self._versions(site.id)
        for item in versions:
            await self.db.delete(item)
        await self.db.delete(site)
        await self.db.commit()
        logger.info("publish.delete_site: site_id=%s project_id=%s user_id=%s", site.id, project_id, user_id)

    async def slug_available(self, slug: str, project_id: Optional[int]) -> dict[str, Any]:
        reason = validate_slug(slug)
        if reason:
            return {"slug": slug, "available": False, "reason": reason}
        if await self._slug_taken(slug, project_id):
            return {"slug": slug, "available": False, "reason": "该访问路径已被占用，请换一个"}
        return {"slug": slug, "available": True, "reason": None}

    # ------------------------------ 公开端 ------------------------------

    async def resolve_public(self, slug: str, raw_path: str) -> dict[str, Any]:
        _require_public_enabled()
        if validate_slug(slug):
            raise PublishError(404, "页面不存在")
        site = await self._site_by_slug(slug)
        if site is None or site.status != "active":
            raise PublishError(404, "页面不存在")
        if not await self._project_exists(site.project_id):
            raise PublishError(404, "页面不存在")
        version = await self._version_by_id(site.current_version_id)
        if version is None:
            raise PublishError(404, "页面不存在")

        if raw_path:
            requested = normalize_request_path(raw_path)
        else:
            requested = version.entry_path
        if requested is None:
            raise PublishError(404, "页面不存在")

        try:
            files = json.loads(version.files_json)
        except (TypeError, ValueError):
            raise PublishError(404, "页面不存在")
        mapping = {
            item["path"]: item["content"]
            for item in files
            if isinstance(item, dict) and isinstance(item.get("path"), str)
        }
        content = mapping.get(requested)
        if content is None:
            raise PublishError(404, "页面不存在")
        return {
            "site": site,
            "version": version,
            "path": requested,
            "content": content,
            "content_type": content_type_for(requested),
        }

    def etag_for(self, site: PublishedSite, path: str) -> str:
        digest = hashlib.sha1(path.encode("utf-8")).hexdigest()[:8]
        return f'W/"{site.current_version_id}-{digest}"'
