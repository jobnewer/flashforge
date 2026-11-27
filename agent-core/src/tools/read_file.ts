import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import type { ToolDefinition } from "../agent/context";
import { resolveInApp } from "../util/path_safety";

const MAX_BYTES = 50 * 1024;
const NUMBERED_THRESHOLD = 400;

const schema = z.object({
  path: z.string().describe("相对项目根目录的文件路径，例如 index.html"),
  start_line: z.number().int().min(1).optional().describe("起始行号（1-based，可选）"),
  end_line: z.number().int().min(1).optional().describe("结束行号（含，可选）"),
});

type Args = z.infer<typeof schema>;

/** 按 UTF-8 字节截断，且不把多字节字符切一半（避免出现 U+FFFD） */
function truncateUtf8(content: string, maxBytes: number): string {
  const buf = Buffer.from(content, "utf8");
  if (buf.byteLength <= maxBytes) return content;
  let end = maxBytes;
  // 0b10xxxxxx 是 UTF-8 续字节：截断点落在续字节上说明切进了字符内部，向前回退
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString("utf8");
}

export const readFileTool: ToolDefinition<Args> = {
  name: "read_file",
  description:
    "读取项目内文本文件内容。返回上限约 50KB，超大文件会截断并提示；行数超过 400 行或指定 start_line/end_line 时带行号前缀（格式：行号| 内容）。编辑前必须先读文件确认原文。",
  inputSchema: schema,
  async execute({ path: p, start_line, end_line }, ctx) {
    const abs = resolveInApp(ctx.appPath, p);

    let content: string;
    try {
      const info = await stat(abs);
      if (info.isDirectory()) {
        return `ERROR: ${p} 是目录，请用 list_files 查看其内容。`;
      }
      content = await readFile(abs, "utf8");
    } catch {
      return `ERROR: 文件不存在或不可读: ${p}。可用 list_files 查看现有文件。`;
    }

    const lines = content.split("\n");

    if (start_line !== undefined || end_line !== undefined) {
      const s = Math.max(1, start_line ?? 1);
      const e = Math.min(lines.length, end_line ?? lines.length);
      if (s > e) {
        return `ERROR: 行号范围无效（start=${s}, end=${e}），文件共 ${lines.length} 行。`;
      }
      const body = lines
        .slice(s - 1, e)
        .map((line, i) => `${s + i}| ${line}`)
        .join("\n");
      return `[${p} 第 ${s}-${e} 行 / 共 ${lines.length} 行]\n${body}`;
    }

    const bytes = Buffer.byteLength(content);
    if (bytes > MAX_BYTES) {
      // 按字节截断，并先给提示语留出预算：返回结果整体不超过 50KB 字节（D-C）
      const note =
        `\n\n[已截断：文件约 ${Math.round(bytes / 1024)}KB，仅显示前 ${MAX_BYTES / 1024}KB。` +
        `请用 start_line/end_line 继续读取剩余部分]`;
      const budget = Math.max(0, MAX_BYTES - Buffer.byteLength(note, "utf8"));
      return truncateUtf8(content, budget) + note;
    }

    if (lines.length > NUMBERED_THRESHOLD) {
      const body = lines.map((line, i) => `${i + 1}| ${line}`).join("\n");
      return `[${p} 共 ${lines.length} 行，已带行号]\n${body}`;
    }

    return content;
  },
};
