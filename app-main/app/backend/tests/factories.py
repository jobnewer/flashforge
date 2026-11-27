"""数据工厂：让用例只描述「与断言有关的那几个字段」。

约定：
- 每个工厂都有合理的默认值，单个用例通过 ``**overrides`` 改一两个字段即可；
- ``create_*`` 负责 add + commit + refresh，返回值可直接用于断言；
- 不在这里断言任何业务规则，规则属于 services 层用例。
"""

from __future__ import annotations

import json
from typing import Any

from models.projects import Projects

DEFAULT_FILES: list[dict[str, str]] = [
    {
        "path": "index.html",
        "language": "html",
        "content": '<!doctype html><html><body><h1>演示页</h1></body></html>',
    }
]

DEFAULT_MESSAGES: list[dict[str, Any]] = [
    {"id": "m1", "role": "user", "content": "做一个演示页", "createdAt": 1735689600000}
]

DEFAULT_STEPS: list[dict[str, Any]] = [
    {
        "id": "t1",
        "agent": "工程",
        "label": "写入文件",
        "detail": "index.html",
        "durationMs": 12,
        "ok": True,
    }
]


def project_row(user_id: str = "u_test", **overrides: Any) -> Projects:
    """构造（未入库的）项目 ORM 对象。"""
    data: dict[str, Any] = {
        "name": "测试项目",
        "prompt": "做一个演示页",
        "kind": "web",
        "accent": "#4f46e5",
        "model": "atom-pro",
        "files_json": json.dumps(DEFAULT_FILES, ensure_ascii=False),
        "messages_json": json.dumps(DEFAULT_MESSAGES, ensure_ascii=False),
        "steps_json": json.dumps(DEFAULT_STEPS, ensure_ascii=False),
        "tokens": 0,
        "user_id": user_id,
    }
    data.update(overrides)
    return Projects(**data)


async def create_project(session: Any, user_id: str = "u_test", **overrides: Any) -> Projects:
    """入库一个项目并返回带主键的实例。"""
    project = project_row(user_id=user_id, **overrides)
    session.add(project)
    await session.commit()
    await session.refresh(project)
    return project
