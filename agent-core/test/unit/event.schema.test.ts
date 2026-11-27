import { describe, expect, it } from "vitest";
import { agentEventSchema, isAgentEvent, parseAgentEvent } from "../../src/agent/event.schema";

/**
 * L1：事件协议 schema 自身的行为。
 * 分类依据 = 线上可能出现的最坏输入，不是"随便写几个错例"。
 */
describe("agentEventSchema：合法事件", () => {
  const valid: unknown[] = [
    { type: "text", text: "" },
    { type: "text", text: "你好\n世界" },
    { type: "tool_start", id: "call_1", name: "read_file", argsPreview: '{"path":"a.txt"}' },
    { type: "tool_end", id: "call_1", name: "read_file", ok: true, resultPreview: "ok" },
    { type: "tool_end", id: "call_1", name: "read_file", ok: false, resultPreview: "ERROR: ..." },
    { type: "done", summary: "已完成 0 步操作。", steps: 0 },
    {
      type: "done",
      summary: "ok",
      steps: 3,
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
    },
    { type: "error", message: "boom" },
  ];

  it.each(valid)("通过：%j", (event) => {
    expect(isAgentEvent(event)).toBe(true);
    expect(() => parseAgentEvent(event)).not.toThrow();
  });

  it("允许附加未知字段（向前兼容：新增字段不破坏旧解析方）", () => {
    expect(isAgentEvent({ type: "text", text: "x", futureField: 1 })).toBe(true);
  });
});

describe("agentEventSchema：非法事件", () => {
  const invalid: unknown[] = [
    null,
    undefined,
    123,
    "text",
    [],
    {},
    { type: "unknown", text: "x" },
    { type: "text" },
    { type: "text", text: 42 },
    { type: "tool_start", id: "c" },
    { type: "tool_start", id: "c", name: "n" },
    { type: "tool_end", id: "c", name: "n", ok: "true", resultPreview: "x" },
    { type: "done", summary: "s", steps: -1 },
    { type: "done", summary: "s", steps: 1.5 },
    { type: "done", summary: "s", steps: "3" },
    { type: "done", summary: "s", steps: 1, usage: { inputTokens: 1 } },
    { type: "error" },
    { type: "error", message: null },
  ];

  it.each(invalid)("拒绝：%j", (event) => {
    expect(isAgentEvent(event)).toBe(false);
    expect(() => parseAgentEvent(event)).toThrow();
  });

  it("strict parse 报出的错误带路径（便于排查出站坏帧）", () => {
    try {
      parseAgentEvent({ type: "done", summary: "s" });
      expect.unreachable("应当抛错");
    } catch (err) {
      expect(String(err)).toContain("steps");
    }
  });
});

describe("schema 与手写类型的一致性", () => {
  it("导出的 schema 覆盖全部 type 字面量", () => {
    const types = agentEventSchema.options.map((o) => o.shape.type.value).sort();
    expect(types).toEqual(["done", "error", "text", "tool_end", "tool_start"]);
  });
});
