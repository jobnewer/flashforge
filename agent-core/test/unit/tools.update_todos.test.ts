import { describe, expect, it } from "vitest";
import { updateTodosTool } from "../../src/tools/update_todos";
import { createTempWorkspace, createTestContext } from "../helpers/temp-workspace";

describe("update_todos", () => {
  it("全量覆盖 ctx.todos 并回显图标与完成计数", async () => {
    const root = await createTempWorkspace();
    const ctx = createTestContext(root);
    ctx.todos = [{ content: "旧任务", status: "pending" }];

    const out = await updateTodosTool.execute(
      {
        todos: [
          { content: "写 HTML", status: "completed" },
          { content: "写 CSS", status: "in_progress" },
          { content: "写 JS", status: "pending" },
        ],
      },
      ctx,
    );

    expect(out).toBe(
      "任务清单已更新（1/3 完成）：\n[x] 写 HTML\n[~] 写 CSS\n[ ] 写 JS",
    );
    expect(ctx.todos).toEqual([
      { content: "写 HTML", status: "completed" },
      { content: "写 CSS", status: "in_progress" },
      { content: "写 JS", status: "pending" },
    ]);
  });

  it("空清单 → 0/0 完成，且清空旧状态", async () => {
    const root = await createTempWorkspace();
    const ctx = createTestContext(root);
    ctx.todos = [{ content: "残留", status: "in_progress" }];

    const out = await updateTodosTool.execute({ todos: [] }, ctx);
    expect(out).toBe("任务清单已更新（0/0 完成）：\n");
    expect(ctx.todos).toEqual([]);
  });
});
