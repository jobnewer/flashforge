"""后端测试基建（Q-01）。

固化三件事，缺一会串味或 flaky：

1. **数据库**：临时 sqlite 文件。环境变量必须在导入 ``core.config`` / ``main``
   之前写入——``core/config.py`` 的 ``load_dotenv(override=False)`` 不覆盖真实
   环境变量，因此这里直接赋值即可压过 ``app/.env`` 中的生产配置。
2. **外部依赖**：``AGENT_CORE_URL`` 指向不可达的假地址，出站请求一律由用例用
   ``httpx.MockTransport`` 替换（见 tests/services/），测试零网络、不依赖 agent-core。
3. **进程级单例**：``run_registry`` 与 ``_BACKGROUND_TASKS`` 是模块级全局状态，
   每个用例前后清理，避免串味与 flaky。

建表方式：D 阶段先用 ``Base.metadata.create_all``（fast 模式）。alembic 迁移
冒烟（批次 E）待 env.py 支持从环境变量取 URL 后再接入，见方案 §3.2。
"""

from __future__ import annotations

import importlib
import os
import pkgutil
import sys
from pathlib import Path
from typing import Any, AsyncIterator, Iterator

import pytest
import pytest_asyncio

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

# ---------------------------------------------------------------------------
# 环境固化：必须发生在任何 backend 模块被导入之前
# ---------------------------------------------------------------------------

_TMP_DIR = BACKEND_ROOT / "tests" / ".tmp"
_TMP_DIR.mkdir(parents=True, exist_ok=True)
TEST_DATABASE_PATH = _TMP_DIR / "test.db"

# 强制覆盖，绝不允许测试连上 .env / 系统环境里的真实数据库
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{TEST_DATABASE_PATH.as_posix()}"
os.environ["AGENT_CORE_URL"] = "http://agent-core.test"
os.environ["MGX_IGNORE_MODULE_INIT"] = "true"

TEST_USER_ID = "u_test"
TEST_USER_NAME = "测试用户"
TEST_USER_EMAIL = "tester@example.test"


def _load_models() -> None:
    """导入 models 包下所有模块，确保 Base.metadata 收录全部表。"""
    import models

    for _, module_name, _ in pkgutil.iter_modules(models.__path__):
        importlib.import_module(f"models.{module_name}")


async def _create_schema(manager: Any) -> None:
    from core.database import Base

    _load_models()
    engine = await manager.get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


async def _truncate_all(manager: Any) -> None:
    """清空所有表：服务层会 commit，rollback 隔离无效，只能按表删除。"""
    from core.database import Base
    from sqlalchemy import delete

    engine = await manager.get_engine()
    async with engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            await conn.execute(delete(table))


# ---------------------------------------------------------------------------
# 数据库
# ---------------------------------------------------------------------------


@pytest_asyncio.fixture(scope="session")
async def app_db() -> AsyncIterator[Any]:
    """会话级数据库：临时 sqlite + 全表 schema。"""
    if TEST_DATABASE_PATH.exists():
        TEST_DATABASE_PATH.unlink()

    from core.database import db_manager

    await db_manager.ensure_connected()
    await _create_schema(db_manager)
    yield db_manager
    await db_manager.close_db()


@pytest_asyncio.fixture
async def db_session(app_db: Any) -> AsyncIterator[Any]:
    """用例级会话；用例结束后清空所有表，保证下一个用例从空库开始。"""
    from core.database import db_manager

    async with db_manager.session() as session:
        yield session
    await _truncate_all(db_manager)


# ---------------------------------------------------------------------------
# HTTP 客户端（进程内 ASGI，不启 uvicorn、不占端口）
# ---------------------------------------------------------------------------


@pytest_asyncio.fixture
async def client(app_db: Any) -> AsyncIterator[Any]:
    """已登录客户端：用 dependency_overrides 注入固定测试用户。"""
    from httpx import ASGITransport, AsyncClient

    from dependencies.auth import get_current_user
    from main import app
    from schemas.auth import UserResponse

    async def _current_user() -> UserResponse:
        return UserResponse(id=TEST_USER_ID, email=TEST_USER_EMAIL, name=TEST_USER_NAME, role="user")

    app.dependency_overrides[get_current_user] = _current_user
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http_client:
            yield http_client
    finally:
        app.dependency_overrides.pop(get_current_user, None)


@pytest_asyncio.fixture
async def anon_client(app_db: Any) -> AsyncIterator[Any]:
    """未登录客户端：不 override 鉴权依赖，专门覆盖 401 分支。"""
    from httpx import ASGITransport, AsyncClient

    from main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http_client:
        yield http_client


# ---------------------------------------------------------------------------
# 进程级全局状态
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def reset_process_state() -> Iterator[None]:
    """清理 run 登记表与后台任务，避免跨用例串味。"""
    from services.agent import _BACKGROUND_TASKS
    from services.agent_runs import run_registry

    def _clear() -> None:
        run_registry._runs.clear()  # noqa: SLF001 - 测试基建只读清理
        run_registry._dirty.clear()  # noqa: SLF001
        for task in list(_BACKGROUND_TASKS):
            task.cancel()
        _BACKGROUND_TASKS.clear()

    _clear()
    yield
    _clear()
