import { z } from "zod";
import type { ToolDefinition } from "../agent/context";
import { resolveInApp } from "../util/path_safety";
import { walkFiles } from "../util/walk";

const MAX_ENTRIES = 200;

const schema = z.object({
  dir: z
    .string()
    .optional()
    .describe("相对项目根目录的目录路径，如 src；省略表示项目根目录"),
});

type Args = z.infer<typeof schema>;

export const listFilesTool: ToolDefinition<Args> = {
  name: "list_files",
  description:
    "列出项目内文件（递归，相对路径 + 字节大小）。自动忽略 node_modules/.git/dist 等目录与二进制文件，最多返回 200 条。",
  inputSchema: schema,
  async execute({ dir }, ctx) {
    if (dir && (dir.includes("..") || /^[a-zA-Z]:/.test(dir) || dir.startsWith("/") || dir.startsWith("\\"))) {
      return `ERROR: dir 必须是相对项目根目录的路径: ${dir}`;
    }

    // dir 与 read/write 工具走同一道护栏（含敏感段与 realpath 复查），避免遍历类工具越界（D-B）
    let targetRoot: string;
    try {
      targetRoot = dir && dir.trim() !== "" ? resolveInApp(ctx.appPath, dir) : ctx.appPath;
    } catch (err) {
      return `ERROR: dir 非法: ${err instanceof Error ? err.message : String(err)}`;
    }
    const files = await walkFiles(targetRoot, { maxEntries: MAX_ENTRIES + 1 });

    if (files.length === 0) {
      return "目录为空（尚无任何文件）。";
    }

    const truncated = files.length > MAX_ENTRIES;
    const shown = files.slice(0, MAX_ENTRIES);
    const listing = shown.map((f) => `${f.rel} (${f.size}b)`).join("\n");
    return (
      `共 ${shown.length} 个文件${truncated ? "（已达上限，仅显示前 200 条）" : ""}：\n` +
      listing
    );
  },
};
