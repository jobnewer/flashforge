import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ToolDefinition } from "../agent/context";
import { resolveInApp } from "../util/path_safety";

const MAX_BYTES = 200 * 1024;
/**
 * 单次写入软上限 16KB：模型单次输出约 8K tokens，参数 JSON 过长会在流式输出中途
 * 被截断成非法 JSON（实测 22.8KB 的 CSS 在 24159 字符处截断 → JSON parsing failed）。
 * 超过软上限直接拒绝并引导分片写入，避免白白烧 token 且留下残缺文件。
 */
const SOFT_LIMIT_BYTES = 16 * 1024;

const schema = z.object({
  path: z.string().describe("相对项目根目录的文件路径，例如 index.html"),
  content: z.string().describe("完整文件内容（会覆盖已有文件）"),
});

type Args = z.infer<typeof schema>;

export const writeFileTool: ToolDefinition<Args> = {
  name: "write_file",
  description:
    "创建或覆盖项目内文件，自动创建父目录。单次内容建议 ≤8KB，超过 16KB 会被拒绝（单次输出过长会被模型 token 上限截断成非法 JSON）；更大的文件先写第一段，再用 append_file 追加。仅用于新建文件或整体重写；小改动请用 edit_file。写已有文件前建议先 read_file 确认现状。",
  inputSchema: schema,
  async execute({ path: p, content }, ctx) {
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > MAX_BYTES) {
      return `ERROR: 内容 ${Math.round(bytes / 1024)}KB 超过单文件上限 200KB，请拆分文件或精简内容。`;
    }
    if (bytes > SOFT_LIMIT_BYTES) {
      return (
        `ERROR: 内容 ${Math.round(bytes / 1024)}KB 超过单次写入上限 16KB——单次输出过长会被模型 token 上限截断成非法 JSON。\n` +
        `修复方式：先 write_file 写第一段（建议 ≤8KB），再用 append_file 逐段追加剩余内容；不要用第二次 write_file 覆盖整写。`
      );
    }

    const abs = resolveInApp(ctx.appPath, p);

    let existed = false;
    let oldBytes = 0;
    try {
      const info = await stat(abs);
      if (info.isDirectory()) return `ERROR: ${p} 是目录，不能写文件。`;
      existed = true;
      oldBytes = info.size;
    } catch {
      // 新文件
    }

    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");

    return existed
      ? `已覆盖 ${p}（${oldBytes} → ${bytes} 字节）。`
      : `已创建 ${p}（${bytes} 字节）。`;
  },
};
