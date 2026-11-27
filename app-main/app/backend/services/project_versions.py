"""项目历史版本（草稿域）服务。

按《项目历史版本功能技术方案》§8 实现：
- 全量快照 + sha256 判等：内容与「最新版本」一致时不重复建点（幂等）
- 只在两处建点：agent done 回写后（§8.2）与 restore（§8.3）
- 恢复采用 git revert 式：整体覆盖草稿 + 追加 rollback 版本，历史链不断

与方案的一处刻意偏差：`files_hash` 不做全项目唯一约束（见 models/project_versions.py）。
恢复必然回到已有内容，若 hash 全项目唯一，rollback 版本将永远无法写入，
与 §8.2「每次恢复都建一条 rollback 版本」冲突；幂等改由本服务与最新版本比较保证。
"""

from __future__ import annotations

import json
import logging
from typing import Any, Optional

from core.config import settings
from models.project_versions import ProjectVersion
from models.projects import Projects
from schemas.project_versions import VersionDTO, VersionDetailDTO
from services.projects import ProjectsService
from services.publish import (
    PublishError,
    compute_files_hash,
    normalize_files,
    parse_project_files,
    utcnow,
)
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

CHANGE_SOURCES = ("create", "agent", "manual", "rollback")
DEFAULT_ACTOR = "访客"
DEFAULT_LIST_LIMIT = 10
MAX_SUMMARY_LENGTH = 120
RESTORE_SNAPSHOT_SUMMARY = "恢复前自动保存的当前状态"


class ProjectVersionError(Exception):
    """带 HTTP 状态码的业务错误，由路由层转换为 HTTPException。"""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def summarize(text: str, max_length: int = MAX_SUMMARY_LENGTH) -> str:
    """压缩空白并截断为单行摘要。"""
    clean = " ".join((text or "").split())
    return clean if len(clean) <= max_length else f"{clean[:max_length]}…"


def draft_files_for_sync(files_json: Optional[str]) -> Optional[list[dict[str, Any]]]:
    """供 agent-core 在 run 前重建工作区用的草稿快照；产物不合法时返回 None（降级为不同步）。"""
    try:
        return normalize_files(parse_project_files(files_json))
    except PublishError:
        return None


def _snapshot(files_json: Optional[str]) -> tuple[list[dict[str, str]], str, int, int]:
    """解析并校验快照，返回 (files, hash, file_count, total_bytes)；产物不合法时抛 PublishError。"""
    files = normalize_files(parse_project_files(files_json))
    files_hash = compute_files_hash(files)
    total_bytes = sum(len(item["content"].encode("utf-8")) for item in files)
    return files, files_hash, len(files), total_bytes


