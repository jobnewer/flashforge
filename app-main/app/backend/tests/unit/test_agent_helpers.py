"""Agent 网关纯函数用例（批次 A，T1）。

覆盖 services/agent.py 中与 SSE 协议、步骤渲染、用量解析相关的无副作用函数。
这些函数是网关"改写协议"的唯一位置，回归成本最高、单测成本最低。
"""

from __future__ import annotations

import pytest
from services.agent import (
    _NOTE_LIMIT,
    _clip_note,
    _frame_payload,
    _parse_list,
    _trim_text,
    _usage_tokens,
    label_for_tool,
    role_for_tool,
)

# ---------------------------------------------------------------------------
# 工具 → 角色 / 标签（与前端 lib/agent.ts 必须一致，契约阶段会逐项比对）
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("tool", "expected"),
    [
        ("grep", "架构"),
        ("read_file", "架构"),
        ("list_files", "架构"),
        ("write_file", "工程"),
        ("append_file", "工程"),
        ("edit_file", "工程"),
        ("run_command", "测试"),
        ("unknown_tool", "工程"),
    ],
)
def test_role_for_tool(tool: str, expected: str) -> None:
    assert role_for_tool(tool) == expected


@pytest.mark.parametrize(
    ("tool", "expected"),
    [
        ("read_file", "读取文件"),
        ("list_files", "浏览目录"),
        ("grep", "搜索代码"),
        ("write_file", "写入文件"),
        ("append_file", "追加文件"),
        ("edit_file", "修改文件"),
        ("run_command", "运行命令"),
        ("update_todos", "更新任务"),
        ("unknown_tool", "unknown_tool"),
    ],
)
def test_label_for_tool(tool: str, expected: str) -> None:
    assert label_for_tool(tool) == expected


# ---------------------------------------------------------------------------
# 旁白 / 正文裁剪
# ---------------------------------------------------------------------------


def test_clip_note_flattens_whitespace() -> None:
    assert _clip_note("第一行\n\n第二行\t缩进") == "第一行 第二行 缩进"


def test_clip_note_keeps_short_text_untouched() -> None:
    assert _clip_note("简短说明") == "简短说明"


def test_clip_note_truncates_at_limit_with_ellipsis() -> None:
    result = _clip_note("字" * (_NOTE_LIMIT + 50))
    assert len(result) == _NOTE_LIMIT + 1
    assert result.endswith("…")


def test_clip_note_boundary_exactly_at_limit() -> None:
    text = "a" * _NOTE_LIMIT
    assert _clip_note(text) == text


def test_trim_text_preserves_newlines_and_indent() -> None:
    text = "标题\n\n    缩进代码"
    assert _trim_text(text, 100) == text


def test_trim_text_strips_and_truncates() -> None:
    result = _trim_text("   " + "a" * 20 + "   ", 10)
    assert result == "a" * 10 + "…"


def test_trim_text_keeps_short_text_untouched() -> None:
    assert _trim_text(" short ", 100) == "short"


# ---------------------------------------------------------------------------
# usage 解析
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("usage", "expected"),
    [
        (None, 0),
        ({}, 0),
        ({"totalTokens": 12}, 12),
        ({"totalTokens": "12"}, 12),
        ({"totalTokens": "abc"}, 0),
        ({"totalTokens": -5}, 0),
        ({"totalTokens": None}, 0),
        ([1, 2], 0),
    ],
)
def test_usage_tokens(usage: object, expected: int) -> None:
    assert _usage_tokens(usage) == expected  # type: ignore[arg-type]


# ---------------------------------------------------------------------------
# JSON 字段解析
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, []),
        ("", []),
        ("not-json", []),
        ('{"a": 1}', []),
        ('[{"id": "1"}]', [{"id": "1"}]),
    ],
)
def test_parse_list(raw: object, expected: list[object]) -> None:
    assert _parse_list(raw) == expected  # type: ignore[arg-type]


# ---------------------------------------------------------------------------
# SSE 帧解析
# ---------------------------------------------------------------------------


def test_frame_payload_parses_data_line() -> None:
    assert _frame_payload('data: {"type": "text", "text": "hi"}') == {"type": "text", "text": "hi"}


def test_frame_payload_ignores_comment_frames() -> None:
    assert _frame_payload(": connected") is None
    assert _frame_payload("event: ping") is None


def test_frame_payload_returns_none_for_broken_json() -> None:
    assert _frame_payload("data: {broken") is None


def test_frame_payload_rejects_non_object_json() -> None:
    assert _frame_payload("data: [1, 2]") is None
    assert _frame_payload('data: "text"') is None


def test_frame_payload_merges_multiple_data_lines() -> None:
    frame = 'data: {"type":\ndata: "done"}'
    assert _frame_payload(frame) == {"type": "done"}


def test_frame_payload_ignores_leading_whitespace_before_data() -> None:
    # SSE 规范允许 data: 前有空白；当前实现只识别行首 data:，这里锁定既有行为
    assert _frame_payload('  data: {"type": "text"}') is None
