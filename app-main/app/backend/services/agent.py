"""Agent 网关：反代 agent-core 的 SSE 事件流，并在 done 时原子提交 projects 表。

分层约定沿用现有代码：routers 薄、service 厚（见技术方案 §4.5）。
进程边界：本服务只经 HTTP 访问 agent-core，不直接读写其工作区磁盘。

取消功能（v0.2）由本模块承担「提交协议」，核心约束见《Agent任务取消功能技术方案》§4.5：
- done 帧进入处理的第一行同步读 ``cancel_requested``，这是**原子判定点**；
- 判定通过后 ``_fetch_files + _persist + 建版本`` 放进独立 task，外层取消不中断提交；
- 取消/失败按上游 ``usage`` 照实记 tokens（独立短事务 + ``usage_recorded`` 幂等）；
- 业务状态不提交（消息/文件/步骤/版本），工作区用 dirty 标记驱动下一轮强制全量对齐。
"""

import asyncio
import json
import logging
import time
import uuid
from typing import Any, AsyncIterator, Coroutine

import httpx
from core.config import settings
from core.database import db_manager
from services.agent_runs import ActiveRun, run_registry
from services.project_versions import ProjectVersionsService
from services.projects import ProjectsService

logger = logging.getLogger(__name__)

# 工具 → BuildAgentRole 映射（与前端 lib/agent.ts 保持同一份规则，见技术方案 §4.4⑤）
_TOOL_ROLE: dict[str, str] = {
    "grep": "架构",
    "read_file": "架构",
    "list_files": "架构",
    "write_file": "工程",
    "append_file": "工程",
    "edit_file": "工程",
    "run_command": "测试",
}

# 工具 → 步骤标签
_TOOL_LABEL: dict[str, str] = {
    "read_file": "读取文件",
    "list_files": "浏览目录",
    "grep": "搜索代码",
    "write_file": "写入文件",
    "append_file": "追加文件",
    "edit_file": "修改文件",
    "run_command": "运行命令",
    "update_todos": "更新任务",
}

# done 帧时拉取文件快照的上限（与 agent-core 侧一致，超出属契约漂移）
_FETCH_FILES_TIMEOUT = 10.0

# 取消端点等待锁释放的上限（与前端 409 重试窗口 ≥3s 对齐，见方案 §4.4）
CANCEL_RELEASE_TIMEOUT = 3.0

# 后台 task 强引用：asyncio 只保留弱引用，事件循环可能在 task 完成前回收它
_BACKGROUND_TASKS: set[asyncio.Task[Any]] = set()


def _spawn(coro: Coroutine[Any, Any, Any]) -> None:
    """把协程挂到事件循环并保留强引用；循环已关闭时安静丢弃。"""
    try:
        task = asyncio.ensure_future(coro)
    except RuntimeError:
        close = getattr(coro, "close", None)
        if close is not None:
            close()
        logger.warning("事件循环已关闭，后台任务未启动")
        return
    _BACKGROUND_TASKS.add(task)
    task.add_done_callback(_BACKGROUND_TASKS.discard)


def _usage_tokens(usage: dict[str, Any] | None) -> int:
    """从 usage 字典取 totalTokens（容错：非法值计 0）。"""
    if not isinstance(usage, dict):
        return 0
    try:
        return max(int(usage.get("totalTokens") or 0), 0)
    except (TypeError, ValueError):
        return 0


def role_for_tool(name: str) -> str:
    return _TOOL_ROLE.get(name, "工程")


def label_for_tool(name: str) -> str:
    return _TOOL_LABEL.get(name, name)


# 步骤旁白上限：模型常把整段解释塞在工具调用前，步骤卡片只承载「这一步在干什么」
_NOTE_LIMIT = 180


def _clip_note(text: str, limit: int = _NOTE_LIMIT) -> str:
    """单行化 + 限长：旁白进 steps[].note 前先收敛，避免撑爆折叠区。"""
    flat = " ".join(text.split())
    return flat if len(flat) <= limit else f"{flat[:limit]}…"


