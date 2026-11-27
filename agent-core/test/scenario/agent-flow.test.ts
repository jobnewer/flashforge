import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "../../src/agent/context";
import { isAgentEvent } from "../../src/agent/event.schema";
import { runAgent, type RunAgentOptions } from "../../src/agent/loop";
import { startMockLLM, type MockLLM, type MockTurn } from "../helpers/mock-llm";
import {
  assertErrorDoneExclusive,
  assertNoSilentHang,
  assertProtocolInvariants,
  assertToolPairs,
} from "../helpers/sse-client";
import { createTempWorkspace } from "../helpers/temp-workspace";

/**
 * L3 场景：runAgent 直连 + 独立 mock（同进程，无网络、无真实 key）。
 * 覆盖《Agent测试与回归验证方案》§6.3：自纠、坏参数补事件对、maxSteps、超时/取消、上游 5xx、流内坏帧。
 * 「断流放锁」需要真实连接，已由契约层 P6 覆盖（test/contract/http-api.test.ts）。
 */

const mocks: MockLLM[] = [];

async function mockWith(script?: MockTurn[]): Promise<MockLLM> {
  const mock = await startMockLLM(0, script ? { script } : {});
  mocks.push(mock);
  vi.stubEnv("DEEPSEEK_API_KEY", "mock-key");
  vi.stubEnv("DEEPSEEK_BASE_URL", `http://127.0.0.1:${mock.port}/v1`);
  return mock;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (mocks.length > 0) await mocks.pop()!.close();
});

async function run(
  prompt = "做一个页面",
  extra: Partial<RunAgentOptions> = {},
): Promise<{ appPath: string; events: AgentEvent[]; result: Awaited<ReturnType<typeof runAgent>> }> {
  const appPath = await createTempWorkspace("agent-core-scenario-");
  const events: AgentEvent[] = [];
  const result = await runAgent({ prompt, appPath, emit: (e) => events.push(e), ...extra });
  return { appPath, events, result };
}

/** 所有事件都必须能过协议 schema */
function expectAllValid(events: AgentEvent[]): void {
  for (const e of events) expect(isAgentEvent(e), JSON.stringify(e)).toBe(true);
}

function findError(events: AgentEvent[]): string {
  const err = events.find((e) => e.type === "error");
  if (!err || err.type !== "error") throw new Error(`未找到 error 事件: ${JSON.stringify(events)}`);
  return err.message;
}

describe("L3：正常主链路", () => {
  it("3 步工具：事件成对、done 收尾、文件落盘、观察结果回传模型", async () => {
    const mock = await mockWith();
    const { appPath, events, result } = await run();

    expect(result).toMatchObject({ aborted: false, toolSteps: 3, profileId: "atom-pro" });
    expectAllValid(events);
    assertProtocolInvariants(events);

    expect(events.filter((e) => e.type === "tool_start")).toHaveLength(3);
    expect(events.at(-1)).toMatchObject({ type: "done", steps: 3 });

    const text = events.map((e) => (e.type === "text" ? e.text : "")).join("");
    expect(text).toContain("任务完成");

    // 工具真实落盘
    expect(await readFile(path.join(appPath, "index.html"), "utf8")).toContain("Hello Agent");
    expect(await readFile(path.join(appPath, "style.css"), "utf8")).toContain("body");
    expect(await readFile(path.join(appPath, "app.js"), "utf8")).toContain("title");

    // 第 2 次请求带回了 3 条工具观察结果
    expect(mock.requests).toHaveLength(2);
    const secondMessages = mock.requests[1].messages as Array<{ role?: string }>;
    expect(secondMessages.filter((m) => m.role === "tool")).toHaveLength(3);
  });
});

describe("L3：自纠", () => {
  it("首次路径逃逸得到 ERROR，观察回传后第二轮成功", async () => {
    const mock = await mockWith([
      { toolCalls: [{ name: "write_file", args: { path: "../escape.txt", content: "x" } }] },
      { toolCalls: [{ name: "write_file", args: { path: "index.html", content: "<h1>ok</h1>" } }] },
      { text: "路径已修正，页面已生成。" },
    ]);

    const { appPath, events, result } = await run();

    expect(result).toMatchObject({ aborted: false, toolSteps: 2 });
    assertProtocolInvariants(events);

    const ends = events.filter((e) => e.type === "tool_end");
    expect(ends).toHaveLength(2);
    expect(ends[0]).toMatchObject({ ok: false });
    expect(ends[0].type === "tool_end" && ends[0].resultPreview).toContain("ERROR");
    expect(ends[1]).toMatchObject({ ok: true });

    // 关键：ERROR 观察结果真的喂回了模型（而不是只发给前端）
    const secondMessages = mock.requests[1].messages as Array<{ role?: string; content?: unknown }>;
    const toolMessages = secondMessages.filter((m) => m.role === "tool");
    expect(JSON.stringify(toolMessages)).toContain("ERROR");

    // 逃逸文件不存在，修正后的文件存在
    await expect(stat(path.join(appPath, "..", "escape.txt"))).rejects.toThrow();
    expect(await readFile(path.join(appPath, "index.html"), "utf8")).toBe("<h1>ok</h1>");
  });
});