class ProjectVersionsService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------ 查询 ------------------------------

    async def _get_project(self, project_id: int, user_id: str) -> Projects:
        project = await ProjectsService(self.db).get_by_id(project_id, user_id)
        if project is None:
            raise ProjectVersionError(404, "项目不存在或不属于当前用户")
        return project

    async def _versions(self, project_id: int) -> list[ProjectVersion]:
        result = await self.db.execute(
            select(ProjectVersion)
            .where(ProjectVersion.project_id == project_id)
            .order_by(ProjectVersion.version_no.desc())
        )
        return list(result.scalars().all())

    async def _version_by_no(self, project_id: int, version_no: int) -> Optional[ProjectVersion]:
        result = await self.db.execute(
            select(ProjectVersion).where(
                ProjectVersion.project_id == project_id,
                ProjectVersion.version_no == version_no,
            )
        )
        return result.scalar_one_or_none()

    async def _latest(self, project_id: int) -> Optional[ProjectVersion]:
        result = await self.db.execute(
            select(ProjectVersion)
            .where(ProjectVersion.project_id == project_id)
            .order_by(ProjectVersion.version_no.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def _current_version_id(self, project_id: int, current_hash: Optional[str]) -> Optional[int]:
        """当前草稿对应的版本 id。

        恢复后历史版本可能与当前草稿内容相同（rollback 版本 hash 与目标版本一致），
        因此只把「内容匹配的最新版本」标记为 current，避免列表出现多个「当前」。
        """
        if not current_hash:
            return None
        result = await self.db.execute(
            select(ProjectVersion.id)
            .where(ProjectVersion.project_id == project_id, ProjectVersion.files_hash == current_hash)
            .order_by(ProjectVersion.version_no.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    @staticmethod
    def _current_hash(project: Projects) -> Optional[str]:
        """当前草稿内容 hash；产物不合法时返回 None（不标记任何版本为当前）。"""
        try:
            _files, files_hash, _count, _bytes = _snapshot(project.files_json)
        except PublishError:
            return None
        return files_hash

    @staticmethod
    def _dto(version: ProjectVersion, current_version_id: Optional[int]) -> VersionDTO:
        return VersionDTO(
            version=version.version_no,
            created_at=version.created_at,
            change_source=version.change_source,
            change_summary=version.change_summary,
            created_by=version.created_by or DEFAULT_ACTOR,
            file_count=version.file_count,
            total_bytes=version.total_bytes,
            current=current_version_id is not None and version.id == current_version_id,
        )

    # ------------------------------ 建点 ------------------------------

    async def create_version(
        self,
        project_id: int,
        user_id: str,
        *,
        change_source: Optional[str] = None,
        change_summary: str = "",
        created_by: str = DEFAULT_ACTOR,
        commit: bool = True,
    ) -> Optional[ProjectVersion]:
        """按当前草稿建一个不可变版本。

        - 空产物不建版本（首次构建前无历史，对应前端空态）
        - 内容与最新版本一致时返回最新版本，不重复占位（§8.2 幂等）
        - change_source 为 None 时自动判定：无历史 → create，有历史 → agent
        - ``commit=False`` 时并入调用方事务（done 提交协议要求消息/版本同事务，见取消方案 D11）
        """
        project = await self._get_project(project_id, user_id)
        try:
            files, files_hash, file_count, total_bytes = _snapshot(project.files_json)
        except PublishError as exc:
            logger.warning("自动建版本跳过（产物不合法）project=%s: %s", project_id, exc.detail)
            return None
        if not files:
            return None
        return await self._insert(
            project_id=project_id,
            user_id=user_id,
            files=files,
            files_hash=files_hash,
            file_count=file_count,
            total_bytes=total_bytes,
            change_source=change_source,
            change_summary=change_summary,
            created_by=created_by,
            commit=commit,
        )

    async def _insert(
        self,
        *,
        project_id: int,
        user_id: str,
        files: list[dict[str, str]],
        files_hash: str,
        file_count: int,
        total_bytes: int,
        change_source: Optional[str],
        change_summary: str,
        created_by: str,
        commit: bool = True,
    ) -> Optional[ProjectVersion]:
        latest = await self._latest(project_id)
        if latest is not None and latest.files_hash == files_hash:
            return latest  # 与最新版本内容一致，不重复占位

        source = change_source or ("create" if latest is None else "agent")
        if source not in CHANGE_SOURCES:
            source = "agent"
        summary = summarize(change_summary) or ("创建项目" if source == "create" else "Agent 迭代更新产物")
        files_json = json.dumps(files, ensure_ascii=False, separators=(",", ":"))
        now = utcnow()

        for _attempt in range(2):
            max_no_result = await self.db.execute(
                select(func.max(ProjectVersion.version_no)).where(ProjectVersion.project_id == project_id)
            )
            next_no = int(max_no_result.scalar_one() or 0) + 1
            version = ProjectVersion(
                project_id=project_id,
                user_id=user_id,
                version_no=next_no,
                files_json=files_json,
                files_hash=files_hash,
                file_count=file_count,
                total_bytes=total_bytes,
                change_source=source,
                change_summary=summary[:200],
                created_by=created_by or DEFAULT_ACTOR,
                created_at=now,
            )
            self.db.add(version)
            try:
                await self.db.flush()
            except IntegrityError:
                if not commit:
                    # 同事务路径：重试/rollback 会丢掉外层已写入的消息与文件，整体回滚交给外层
                    raise
                # 并发同版本号：回滚后按最新版本判断是否其实已被对方写入
                await self.db.rollback()
                latest = await self._latest(project_id)
                if latest is not None and latest.files_hash == files_hash:
                    return latest
                continue
            await self._apply_retention(project_id, files_hash)
            if commit:
                await self.db.commit()
                await self.db.refresh(version)
            logger.info(
                "project_version: project_id=%s user_id=%s version=%s source=%s files=%s",
                project_id,
                user_id,
                next_no,
                source,
                file_count,
            )
            return version

        raise ProjectVersionError(409, "版本创建冲突，请重试")

    async def _apply_retention(self, project_id: int, current_hash: Optional[str]) -> None:
        """保留最近 N 个 ∪ 当前态对应版本，其余物理删除（§8.4）。"""
        keep = max(int(settings.project_versions_keep), 2)
        versions = await self._versions(project_id)
        keep_ids = {item.id for item in versions[:keep]}
        if current_hash:
            match = next((item for item in versions if item.files_hash == current_hash), None)
            if match is not None:
                keep_ids.add(match.id)
        for item in versions:
            if item.id not in keep_ids:
                await self.db.delete(item)

    # ------------------------------ 列表 / 详情 ------------------------------

    async def list_versions(
        self, project_id: int, user_id: str, limit: int = DEFAULT_LIST_LIMIT
    ) -> dict[str, Any]:
        project = await self._get_project(project_id, user_id)
        current_id = await self._current_version_id(project_id, self._current_hash(project))
        versions = await self._versions(project_id)
        visible = versions[: max(limit, 1)]
        return {"items": [self._dto(item, current_id) for item in visible], "total": len(visible)}

    async def get_version(self, project_id: int, user_id: str, version_no: int) -> VersionDetailDTO:
        project = await self._get_project(project_id, user_id)
        target = await self._version_by_no(project_id, version_no)
        if target is None:
            raise ProjectVersionError(404, "版本不存在")
        try:
            files = json.loads(target.files_json)
        except (TypeError, ValueError) as exc:
            raise ProjectVersionError(500, "版本快照已损坏，无法预览") from exc
        current_id = await self._current_version_id(project_id, self._current_hash(project))
        dto = self._dto(target, current_id)
        return VersionDetailDTO(**dto.model_dump(), files=files if isinstance(files, list) else [])

    # ------------------------------ 恢复 ------------------------------

    async def restore(
        self, project_id: int, user_id: str, version_no: int, created_by: str = DEFAULT_ACTOR
    ) -> dict[str, Any]:
        """git revert 式恢复（§8.3）：保留目标之后的历史，只追加、不覆盖。"""
        await self._get_project(project_id, user_id)
        target = await self._version_by_no(project_id, version_no)
        if target is None:
            raise ProjectVersionError(404, "版本不存在")

        # ① 恢复前先把当前态保存为版本（若当前态尚未建版本；同内容幂等跳过）
        await self.create_version(
            project_id,
            user_id,
            change_source="agent",
            change_summary=RESTORE_SNAPSHOT_SUMMARY,
            created_by=created_by,
        )
        # ② 目标快照整体覆盖草稿（不做文件级 merge）
        updated = await ProjectsService(self.db).update(
            project_id, {"files_json": target.files_json}, user_id
        )
        if updated is None:
            raise ProjectVersionError(404, "项目不存在或不属于当前用户")
        # ③ 追加 rollback 版本，历史链不断
        rollback = await self.create_version(
            project_id,
            user_id,
            change_source="rollback",
            change_summary=f"恢复到 v{version_no}",
            created_by=created_by,
        )
        if rollback is None:  # 内容与最新一致（如恢复到当前态）时不追加
            rollback = await self._latest(project_id)
        if rollback is None:  # 理论上不可达：目标版本必存在
            raise ProjectVersionError(500, "恢复失败，请重试")

        current_hash = self._current_hash(updated)
        current_id = await self._current_version_id(project_id, current_hash)
        logger.info(
            "project_version.restore: project_id=%s user_id=%s target=%s rollback=%s",
            project_id,
            user_id,
            version_no,
            rollback.version_no,
        )
        return {"project": updated, "version": self._dto(rollback, current_id)}

    async def delete_version(self, project_id: int, user_id: str, version_no: int) -> None:
        await self._get_project(project_id, user_id)
        target = await self._version_by_no(project_id, version_no)
        if target is None:
            raise ProjectVersionError(404, "版本不存在")
        latest = await self._latest(project_id)
        # 链头不可删：它是当前态的回滚锚点；同内容的历史版本（如恢复前目标版本）可以删除
        if latest is not None and target.id == latest.id:
            raise ProjectVersionError(409, "当前版本不可删除")
        await self.db.delete(target)
        await self.db.commit()
        logger.info(
            "project_version.delete: project_id=%s user_id=%s version=%s", project_id, user_id, version_no
        )