def _trim_text(text: str, limit: int) -> str:
    """正文限长：保留换行与缩进（内容是 Markdown），只裁总长。"""
    stripped = text.strip()
    return stripped if len(stripped) <= limit else f"{stripped[:limit]}…"


class AgentUnavailableError(RuntimeError):
    """agent-core 未启动或连接失败（网关映射为 503）。"""


class AgentUpstreamError(RuntimeError):
    """agent-core 返回非 200（如 409 RUN_IN_PROGRESS），携带原始状态码与可读信息。"""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class AgentRunBusyError(RuntimeError):
    """网关登记表冲突：同项目已有活跃 run（映射为 409）。"""


class AgentRunForbiddenError(RuntimeError):
    """运行归属与当前用户不一致（理论上不可达，映射为 403）。"""


def _parse_list(raw: str | None) -> list[dict[str, Any]]:
    if not raw:
        return []
    try:
        value = json.loads(raw)
        return value if isinstance(value, list) else []
    except json.JSONDecodeError:
        return []


def _frame_payload(frame: str) -> dict[str, Any] | None:
    """从 SSE 帧文本中取出 data 行的 JSON；非 data 帧或坏 JSON 返回 None。"""
    data_lines = [line[5:].strip() for line in frame.splitlines() if line.startswith("data:")]
    if not data_lines:
        return None
    try:
        payload = json.loads("\n".join(data_lines))
    except json.JSONDecodeError:
        return None
    return payload if isinstance(payload, dict) else None


async def _close_upstream(response: httpx.Response, client: httpx.AsyncClient) -> None:
    """在独立 task 中安静关闭上游连接，不受调用方取消作用域影响。"""
    try:
        await response.aclose()
    except Exception:  # noqa: BLE001 - 关闭尽力而为
        pass
    try:
        await client.aclose()
    except Exception:  # noqa: BLE001
        pass