describe("L3：坏参数与步数上限", () => {
  it("inputSchema 校验失败：补 event 对（ok=false），maxSteps 截断后 done.steps 与事件一致", async () => {
    const mock = await mockWith([{ badArgs: true }]);
    const { events, result } = await run("x", { maxSteps: 2 });

    expect(result.toolSteps).toBe(2);
    assertToolPairs(events);
    assertNoSilentHang(events);

    const ends = events.filter((e) => e.type === "tool_end");
    expect(ends).toHaveLength(2);
    for (const e of ends) {
      expect(e).toMatchObject({ ok: false, name: "write_file" });
      if (e.type === "tool_end") expect(e.resultPreview).toContain("工具执行失败");
    }

    expect(events.at(-1)).toMatchObject({ type: "done", steps: 2 });
    // maxSteps=2：主链路只发生 2 次模型调用；跑满后自动补 1 次收尾总结（不带 tools）
    expect(mock.requests).toHaveLength(3);
    expect(JSON.parse(mock.requests[2].raw)).not.toHaveProperty("tools");
    // 工具全失败也要给用户一句结论，而不是只留失败卡片
    expect(result.summary).toBe("mock-closing: 本轮已完成。");
  });
});

describe("L3：收尾总结轮", () => {
  it("跑满步数且最后一轮仍在调工具：自动补结论，text 帧在 done 之前", async () => {
    const closingText = "已新增 a.txt 与 b.txt 两个示例文件，本轮未执行构建验证。";
    const mock = await mockWith([
      { toolCalls: [{ name: "write_file", args: { path: "a.txt", content: "a" } }] },
      { toolCalls: [{ name: "write_file", args: { path: "b.txt", content: "b" } }] },
      { text: closingText },
    ]);

    const { events, result } = await run("写两个文件", { maxSteps: 2 });

    expect(result).toMatchObject({ aborted: false, toolSteps: 2, summary: closingText });
    assertProtocolInvariants(events);
    expectAllValid(events);

    // 主链路 2 次模型调用 + 收尾总结 1 次；总结请求不带 tools
    expect(mock.requests).toHaveLength(3);
    const closingBody = JSON.parse(mock.requests[2].raw) as { tools?: unknown };
    expect(closingBody.tools).toBeUndefined();

    // 总结以 text 事件发出，且 done 仍在最后（协议 P2）
    const texts = events.filter((e) => e.type === "text");
    expect(texts.at(-1)).toMatchObject({ type: "text", text: closingText });
    expect(events.at(-1)).toMatchObject({ type: "done", summary: closingText, steps: 2 });
  });

  it("最后一轮已有结论文字：不再发起总结调用", async () => {
    const mock = await mockWith();
    const { events } = await run();

    // 默认剧本第 2 轮给收尾文本 → 不追加总结轮
    expect(mock.requests).toHaveLength(2);
    expect(events.some((e) => e.type === "text" && e.text.includes("任务完成"))).toBe(true);
  });
});

describe("L3：失败与取消", () => {
  it("上游 5xx：只有 error（无 done），run 标记 aborted", async () => {
    await mockWith([{ httpStatus: 500 }]);
    const { events, result } = await run();

    expect(result.aborted).toBe(true);
    // AI SDK 默认重试 2 次后把上游错误原样作为 error part 抛给消费方；断言错误来源于上游而非中文包装
    expect(findError(events)).toContain("mock upstream 500");
    expect(events.filter((e) => e.type === "error")).toHaveLength(1);
    expect(events.some((e) => e.type === "done")).toBe(false);
    assertErrorDoneExclusive(events);
    expectAllValid(events);
  });

  it("流内坏帧：只有 error（无 done），不静默补 done（D-E）", async () => {
    await mockWith([{ malformed: true }]);
    const { events, result } = await run();

    expect(result.aborted).toBe(true);
    expect(events.filter((e) => e.type === "error")).toHaveLength(1);
    expect(events.some((e) => e.type === "done")).toBe(false);
    assertErrorDoneExclusive(events);
    expectAllValid(events);
  });

  it("超时：文案是「运行超过 N 秒上限」", async () => {
    await mockWith([{ delayMs: 2_000, text: "x" }]);
    const { events, result } = await run("x", { timeoutMs: 300 });

    expect(result.aborted).toBe(true);
    expect(findError(events)).toContain("运行超过");
    expect(events.some((e) => e.type === "done")).toBe(false);
  }, 15_000);

  it("外部取消：文案是「运行已被取消」（与超时可区分）", async () => {
    await mockWith([{ delayMs: 2_000, text: "x" }]);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 150);
    try {
      const { events, result } = await run("x", { abortSignal: controller.signal });
      expect(result.aborted).toBe(true);
      expect(findError(events)).toContain("运行已被取消");
      expect(events.some((e) => e.type === "done")).toBe(false);
    } finally {
      clearTimeout(timer);
    }
  }, 15_000);
});
