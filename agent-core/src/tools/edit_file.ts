import { readFile, stat, writeFile } from "node:fs/promises";
import { z } from "zod";
import type { ToolDefinition } from "../agent/context";
import { resolveInApp } from "../util/path_safety";

const schema = z.object({
  path: z.string().describe("相对项目根目录的文件路径"),
  old_str: z.string().min(1).describe("要被替换的原文片段，必须在文件中唯一匹配且逐字符一致（含缩进与空行）"),
  new_str: z.string().describe("替换后的新内容；传空字符串表示删除该片段"),
});

type Args = z.infer<typeof schema>;

export const editFileTool: ToolDefinition<Args> = {
  name: "edit_file",
  description:
    "对已有文件做精确字符串替换（首次出现且必须唯一匹配）。0 次匹配或多次匹配都会报错——此时先用 read_file/read_grep 核对原文，带上足够上下文再重试。只允许小步增量修改。",
  inputSchema: schema,
  async execute({ path: p, old_str, new_str }, ctx) {
    const abs = resolveInApp(ctx.appPath, p);

    let source: string;
    try {
      const info = await stat(abs);
      if (info.isDirectory()) return `ERROR: ${p} 是目录，不能编辑。`;
      source = await readFile(abs, "utf8");
    } catch {
      return `ERROR: 文件不存在: ${p}。新建文件请用 write_file。`;
    }

    // 统计匹配次数（split 简单可靠）
    const occurrences = source.split(old_str).length - 1;

    if (occurrences === 0) {
      return (
        `ERROR: old_str 在 ${p} 中未找到（0 次匹配）。可能原因：内容已被修改、缩进/空行不一致、或有多余空格。\n` +
        `修复方式：先用 read_file 查看 ${p} 的真实内容（大文件用 grep 定位），复制原文再重试。`
      );
    }
    if (occurrences > 1) {
      return (
        `ERROR: old_str 在 ${p} 中命中 ${occurrences} 处，无法确定替换目标。\n` +
        `修复方式：old_str 首尾各带几行相邻上下文，保证片段全文件唯一后再重试。`
      );
    }

    // 用函数形式替换：避免 new_str 里的 $& / $$ / $` / $' 被当成替换模式改写落盘内容（D-A）
    const updated = source.replace(old_str, () => new_str);
    await writeFile(abs, updated, "utf8");

    const delta = Buffer.byteLength(updated) - Buffer.byteLength(source);
    return `已修改 ${p}（${delta >= 0 ? "+" : ""}${delta} 字节）。`;
  },
};
