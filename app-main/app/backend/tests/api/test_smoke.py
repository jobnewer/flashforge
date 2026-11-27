"""后端测试基建冒烟（Q-01 验收）。

只验证三件事：
1. ASGITransport 能打通 FastAPI 应用（不启 uvicorn、不占端口）；
2. 鉴权依赖可被 override（已登录）与保留（401 分支）；
3. 临时 sqlite 与数据工厂可用（404 分支）。

业务规则的完整覆盖在批次 B/C（tests/api、tests/services）。
"""

from __future__ import annotations

from tests.factories import create_project


async def test_health_endpoint(client) -> None:
    response = await client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] in {"healthy", "ok"}


async def test_agent_run_requires_auth(anon_client) -> None:
    response = await anon_client.post(
        "/api/v1/agent/run", json={"project_id": 1, "message": "做一个页面"}
    )
    assert response.status_code == 401


async def test_agent_run_hides_other_users_project(client, db_session) -> None:
    project = await create_project(db_session, user_id="someone_else")
    response = await client.post(
        "/api/v1/agent/run", json={"project_id": project.id, "message": "做一个页面"}
    )
    assert response.status_code == 404


async def test_agent_run_rejects_blank_message(client, db_session) -> None:
    project = await create_project(db_session)
    response = await client.post(
        "/api/v1/agent/run", json={"project_id": project.id, "message": "   "}
    )
    assert response.status_code == 400


async def test_agent_run_rejects_overlong_message(client, db_session) -> None:
    project = await create_project(db_session)
    response = await client.post(
        "/api/v1/agent/run", json={"project_id": project.id, "message": "x" * 20_001}
    )
    assert response.status_code == 400
