"""发布域纯函数用例（批次 A，T1）。

覆盖 services/publish.py 中不依赖 DB / 网络的全部规则：
路径归一化、slug 校验、快照限额、内容 hash、origin 解析、MIME 映射。
"""

from __future__ import annotations

import pytest
from core.config import settings
from services.publish import (
    PublishError,
    _format_origin,
    _origin_parts,
    build_snapshot,
    compute_files_hash,
    content_type_for,
    draft_files_hash,
    normalize_rel_path,
    normalize_request_path,
    slugify,
    validate_slug,
)


# ---------------------------------------------------------------------------
# normalize_rel_path
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("index.html", "index.html"),
        ("./index.html", "index.html"),
        ("././a/b.txt", "a/b.txt"),
        ("a//b/./c.css", "a/b/c.css"),
        ("a\\b\\c.js", "a/b/c.js"),
        ("  assets/logo.png  ", "assets/logo.png"),
    ],
)
def test_normalize_rel_path_accepts_safe_paths(raw: str, expected: str) -> None:
    assert normalize_rel_path(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "   ",
        "/etc/passwd",
        "../secret.txt",
        "a/../../b.txt",
        "a\x00b.txt",
        None,
        123,
    ],
)
def test_normalize_rel_path_rejects_escapes(raw: object) -> None:
    assert normalize_rel_path(raw) is None


# ---------------------------------------------------------------------------
# normalize_request_path
# ---------------------------------------------------------------------------


def test_normalize_request_path_decodes_before_escape_check() -> None:
    # %2e%2e%2f = ../，必须在解码后再判定，否则会绕过目录检查
    assert normalize_request_path("%2e%2e%2fsecret.txt") is None


def test_normalize_request_path_rejects_leading_slash() -> None:
    assert normalize_request_path("/index.html") is None
    assert normalize_request_path("%2Findex.html") is None


def test_normalize_request_path_collapses_segments() -> None:
    assert normalize_request_path("./assets/app.css") == "assets/app.css"
    assert normalize_request_path("assets//app.css") == "assets/app.css"
    assert normalize_request_path("") == ""


# ---------------------------------------------------------------------------
# slugify / validate_slug
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("title", "expected"),
    [
        ("My Cool App", "my-cool-app"),
        ("我的咖啡店 App", "app"),
        ("纯中文标题", "app"),
        ("Already-slugged", "already-slugged"),
        ("multiple   spaces", "multiple-spaces"),
        ("特殊!!!字符$$$", "app"),
    ],
)
def test_slugify(title: str, expected: str) -> None:
    assert slugify(title) == expected


def test_slugify_truncates_to_32_chars() -> None:
    result = slugify("a" * 80)
    assert len(result) <= 32
    assert result == "a" * 32


@pytest.mark.parametrize("slug", ["my-app", "app1", "a1b", "docs-v2", "123-abc"])
def test_validate_slug_accepts_valid(slug: str) -> None:
    assert validate_slug(slug) is None


def test_validate_slug_rejects_empty() -> None:
    assert validate_slug("") == "请填写访问路径"


@pytest.mark.parametrize("slug", ["ab", "a" * 49])
def test_validate_slug_rejects_length(slug: str) -> None:
    assert "长度" in (validate_slug(slug) or "")


@pytest.mark.parametrize("slug", ["My-App", "app_1", "-abc", "abc-", "app.b", "应用名"])
def test_validate_slug_rejects_bad_pattern(slug: str) -> None:
    assert "小写字母" in (validate_slug(slug) or "")


def test_validate_slug_rejects_double_dash() -> None:
    assert validate_slug("my--app") == "访问路径不能包含连续的中划线"


def test_validate_slug_rejects_pure_digits() -> None:
    assert validate_slug("12345") == "访问路径不能是纯数字"


def test_validate_slug_rejects_reserved_word() -> None:
    assert validate_slug("admin") == "该访问路径为系统保留字，请换一个"


# ---------------------------------------------------------------------------
# compute_files_hash
# ---------------------------------------------------------------------------


def _file(path: str, content: str) -> dict[str, str]:
    return {"path": path, "language": "", "content": content}


def test_compute_files_hash_is_order_independent() -> None:
    left = [_file("a.html", "A"), _file("b.css", "B")]
    right = [_file("b.css", "B"), _file("a.html", "A")]
    assert compute_files_hash(left) == compute_files_hash(right)


def test_compute_files_hash_changes_with_content() -> None:
    assert compute_files_hash([_file("a.html", "A")]) != compute_files_hash([_file("a.html", "A ")])


