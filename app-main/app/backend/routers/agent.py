"""Agent 运行入口：鉴权 + 归属校验 + SSE 反代 + 取消。

路由独立于平台自动生成的 entities CRUD（技术方案 D7）；
main.py 通过 include_routers_from_package 自动发现，无需手工注册。

取消功能见《Agent任务取消功能技术方案》§4.4：
``POST /api/v1/agent/projects/{project_id}/cancel`` 返回权威判定
（``user`` 已受理 / ``idle`` 无运行中任务 / ``finished`` 刚好已完成）。
"""

import logging

from core.database import db_manager
from dependencies.auth import get_current_user
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from schemas.auth import UserResponse
from services.agent import (
    AgentRunBusyError,
    AgentRunForbiddenError,
    AgentService,
    AgentUnavailableError,
    AgentUpstreamError,
)
from services.agent_runs import run_registry
from services.project_versions import draft_files_for_sync
from services.projects import ProjectsService

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/agent", tags=["agent"])

MAX_MESSAGE_LENGTH = 20_000


class AgentRunRequest(BaseModel):
    project_id: int
    message: str
    model: str = "atom-pro"


@router.post("/run")
async def run_agent(data: AgentRunRequest, current_user: UserResponse = Depends(get_current_user)):
    message = (data.message or "").strip()
    if not message:
        raise HTTPException(status_code=400, detail="message 不能为空")
    if len(message) > MAX_MESSAGE_LENGTH:
        raise HTTPException(status_code=400, detail=f"message 超过 {MAX_MESSAGE_LENGTH} 字符")

    user_id = str(current_user.id)

    # 短会话做归属校验：SSE 长连接期间不持有请求级 DB 会话
    async with db_manager.session() as db:
        project = await ProjectsService(db).get_by_id(data.project_id, user_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
        # §8.6 方案 B：草稿快照交给 agent-core，run 前重建工作区，保证恢复后从恢复态继续
        draft_files = draft_files_for_sync(project.files_json)

    # §4.7.3：取消/失败后工作区可能残留半成品。dirty 时即使快照不合法（None）也要下发空快照，
    # 让 agent-core 的 syncWorkspace 清空文本文件，实现"DB 是唯一真源"的强制对齐。
    if run_registry.is_dirty(data.project_id) and draft_files is None:
        logger.info("工作区 dirty 强制空快照对齐 project=%s", data.project_id)
        draft_files = []

    actor = (current_user.name or current_user.email or "访客").strip() or "访客"

    service = AgentService()
    if not await service.probe():
        raise HTTPException(status_code=503, detail="Agent 服务未启动，请先运行 agent-core（npm run serve）")

    try:
        client, response = await service.open_stream(data.project_id, message, data.model, draft_files)
        # 上游 200 之后才登记：409/503 不进登记表；agent-core 已在返回 200 前完成工作区同步
        run = service.start_run(
            data.project_id,
            user_id,
            client,
            response,
            model=data.model,
            workspace_aligned=draft_files is not None,
        )
    except AgentUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except AgentUpstreamError as exc:
        status_code = exc.status_code if exc.status_code in (400, 409, 429) else 502
        raise HTTPException(status_code=status_code, detail=exc.detail) from exc
    except AgentRunBusyError as exc:
        # 网关登记冲突（上游锁已放但本进程还没注销的毫秒级窗口）：前端按 409 重试
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    return StreamingResponse(
        service.run_stream(run, client, response, data.project_id, message, user_id, actor),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@router.post("/projects/{project_id}/cancel")
async def cancel_agent_run(project_id: int, current_user: UserResponse = Depends(get_current_user)):
    """取消该项目的当前任务，返回权威判定（方案 §4.4）。

    - ``reason=user``：已受理，``released`` 表示 3s 内是否确认锁释放
    - ``reason=idle``：没有运行中的任务（幂等）
    - ``reason=finished``：刚好已完成/已跨过提交判定点，按完成处理，不返回 cancelled
    """
    user_id = str(current_user.id)

    # 归属校验：不存在或不属于当前用户一律 404，不泄露项目存在性
    async with db_manager.session() as db:
        project = await ProjectsService(db).get_by_id(project_id, user_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")

    try:
        return await AgentService().cancel_run(project_id, user_id)
    except AgentRunForbiddenError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
