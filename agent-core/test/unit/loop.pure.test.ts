import { describe, expect, it } from "vitest";
import {
  addUsage,
  buildClosingPrompt,
  describeToolCallError,
  digestTarget,
  extractSummary,
  previewArgs,
  toTokenUsage,
} from "../../src/agent/loop";

describe("digestTarget", () => {
  it("优先取 path / pattern / command 作为短目标", () => {
    expect(digestTarget('{"path":"src/app.js","content":"x"}')).toBe("src/app.js");
    expect(digestTarget('{"pattern":"TODO"}')).toBe("TODO");
    expect(digestTarget('{"command":"npm run build"}')).toBe("npm run build");
  });

  it("坏 JSON / 空入参 / 没有目标字段 → 空串", () => {
    expect(digestTarget(undefined)).toBe("");
    expect(digestTarget("{not json")).toBe("");
    expect(digestTarget('{"content":"x"}')).toBe("");
  });

  it("目标压缩空白并限长", () => {
    expect(digestTarget('{"command":"npm   run   build"}')).toBe("npm run build");
    expect(digestTarget(JSON.stringify({ path: "a".repeat(200) }))).toHaveLength(80);
  });
});

describe("buildClosingPrompt", () => {
  it("包含需求、步骤序号与成败标记", () => {
    const out = buildClosingPrompt("做一个搜索页", [
      { name: "read_file", target: "index.html", ok: true },
      { name: "run_command", target: "npm run build", ok: false },
    ]);
    expect(out).toContain("用户需求：做一个搜索页");
    expect(out).toContain("1. read_file index.html 成功");
    expect(out).toContain("2. run_command npm run build 失败");
    expect(out).toContain("2-3 句中文");
  });

  it("超过 24 步只带最后 24 步（控制总结轮输入长度）", () => {
    const steps = Array.from({ length: 30 }, (_, i) => ({ name: "t", target: `f${i}`, ok: true }));
    const out = buildClosingPrompt("x", steps);
    expect(out).not.toContain("f0 ");
    expect(out).toContain("30. t f29 成功");
  });
});

describe("addUsage", () => {
  it("无主循环用量时直接返回总结轮用量", () => {
    expect(addUsage(undefined, { inputTokens: 1, outputTokens: 2, totalTokens: 3 })).toEqual({
      inputTokens: 1,
      outputTokens: 2,
      totalTokens: 3,
    });
  });

  it("两段用量逐项相加", () => {
    expect(
      addUsage(
        { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
      ),
    ).toEqual({ inputTokens: 11, outputTokens: 7, totalTokens: 18 });
  });
});

describe("extractSummary", () => {
  it("取最后一行非空文本作为收尾语", () => {
    expect(extractSummary("第一行\n\n  最后的总结语  \n", 3)).toBe("最后的总结语");
  });

  it("最后一行不足 6 字符 → 使用默认总结（带步数）", () => {
    expect(extractSummary("做了什么\n完成", 4)).toBe("已完成 4 步操作。");
  });

  it("无文字输出（纯工具轮）→ 默认总结", () => {
    expect(extractSummary("   \n\n", 7)).toBe("已完成 7 步操作。");
    expect(extractSummary("", 0)).toBe("已完成 0 步操作。");
  });

  it("超长总结截到 300 字符并加省略号", () => {
    const long = "长".repeat(400);
    const summary = extractSummary(long, 1);
    expect(summary).toHaveLength(301);
    expect(summary.endsWith("…")).toBe(true);
  });
});

describe("previewArgs", () => {
  it("对象序列化为单行并压缩连续空白", () => {
    expect(previewArgs({ a: 1, b: "x  y" })).toBe('{"a":1,"b":"x y"}');
    expect(previewArgs({ text: "a\n\nb" })).toBe('{"text":"a\\n\\nb"}');
  });

  it("null/undefined → {}", () => {
    expect(previewArgs(undefined)).toBe("{}");
    expect(previewArgs(null)).toBe("{}");
  });

  it("超过上限截断并加省略号", () => {
    const out = previewArgs({ s: "x".repeat(500) });
    expect(out).toHaveLength(301);
    expect(out.endsWith("…")).toBe(true);
  });

  it("无法 JSON 序列化（循环引用）→ 回退 String()", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(previewArgs(circular)).toBe("[object Object]");
  });
});

describe("toTokenUsage", () => {
  it("AI SDK v5+ 字段（input/output）", () => {
    expect(toTokenUsage({ inputTokens: 10, outputTokens: 5, totalTokens: 15 })).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
    });
  });

  it("旧版字段（prompt/completion），total 缺失时自行相加", () => {
    expect(toTokenUsage({ promptTokens: 10, completionTokens: 5 })).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
    });
  });

  it("全 0 / 非对象 / undefined → undefined", () => {
    expect(toTokenUsage({ inputTokens: 0, outputTokens: 0, totalTokens: 0 })).toBeUndefined();
    expect(toTokenUsage(undefined)).toBeUndefined();
    expect(toTokenUsage("10")).toBeUndefined();
    expect(toTokenUsage(null)).toBeUndefined();
  });
});

describe("describeToolCallError", () => {
  it("参数 JSON 被截断 → 返回可执行的拆写指引，不回显残缺 JSON 原文", () => {
    const raw =
      'Invalid input for tool write_file: JSON parsing failed: Text: {"path": "style.css", "content": "' +
      "x".repeat(24000) +
      '",\nError message: Unterminated string in JSON at position 24159';
    const out = describeToolCallError(raw);

    expect(out).toContain("JSON 不完整");
    expect(out).toContain("append_file");
    expect(out).not.toContain("Unterminated string");
    expect(out.length).toBeLessThan(200);
  });

  it("其他错误 → 限长 400 字符并加省略号", () => {
    const out = describeToolCallError("E".repeat(1000));
    expect(out).toHaveLength(401);
    expect(out.endsWith("…")).toBe(true);
  });

  it("短错误 → 原样返回", () => {
    expect(describeToolCallError("boom")).toBe("boom");
  });
});