def test_compute_files_hash_is_stable() -> None:
    files = [_file("index.html", "<h1>hi</h1>")]
    assert compute_files_hash(files) == compute_files_hash(files)


# ---------------------------------------------------------------------------
# build_snapshot
# ---------------------------------------------------------------------------


def test_build_snapshot_requires_index_html() -> None:
    with pytest.raises(PublishError) as excinfo:
        build_snapshot([_file("main.html", "<h1>no index</h1>")])
    assert excinfo.value.status_code == 422
    assert "index.html" in excinfo.value.detail


def test_build_snapshot_rejects_duplicate_paths() -> None:
    with pytest.raises(PublishError) as excinfo:
        build_snapshot([_file("index.html", "A"), _file("./index.html", "B")])
    assert excinfo.value.status_code == 422
    assert "重复路径" in excinfo.value.detail


def test_build_snapshot_rejects_illegal_path() -> None:
    with pytest.raises(PublishError) as excinfo:
        build_snapshot([_file("index.html", "A"), _file("../evil.html", "B")])
    assert excinfo.value.status_code == 422
    assert "非法文件路径" in excinfo.value.detail


def test_build_snapshot_counts_utf8_bytes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "publish_max_files", 10)
    files, entry, count, total = build_snapshot([_file("index.html", "中文")])
    assert entry == "index.html"
    assert count == 1
    assert total == len("中文".encode("utf-8"))


def test_build_snapshot_rejects_too_many_files(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "publish_max_files", 1)
    with pytest.raises(PublishError) as excinfo:
        build_snapshot([_file("index.html", "A"), _file("a.css", "B")])
    assert excinfo.value.status_code == 413


def test_build_snapshot_rejects_oversized_file(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "publish_max_file_bytes", 4)
    with pytest.raises(PublishError) as excinfo:
        build_snapshot([_file("index.html", "12345")])
    assert excinfo.value.status_code == 413


def test_build_snapshot_rejects_oversized_total(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "publish_max_file_bytes", 100)
    monkeypatch.setattr(settings, "publish_max_total_bytes", 8)
    with pytest.raises(PublishError) as excinfo:
        build_snapshot([_file("index.html", "12345"), _file("a.css", "67890")])
    assert excinfo.value.status_code == 413


# ---------------------------------------------------------------------------
# draft_files_hash
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("raw", [None, "", "not-json"])
def test_draft_files_hash_treats_unparseable_json_as_empty(raw: object) -> None:
    # 空/坏 JSON 被解析为"无产物"，得到空文档 hash；与线上 hash 不等 ⇒ 仍判定为有未发布变更
    assert draft_files_hash(raw) == compute_files_hash([])  # type: ignore[arg-type]


def test_draft_files_hash_returns_none_for_structurally_invalid_files() -> None:
    # 文件条目不是 {path, content} 对象时才算"不合法"，返回 None
    assert draft_files_hash("[1, 2]") is None


def test_draft_files_hash_matches_compute_files_hash() -> None:
    import json

    files = [_file("index.html", "<h1>hi</h1>")]
    assert draft_files_hash(json.dumps(files, ensure_ascii=False)) == compute_files_hash(files)


# ---------------------------------------------------------------------------
# origin 解析
# ---------------------------------------------------------------------------


def test_origin_parts_fills_default_port() -> None:
    assert _origin_parts("https://example.com") == ("https", "example.com", 443)
    assert _origin_parts("http://example.com") == ("http", "example.com", 80)
    assert _origin_parts("http://example.com:8080") == ("http", "example.com", 8080)


def test_origin_parts_rejects_invalid() -> None:
    assert _origin_parts("") is None
    assert _origin_parts("not-a-url") is None
    assert _origin_parts("http://host:abc") is None


def test_format_origin_omits_default_port() -> None:
    assert _format_origin("https", "example.com", 443) == "https://example.com"
    assert _format_origin("http", "example.com", 80) == "http://example.com"
    assert _format_origin("http", "example.com", 8000) == "http://example.com:8000"


def test_format_origin_wraps_ipv6_host() -> None:
    assert _format_origin("http", "::1", 8000) == "http://[::1]:8000"


# ---------------------------------------------------------------------------
# MIME
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("index.html", "text/html; charset=utf-8"),
        ("APP.CSS", "text/css; charset=utf-8"),
        ("assets/logo.PNG", "image/png"),
        ("data.json", "application/json; charset=utf-8"),
        ("unknown.bin", "application/octet-stream"),
    ],
)
def test_content_type_for(path: str, expected: str) -> None:
    assert content_type_for(path) == expected
