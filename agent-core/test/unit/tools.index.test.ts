import { describe, expect, it } from "vitest";
import { ALL_TOOLS, buildToolSet } from "../../src/tools";
import { createTempWorkspace, createTestContext, seedFiles } from "../helpers/temp-workspace";

// ToolSet 的 execute 类型带 SDK 内部元信息，这里只关心事件与返回值
type Executable = { execute?: (args: unknown, options: unknown) => Promise<unknown> };

function runTool(tools: Record<string, unknown>, name: string) {
  const entry = tools[name] as Executable;
  return (args: unknown) => entry.execute!(args, { toolCallId: `call_${name}` });
}

describe("ALL_TOOLS / buildToolSet", () => {
  it("注册恰好 8 个工具，名称与提示词约定一致", () => {
    expect(ALL_TOOLS.map((t) => t.name)).toEqual([
      "list_files",
      "read_file",
      "grep",
      "write_file",
      "append_file",
      "edit_file",
      "run_command",
      "update_todos",
    ]);
  });

  it("工具成功 → tool_start / tool_end 成对且 ok=true", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "hi" });
    const ctx = createTestContext(root);
    const tools = buildToolSet(ctx);

    const out = await runTool(tools, "read_file")({ path: "a.txt" });

    expect(out).toBe("hi");
    expect(ctx.events.map((e) => e.type)).toEqual(["tool_start", "tool_end"]);
    const [start, end] = ctx.events;
    expect(start).toMatchObject({ type: "tool_start", id: "call_read_file", name: "read_file" });
    expect(end).toMatchObject({ type: "tool_end", id: "call_read_file", ok: true });
  });

  it("工具抛异常 → 兜成 ERROR 字符串并 tool_end.ok=false（不中断循环）", async () => {
    const root = await createTempWorkspace();
    const ctx = createTestContext(root);
    const tools = buildToolSet(ctx);

    const out = await runTool(tools, "write_file")({ path: "../escape.txt", content: "x" });

    expect(out).toMatch(/^ERROR: write_file 执行失败: /);
    expect(ctx.events.map((e) => e.type)).toEqual(["tool_start", "tool_end"]);
    const end = ctx.events[1];
    expect(end).toMatchObject({ type: "tool_end", ok: false });
    expect(end.type === "tool_end" && end.resultPreview).toContain("ERROR");
  });

  it("工具返回以 ERROR 开头 → ok=false（可预期失败）", async () => {
    const root = await createTempWorkspace();
    const ctx = createTestContext(root);
    const tools = buildToolSet(ctx);

    const out = await runTool(tools, "read_file")({ path: "missing.txt" });

    expect(out).toMatch(/^ERROR/);
    expect(ctx.events[1]).toMatchObject({ type: "tool_end", ok: false });
  });

  it("事件里的 argsPreview 为单行且限长 300", async () => {
    const root = await createTempWorkspace();
    const ctx = createTestContext(root);
    const tools = buildToolSet(ctx);

    await runTool(tools, "write_file")({ path: "a.txt", content: "x".repeat(1000) });

    const start = ctx.events[0];
    expect(start.type).toBe("tool_start");
    if (start.type === "tool_start") {
      expect(start.argsPreview).not.toContain("\n");
      expect(start.argsPreview).toHaveLength(301);
    }
  });
});
