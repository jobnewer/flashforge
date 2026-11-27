"""Agent 运行登记表与取消辅助（单进程内存实现）。

设计依据《Agent任务取消功能技术方案》§4.3：
- 所有方法均为**同步方法**：单事件循环内 dict 增删天然原子；``run_stream.finally``
  中不得有 await（取消作用域下 await 会被立即打断，导致登记表泄漏）。
- key 用 ``project_id``：同一项目同一时刻只允许一个 run（与 agent-core 的
  ``runningRuns`` 锁同一语义，这里只是网关侧的可取消句柄）。
- ``register`` 冲突保护：已存在活跃 run 时返回 False，由调用方拒绝并记 ``run_orphan``，
  绝不静默覆盖 ``upstream``（覆盖会让取消打到旧的 TCP 上）。
- ``sweep`` 做 TTL 兜底：FastAPI 的 ``BackgroundTask`` 在客户端断开时不保证执行，
  不能用于注销。
- dirty 标记：取消/失败后工作区可能残留半成品，下一轮 ``/run`` 需要强制全量对齐
  （技术方案 §4.7.3）。进程重启即清空，合法快照下 ``syncWorkspace`` 本身仍会全量对齐。
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Optional

import httpx

logger = logging.getLogger(__name__)

# 超过该时长没有帧转发即视为孤儿（正常 run 最长 5 分钟，留 10 分钟兜底）
RUN_IDLE_TTL_SECONDS = 600.0


@dataclass(slots=True)
class ActiveRun:
    """一次进行中的 Agent run。字段全部为同步读写，供取消端点与帧处理共享。"""

    run_id: str
    project_id: int
    user_id: str
    started_at: float
    upstream: httpx.Response
    client: httpx.AsyncClient
    # 每次转发帧刷新，供 sweep 判定孤儿
    last_seen: float = 0.0
    # 取消请求已受理（同步置位，作为 done 帧判定点的唯一依据）
    cancel_requested: asyncio.Event = field(default_factory=asyncio.Event)
    # run_stream 收尾完成（finally 内置位，取消端点据此确认锁释放）
    finished: asyncio.Event = field(default_factory=asyncio.Event)
    # user / disconnect / server
    cancel_source: Optional[str] = None
    # 是否已向前端发过 done/error（流结束补帧用）
    terminal_sent: bool = False
    # 是否已跨过提交判定点（为真后取消一律返回 finished）
    committed: bool = False
    # 上游回传的 usage（取消/失败时用于照实记账）
    usage: Optional[dict[str, Any]] = None
    # 用量是否已记账（幂等标记，避免重复累加）
    usage_recorded: bool = False
    # done / cancelled / error，供 run_finish 日志
    outcome: Optional[str] = None

    @classmethod
    def create(
        cls,
        project_id: int,
        user_id: str,
        client: httpx.AsyncClient,
        upstream: httpx.Response,
    ) -> "ActiveRun":
        now = time.monotonic()
        return cls(
            run_id=f"r_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            user_id=user_id,
            started_at=now,
            upstream=upstream,
            client=client,
            last_seen=now,
        )


class AgentRunRegistry:
    """单进程内存登记表。所有方法同步，不做锁。"""

    def __init__(self) -> None:
        self._runs: dict[int, ActiveRun] = {}
        self._dirty: set[int] = set()

    # ------------------------------ 运行登记 ------------------------------

    def register(self, run: ActiveRun) -> bool:
        """登记一个 run；同 project 已有活跃 run 时返回 False（不覆盖）。"""
        existing = self._runs.get(run.project_id)
        if existing is not None:
            logger.warning(
                "run_orphan: register 冲突 run_id=%s project_id=%s existing_run_id=%s age_ms=%d",
                run.run_id,
                run.project_id,
                existing.run_id,
                int((time.monotonic() - existing.last_seen) * 1000),
            )
            return False
        self._runs[run.project_id] = run
        return True

    def get(self, project_id: int) -> Optional[ActiveRun]:
        return self._runs.get(project_id)

    def unregister(self, run: ActiveRun) -> None:
        """幂等注销：只删「同一个对象」，避免误删后注册的新 run。"""
        if self._runs.get(run.project_id) is run:
            del self._runs[run.project_id]

    def sweep(self, now: Optional[float] = None, idle_ttl: float = RUN_IDLE_TTL_SECONDS) -> list[ActiveRun]:
        """清理 TTL 超时的孤儿条目（取消端点、下一次 register 时顺带触发）。"""
        current = time.monotonic() if now is None else now
        stale = [run for run in self._runs.values() if current - run.last_seen > idle_ttl]
        for run in stale:
            self.unregister(run)
            logger.warning(
                "run_orphan: TTL 清理 run_id=%s project_id=%s age_ms=%d",
                run.run_id,
                run.project_id,
                int((current - run.last_seen) * 1000),
            )
        return stale

    def __len__(self) -> int:
        return len(self._runs)

    # ------------------------------ dirty 标记 ------------------------------

    def mark_dirty(self, project_id: int) -> None:
        """取消/失败后工作区可能有半成品，标记下一轮强制全量对齐。"""
        self._dirty.add(project_id)

    def is_dirty(self, project_id: int) -> bool:
        return project_id in self._dirty

    def clear_dirty(self, project_id: int) -> None:
        self._dirty.discard(project_id)


# 模块级单例：单进程部署下即为服务端真源（多实例属 M3 边界，见方案 §8 R3）
run_registry = AgentRunRegistry()