class AgentService:
    def __init__(self) -> None:
        self.base_url = str(getattr(settings, "agent_core_url", "http://127.0.0.1:4310")).rstrip("/")
        self.health_timeout = int(getattr(settings, "agent_health_timeout_ms", 500)) / 1000

    # ① 预检：快速失败，避免前端拿到半截流
    async def probe(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=self.health_timeout) as client:
                response = await client.get(f"{self.base_url}/health")
                return response.status_code == 200 and bool(response.json().get("ok"))
        except Exception:  # noqa: BLE001 - 预检失败一律视为不可用
            return False

    # ② 建立上游 SSE 连接（在网关写出 SSE 头之前完成，保证 409/400 能回真状态码）
    async def open_stream(
        self,
        project_id: int,
        message: str,
        model: str,
        files: list[dict[str, Any]] | None = None,
    ) -> tuple[httpx.AsyncClient, httpx.Response]:
        client = httpx.AsyncClient(timeout=httpx.Timeout(connect=2.0, read=320.0, write=10.0, pool=5.0))
        body: dict[str, Any] = {"message": message, "model": model, "projectId": str(project_id)}
        # 《项目历史版本功能技术方案》§8.6 方案 B：交付草稿快照，由 agent-core 在 run 前重建工作区，
        # 否则恢复旧版本后下一轮 Agent 仍会基于旧工作区继续（恢复形同虚设）。
        if files is not None:
            body["files"] = files
        request = client.build_request("POST", f"{self.base_url}/run", json=body)
        try:
            response = await client.send(request, stream=True)
        except httpx.HTTPError as exc:
            await client.aclose()
            raise AgentUnavailableError(f"Agent 服务不可达: {exc}") from exc

        if response.status_code != 200:
            detail = ""
            try:
                body = await response.aread()
                payload = json.loads(body.decode("utf-8", errors="replace") or "{}")
                detail = str(payload.get("error") or payload.get("detail") or "")
            except Exception:  # noqa: BLE001 - 读取失败时退回状态码描述
                detail = ""
            await response.aclose()
            await client.aclose()
            raise AgentUpstreamError(response.status_code, detail or f"Agent 返回 {response.status_code}")
        return client, response

    # ②·5 登记运行：拿到上游 200 之后才登记，409/503 不进登记表
    def start_run(
        self,
        project_id: int,
        user_id: str,
        client: httpx.AsyncClient,
        response: httpx.Response,
        *,
        model: str = "",
        workspace_aligned: bool = True,
    ) -> ActiveRun:
        run_registry.sweep()
        run = ActiveRun.create(project_id, user_id, client, response)
        if not run_registry.register(run):
            # 不覆盖旧 upstream：覆盖会让取消端点持有错的 TCP。关闭本次连接并拒绝。
            _spawn(_close_upstream(response, client))
            raise AgentRunBusyError("同一项目已有运行中的任务，请稍候")

        # agent-core 在 run 前已执行工作区同步；只有确实下发合法快照（含强制空快照）才算对齐
        if workspace_aligned:
            run_registry.clear_dirty(project_id)
        logger.info(
            "run_start: run_id=%s project_id=%s user_id=%s model=%s aligned=%s",
            run.run_id,
            project_id,
            user_id,
            model or "default",
            int(workspace_aligned),
        )
        return run

    # ②·6 取消运行（方案 §4.4 契约）
    async def cancel_run(self, project_id: int, user_id: str) -> dict[str, Any]:
        """受理取消请求，等待锁释放并返回权威判定（user / idle / finished）。"""
        run_registry.sweep()
        run = run_registry.get(project_id)
        if run is None:
            return {"cancelled": False, "run_id": None, "reason": "idle"}
        if run.user_id != user_id:
            raise AgentRunForbiddenError("运行不属于当前用户")

        # 判定点已过：本轮按"完成"处理。诚实的 finished 好过虚假的 cancelled。
        if run.committed or run.finished.is_set():
            logger.info(
                "run_cancel: run_id=%s project_id=%s source=user committed=%d reason=finished",
                run.run_id,
                project_id,
                int(run.committed),
            )
            return {"cancelled": False, "run_id": run.run_id, "reason": "finished"}

        run.cancel_requested.set()
        run.cancel_source = "user"
        waited_started = time.monotonic()
        _spawn(_close_upstream(run.upstream, run.client))
        released = True
        try:
            await asyncio.wait_for(run.finished.wait(), timeout=CANCEL_RELEASE_TIMEOUT)
        except asyncio.TimeoutError:
            # 超时不算失败：前端照常回 idle，锁释放由 finally 兜底
            released = False
        waited_ms = int((time.monotonic() - waited_started) * 1000)
        logger.info(
            "run_cancel: run_id=%s project_id=%s source=user committed=0 waited_ms=%d released=%s",
            run.run_id,
            project_id,
            waited_ms,
            released,
        )

        # 取消路径的用量记账（幂等）：取消端点有请求上下文，短事务最稳
        await self._record_usage(run, project_id, user_id)

        result: dict[str, Any] = {
            "cancelled": True,
            "run_id": run.run_id,
            "reason": "user",
            "released": released,
        }
        tokens = _usage_tokens(run.usage)
        if tokens > 0:
            result["usage"] = {"totalTokens": tokens}
        return result

    # ③ 逐帧转发 + 累计步骤 + done 原子提交
    async def run_stream(
        self,
        run: ActiveRun,
        client: httpx.AsyncClient,
        response: httpx.Response,
        project_id: int,
        message: str,
        user_id: str,
        actor: str = "访客",
    ) -> AsyncIterator[str]:
        tool_started_at: dict[str, float] = {}
        steps: list[dict[str, Any]] = []
        # 旁白缓冲：自上一个工具结束以来的文本；下一个 tool_start 消费它，done 时剩余部分即最终结论
        note_parts: list[str] = []
        buffer = ""

        try:
            async for chunk in response.aiter_text():
                buffer += chunk
                while "\n\n" in buffer:
                    frame, buffer = buffer.split("\n\n", 1)
                    out = await self._handle_frame(
                        run, frame, project_id, message, user_id, steps, note_parts, tool_started_at, actor
                    )
                    if out:
                        yield out
            if buffer.strip():
                out = await self._handle_frame(
                    run, buffer, project_id, message, user_id, steps, note_parts, tool_started_at, actor
                )
                if out:
                    yield out

            # 流正常结束但取消帧还没发出：保证仍连着的前端有终止信号（不多发 done）
            if run.cancel_requested.is_set() and not run.terminal_sent:
                run.terminal_sent = True
                run.outcome = "cancelled"
                run_registry.mark_dirty(project_id)
                yield self._sse({"type": "error", "message": "运行已被取消"})
        except httpx.HTTPError as exc:
            if run.cancel_requested.is_set():
                # 取消导致的断开是正常路径，不渲染成故障（run_finish 由 finally 统一输出）
                run.outcome = "cancelled"
            else:
                run.outcome = "error"
                run_registry.mark_dirty(project_id)
                logger.warning("agent-core 流中断 project=%s run_id=%s: %s", project_id, run.run_id, exc)
                yield self._sse({"type": "error", "message": f"Agent 服务连接中断: {exc}"})
        except asyncio.CancelledError:
            logger.info("客户端断开，取消上游流 project=%s run_id=%s", project_id, run.run_id)
            if not run.committed:
                run.cancel_source = run.cancel_source or "disconnect"
                run.outcome = run.outcome or "cancelled"
                run_registry.mark_dirty(project_id)
            raise
        finally:
            # 收尾必须同步：取消作用域下 finally 里的 await 会被同一取消作用域立即打断（实测），
            # 只有同步注销 + finished.set() 才能保证登记表不泄漏、取消端点能确认锁释放。
            self._finalize_run(run, steps)
            _spawn(_close_upstream(response, client))
            # 取消/失败路径的用量兜底记账（成功提交时 usage_recorded 已置位，直接跳过）
            _spawn(self._record_usage(run, project_id, user_id))

    async def _handle_frame(
        self,
        run: ActiveRun,
        frame: str,
        project_id: int,
        message: str,
        user_id: str,
        steps: list[dict[str, Any]],
        note_parts: list[str],
        tool_started_at: dict[str, float],
        actor: str,
    ) -> str:
        """处理单个 SSE 帧，返回要转发给前端的文本（done 先提交再转发）。"""
        run.last_seen = time.monotonic()
        payload = _frame_payload(frame)
        if payload is None:
            # 注释帧（: connected）与坏帧原样透传，由前端自行忽略
            return frame + "\n\n" if frame.strip() else ""

        event_type = payload.get("type")

        if event_type == "tool_start":
            tool_id = str(payload.get("id") or "")
            name = str(payload.get("name") or "")
            tool_started_at[tool_id] = time.monotonic()
            # 工具前的旁白归属到该步骤：正文只保留最后一个工具之后的结论（P0-1 / D1）
            note = _clip_note("".join(note_parts))
            note_parts.clear()
            entry: dict[str, Any] = {
                "id": tool_id,
                "agent": role_for_tool(name),
                "label": label_for_tool(name),
                "detail": str(payload.get("argsPreview") or ""),
                "durationMs": 0,
            }
            if note:
                entry["note"] = note
            steps.append(entry)
            if note:
                # 实时口径与落库一致：把 note 注入转发帧（加法字段，旧前端忽略即可）
                payload["note"] = note
                return self._sse(payload)
        elif event_type == "tool_end":
            tool_id = str(payload.get("id") or "")
            step = next((item for item in reversed(steps) if item["id"] == tool_id), None)
            if step is not None:
                started = tool_started_at.pop(tool_id, None)
                elapsed_ms = int((time.monotonic() - started) * 1000) if started else 1
                preview = str(payload.get("resultPreview") or "")
                if payload.get("ok") is False:
                    preview = f"失败：{preview}" if preview else "失败"
                step["detail"] = preview
                step["durationMs"] = max(elapsed_ms, 1)
                step["ok"] = bool(payload.get("ok", True))
        elif event_type == "text":
            note_parts.append(str(payload.get("text") or ""))
        elif event_type == "done":
            return await self._handle_done(
                run, frame, payload, project_id, message, user_id, steps, note_parts, actor
            )
        elif event_type == "error":
            usage = payload.get("usage")
            if isinstance(usage, dict) and usage:
                run.usage = usage
            if run.cancel_requested.is_set():
                # 取消路径：丢弃上游 error，改写为统一取消帧（用户主动取消不是故障）
                run.terminal_sent = True
                run.outcome = "cancelled"
                run_registry.mark_dirty(project_id)
                return self._sse({"type": "error", "message": "运行已被取消"})
            # 真实失败：原样转发，并标记 dirty（工作区可能残留半成品）
            run.outcome = "error"
            run_registry.mark_dirty(project_id)

        return frame + "\n\n"

    async def _handle_done(
        self,
        run: ActiveRun,
        frame: str,
        payload: dict[str, Any],
        project_id: int,
        message: str,
        user_id: str,
        steps: list[dict[str, Any]],
        note_parts: list[str],
        actor: str,
    ) -> str:
        """done 帧：原子判定 → 不可取消的提交段 → 转发。"""
        usage = payload.get("usage")
        usage_dict = usage if isinstance(usage, dict) else {}

        # ① 判定点：同步读取消标记，不可逆。同步代码在单事件循环内不会被打断。
        if run.cancel_requested.is_set():
            if usage_dict:
                run.usage = usage_dict
            run.terminal_sent = True
            run.outcome = "cancelled"
            run_registry.mark_dirty(project_id)
            return self._sse({"type": "error", "message": "运行已被取消"})

        # ② 跨过判定点：此后取消端点一律返回 finished
        run.committed = True
        # 乐观占位：tokens 将随提交事务一起写入，避免 finally 的兜底记账与事务并发双记；
        # 提交失败时由 _persist_commit 复位并单独记账（事务已回滚，tokens 未写入）
        run.usage_recorded = True
        logger.info("run_commit_start: run_id=%s project_id=%s stage=enter", run.run_id, project_id)

        task = asyncio.ensure_future(
            self._persist_commit(
                run,
                project_id,
                message,
                user_id,
                list(steps),
                # 最后一个工具之后的剩余旁白 = 最终结论（保留 Markdown 结构，仅限总长）
                _trim_text("".join(note_parts), 4000),
                usage_dict,
                actor,
            )
        )
        _BACKGROUND_TASKS.add(task)
        task.add_done_callback(_BACKGROUND_TASKS.discard)
        try:
            # ③ 不可取消段：外层被取消时 task 继续跑完，避免"界面已取消、库里已提交"的半状态
            await asyncio.wait({task})
        except asyncio.CancelledError:
            logger.info(
                "run_commit_orphaned: 外层已取消，提交段继续执行 run_id=%s project_id=%s",
                run.run_id,
                project_id,
            )
            raise

        # _persist_commit 内部吞掉异常并收敛 outcome/dirty/记账，这里只按结果转发
        if not task.result():
            run.terminal_sent = False
            return self._sse({"type": "error", "message": "本轮结果保存失败，请重试"})

        run.terminal_sent = True
        logger.info("run_commit_end: run_id=%s project_id=%s stage=commit", run.run_id, project_id)
        return frame + "\n\n"

    def _finalize_run(self, run: ActiveRun, steps: list[dict[str, Any]]) -> None:
        """同步收尾：注销登记 + 置 finished + 汇总日志。不得包含 await。"""
        run_registry.unregister(run)
        run.finished.set()
        if run.outcome is None:
            if run.committed:
                # 判定点已过、提交段在独立 task 中继续执行：结果由 _persist_commit 收敛
                run.outcome = "committing"
            else:
                run.outcome = "error"
                run_registry.mark_dirty(run.project_id)
        duration_ms = int((time.monotonic() - run.started_at) * 1000)
        usage_note = str(_usage_tokens(run.usage)) if run.usage else "none"
        logger.info(
            "run_finish: run_id=%s project_id=%s status=%s source=%s duration_ms=%d steps=%d tokens=%s committed=%d",
            run.run_id,
            run.project_id,
            run.outcome,
            run.cancel_source or "-",
            duration_ms,
            len(steps),
            usage_note,
            int(run.committed),
        )

    async def _persist_commit(
        self,
        run: ActiveRun,
        project_id: int,
        message: str,
        user_id: str,
        steps: list[dict[str, Any]],
        final_text: str,
        usage: dict[str, Any],
        actor: str,
    ) -> bool:
        """提交段（独立 task 执行）：拉快照 + 单事务写库 + 建版本。

        内部吞掉异常并返回 False：外层若已被取消，没有人会检索 task 异常，
        抛出去只会产生 "Task exception was never retrieved" 警告。
        """
        if usage:
            run.usage = usage
        try:
            fetch_started = time.monotonic()
            files = await self._fetch_files(project_id)
            logger.info(
                "run_commit_end: run_id=%s project_id=%s stage=fetch_files ms=%d files=%d",
                run.run_id,
                project_id,
                int((time.monotonic() - fetch_started) * 1000),
                len(files),
            )

            persist_started = time.monotonic()
            await self._persist(
                project_id,
                message,
                user_id,
                files,
                steps,
                final_text,
                _usage_tokens(usage),
                actor,
            )
            logger.info(
                "run_commit_end: run_id=%s project_id=%s stage=persist ms=%d",
                run.run_id,
                project_id,
                int((time.monotonic() - persist_started) * 1000),
            )
        except Exception:  # noqa: BLE001 - 提交失败整体回滚，向前端按失败处理
            run.outcome = "error"
            run.usage_recorded = False
            run_registry.mark_dirty(project_id)
            logger.exception(
                "persist_partial: run_id=%s project_id=%s stage=persist", run.run_id, project_id
            )
            # 业务事务已回滚，但本轮确实消耗了模型调用：独立短事务照实记账
            await self._record_usage(run, project_id, user_id)
            return False

        run.outcome = "done"
        run_registry.clear_dirty(project_id)
        return True

    # ④ 拉取工作区只读快照
    async def _fetch_files(self, project_id: int) -> list[dict[str, Any]]:
        try:
            async with httpx.AsyncClient(timeout=_FETCH_FILES_TIMEOUT) as client:
                response = await client.get(f"{self.base_url}/workspace/{project_id}/files")
                if response.status_code != 200:
                    logger.warning("拉取文件快照失败 project=%s status=%s", project_id, response.status_code)
                    return []
                payload = response.json()
                files = payload.get("files")
                return files if isinstance(files, list) else []
        except httpx.HTTPError as exc:
            logger.warning("拉取文件快照异常 project=%s: %s", project_id, exc)
            return []

    # ⑤ 回写 projects 表：消息 + 文件 + 步骤 + tokens + 建版本在**同一事务**里提交（D11）
    async def _persist(
        self,
        project_id: int,
        message: str,
        user_id: str,
        files: list[dict[str, Any]],
        steps: list[dict[str, Any]],
        final_text: str,
        tokens: int,
        actor: str,
    ) -> None:
        now_ms = int(time.time() * 1000)
        async with db_manager.session() as db:
            service = ProjectsService(db)
            project = await service.get_by_id(project_id, user_id)
            if project is None:
                # 同事务语义下必须失败：done 已转发但库里没有内容就是"假成功"
                raise RuntimeError(f"回写时项目不存在: project={project_id} user={user_id}")

            messages = _parse_list(project.messages_json)
            messages.append(
                {"id": f"m_{uuid.uuid4().hex[:12]}", "role": "user", "content": message, "at": now_ms}
            )
            # 正文只放结论：工具之间的旁白已归属 steps[].note（P0-1）。
            # 不能用 done.summary 兜底：它是 agent-core 对「模型整轮文字」末行的截取，
            # 模型常把全部旁白写在同一行里，兜底会把流水账整段搬回正文（project/15 实测）。
            # 确实没有收尾文字时用确定性文案，宁可空一点也不再回放旁白。
            assistant_text = final_text or f"已完成 {len(steps)} 步操作"
            # 过程随消息一起落库：前端才能把「过程折叠块 + 正文」一次性渲染出来，
            # 否则刷新页面后历史轮次只剩一段没有上下文的文字。
            messages.append(
                {
                    "id": f"m_{uuid.uuid4().hex[:12]}a",
                    "role": "assistant",
                    "content": assistant_text,
                    "at": now_ms,
                    "steps": steps,
                    "tokens": tokens,
                    # 渲染口径标记：v2 起正文只放结论（agent-core 会补收尾总结轮）。
                    # 前端据此跳过「旁白回声」启发式，避免把新结论误判成旁白隐藏。
                    "v": 2,
                }
            )

            payload: dict[str, Any] = {
                "steps_json": json.dumps(steps, ensure_ascii=False),
                "messages_json": json.dumps(messages, ensure_ascii=False),
                "tokens": (project.tokens or 0) + tokens,
            }
            # Agent 未写文件（纯问答/失败）时保留原快照，避免把已有产物清空
            if files:
                payload["files_json"] = json.dumps(files, ensure_ascii=False)

            # 同一 session：消息 + 文件 + tokens 与建版本一起提交，失败整体回滚
            await service.update(project_id, payload, user_id, commit=False)
            await ProjectVersionsService(db).create_version(
                project_id,
                user_id,
                change_summary=message,
                created_by=actor,
                commit=False,
            )
            await db.commit()

    async def _record_usage(self, run: ActiveRun, project_id: int, user_id: str) -> None:
        """取消/失败路径的用量记账：只 update tokens，独立短事务 + 幂等（§4.5.4）。"""
        if run.usage_recorded:
            return
        tokens = _usage_tokens(run.usage)

        # 乐观占位：先同步置位再 await，单事件循环下不会并发重复累加
        run.usage_recorded = True
        if tokens <= 0:
            logger.info(
                "run_cancel_usage: run_id=%s project_id=%s tokens=0 usage=%s",
                run.run_id,
                project_id,
                "zero" if run.usage else "none",
            )
            return
        try:
            async with db_manager.session() as db:
                service = ProjectsService(db)
                project = await service.get_by_id(project_id, user_id)
                if project is None:
                    logger.warning("用量记账时项目不存在 project=%s user=%s", project_id, user_id)
                    return
                await service.update(project_id, {"tokens": (project.tokens or 0) + tokens}, user_id)
            logger.info(
                "run_cancel_usage: run_id=%s project_id=%s tokens=%d",
                run.run_id,
                project_id,
                tokens,
            )
        except Exception:  # noqa: BLE001 - 记账失败不阻断取消主链路
            run.usage_recorded = False
            logger.exception(
                "run_cancel_usage 失败 project=%s run_id=%s tokens=%d", project_id, run.run_id, tokens
            )

    @staticmethod
    def _sse(payload: dict[str, Any]) -> str:
        return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
