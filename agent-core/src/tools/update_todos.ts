import { z } from "zod";
import type { ToolDefinition, TodoItem } from "../agent/context";

const schema = z.object({
  todos: z
    .array(
      z.object({
        content: z.string().describe("任务描述"),
        status: z.enum(["pending", "in_progress", "completed"]).describe("任务状态"),
      }),
    )
    .describe("完整的任务清单（每次传入全量列表，覆盖旧清单）"),
});

type Args = z.infer<typeof schema>;

const ICONS: Record<TodoItem["status"], string> = {
  pending: "[ ]",
  in_progress: "[~]",
  completed: "[x]",
};

export const updateTodosTool: ToolDefinition<Args> = {
  name: "update_todos",
  description:
    "更新当前任务清单（全量覆盖）。多文件、多步骤任务开始前先规划清单；每完成一步更新状态。清单会回显给用户，让进度透明。",
  inputSchema: schema,
  async execute({ todos }, ctx) {
    ctx.todos = todos.map((t) => ({ content: t.content, status: t.status }));

    const done = todos.filter((t) => t.status === "completed").length;
    const lines = todos.map((t) => `${ICONS[t.status]} ${t.content}`);
    return `任务清单已更新（${done}/${todos.length} 完成）：\n${lines.join("\n")}`;
  },
};
