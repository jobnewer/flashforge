import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ToolDefinition } from "../agent/context";
import { isBinaryLike, resolveInApp } from "../util/path_safety";
import { walkFiles } from "../util/walk";

const MAX_HITS = 100;
const MAX_LINE_CHARS = 500;
const MAX_FILE_BYTES = 512 * 1024;

const schema = z.object({
  query: z.string().min(1).describe("搜索内容：正则表达式（自动忽略大小写）或普通文本"),
  dir: z.string().optional().describe("限定搜索的子目录（相对项目根），省略表示全项目"),
  include: z.string().optional().describe("按扩展名过滤，如 .ts 或 .html"),
});

type Args = z.infer<typeof schema>;

/** 非法正则时回退为字面量匹配 */
function buildMatcher(query: string): (line: string) => boolean {
  try {
    const re = new RegExp(query, "i");
    return (line) => re.test(line);
  } catch {
    const needle = query.toLowerCase();
    return (line) => line.toLowerCase().includes(needle);
  }
}

export const grepTool: ToolDefinition<Args> = {
  name: "grep",
  description:
    '在项目内搜索文本，返回 "文件:行号: 内容"，命中上限 100 条、单行最长 500 字符。支持正则（忽略大小写），可用 dir/include 缩小范围。修改文件前用它在全项目定位相关代码。',
  inputSchema: schema,
  async execute({ query, dir, include }, ctx) {
    if (dir && (dir.includes("..") || /^[a-zA-Z]:/.test(dir) || dir.startsWith("/") || dir.startsWith("\\"))) {
      return `ERROR: dir 必须是相对项目根目录的路径: ${dir}`;
    }

    // dir 与 read/write 工具走同一道护栏（含敏感段与 realpath 复查），避免遍历类工具越界（D-B）
    let root: string;
    try {
      root = dir && dir.trim() !== "" ? resolveInApp(ctx.appPath, dir) : ctx.appPath;
    } catch (err) {
      return `ERROR: dir 非法: ${err instanceof Error ? err.message : String(err)}`;
    }
    const extensions = include ? [include.toLowerCase().startsWith(".") ? include.toLowerCase() : `.${include.toLowerCase()}`] : undefined;

    const matcher = buildMatcher(query);
    const files = await walkFiles(root, { maxEntries: 500, extensions });
    const hits: string[] = [];
    let scanned = 0;

    for (const file of files) {
      if (hits.length >= MAX_HITS) break;
      if (file.size > MAX_FILE_BYTES || isBinaryLike(file.rel)) continue;

      const abs = path.join(root, file.rel.split("/").join(path.sep));
      let content: string;
      try {
        content = await readFile(abs, "utf8");
      } catch {
        continue;
      }
      scanned++;

      const lines = content.split("\n");
      for (let i = 0; i < lines.length && hits.length < MAX_HITS; i++) {
        const line = lines[i];
        if (!matcher(line)) continue;
        const shown = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
        hits.push(`${file.rel}:${i + 1}: ${shown.trim()}`);
      }
    }

    if (hits.length === 0) {
      return `未找到匹配（已扫描 ${scanned} 个文本文件）。可尝试放宽关键词或去掉 include 过滤。`;
    }
    const capped = hits.length >= MAX_HITS ? `（已达上限 ${MAX_HITS} 条，请缩小范围）` : "";
    return `命中 ${hits.length} 条${capped}：\n${hits.join("\n")}`;
  },
};
