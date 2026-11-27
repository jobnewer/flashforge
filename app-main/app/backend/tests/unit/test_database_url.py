"""数据库 URL 归一化用例（批次 A，T1）。

core/database.py 的驱动替换与查询参数清洗决定"部署环境能否连上库"，
这段逻辑只在真实部署时才被触发，最容易在本地"看起来没问题"。
"""

from __future__ import annotations

import pytest
from core.database import (
    DatabaseManager,
    _ASYNC_CAPABLE_DRIVERS,
    prepare_async_database_url,
)
from sqlalchemy.engine import make_url


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("sqlite:///./app.db", "sqlite+aiosqlite:///./app.db"),
        ("sqlite+aiosqlite:///./app.db", "sqlite+aiosqlite:///./app.db"),
        ("postgresql://u:p@host:5432/db", "postgresql+asyncpg://u:p@host:5432/db"),
        ("postgres://u:p@host:5432/db", "postgresql+asyncpg://u:p@host:5432/db"),
        ("postgresql+psycopg2://u:p@host:5432/db", "postgresql+asyncpg://u:p@host:5432/db"),
    ],
)
def test_normalize_replaces_sync_driver(raw: str, expected: str) -> None:
    assert DatabaseManager._normalize_async_database_url(raw) == expected


def raw_for(driver: str) -> str:
    """按驱动构造可解析的 URL（sqlite 无主机名）。"""
    if driver == "aiosqlite":
        return "sqlite+aiosqlite:///./app.db"
    return f"postgresql+{driver}://u:p@host/db"


def test_normalize_keeps_already_async_drivers() -> None:
    for driver in sorted(_ASYNC_CAPABLE_DRIVERS):
        normalized = DatabaseManager._normalize_async_database_url(raw_for(driver))
        assert f"+{driver}" in normalized


def test_normalize_leaves_unknown_scheme_untouched() -> None:
    raw = "oracle://u:p@host/db"
    assert DatabaseManager._normalize_async_database_url(raw) == raw


def test_normalize_returns_original_when_unparseable() -> None:
    raw = "://broken url"
    assert DatabaseManager._normalize_async_database_url(raw) == raw


# ---------------------------------------------------------------------------
# asyncpg 查询参数清洗
# ---------------------------------------------------------------------------


def test_sslmode_is_mapped_to_ssl() -> None:
    url = make_url(DatabaseManager._normalize_async_database_url("postgresql://u:p@host/db?sslmode=require"))
    assert url.query.get("ssl") == "require"
    assert "sslmode" not in url.query


def test_existing_ssl_wins_over_conflicting_sslmode() -> None:
    url = make_url(
        DatabaseManager._normalize_async_database_url(
            "postgresql://u:p@host/db?sslmode=require&ssl=verify-full"
        )
    )
    assert url.query.get("ssl") == "verify-full"
    assert "sslmode" not in url.query


def test_channel_binding_is_removed() -> None:
    url = make_url(
        DatabaseManager._normalize_async_database_url(
            "postgresql://u:p@host/db?channel_binding=require&application_name=atoms"
        )
    )
    assert "channel_binding" not in url.query
    assert url.query.get("application_name") == "atoms"


def test_sync_driver_keeps_sslmode() -> None:
    # psycopg 认 libpq 写法，清洗只针对 asyncpg，不能顺手改掉
    normalized = DatabaseManager._normalize_async_database_url("postgresql+psycopg://u:p@host/db?sslmode=require")
    assert "sslmode=require" in normalized


def test_password_special_chars_survive_normalization() -> None:
    raw = "postgresql://user:p%40ss%3Aword@host:5432/db"
    normalized = prepare_async_database_url(raw)
    assert make_url(normalized).password == "p@ss:word"
