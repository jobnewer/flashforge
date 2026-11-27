import { appendFile, mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ToolDefinition } from "../agent/context";
import { resolveInApp } from "../util/path_safety";

/** 单文件总上限（与 write_file 一致） */
const MAX_BYTES = 200 * 1024;
/**
 * 单次追加上限 8KB：模型单次输出约 8K tokens，
 * 参数 JSON 越长越容易在流式输出中途被截断成非法 JSON，
 * 因此强制小片段追加，把「大文件一次写完」拆成多步可控写入。
 */
const MAX_APPEND_BYTES = 8 * 1024;

const schema = z.object({
  path: z.string().describe("相对项目根目录的文件路径，例如 style.css"),
  content: z.string().describe("要追加到文件末尾的内容片段（不是完整文件）"),
});

type Args = z.infer<typeof schema>;

export const appendFileTool: ToolDefinition<Args> = {
  name: "append_file",
  description:
    "把一段内容追加到文件末尾；文件不存在时自动创建。专用于大文件分片写入：先用 write_file 写第一段，再用 append_file 追加后续段落（单次 ≤8KB）。它是追加，不会覆盖已有内容。",
  inputSchema: schema,
  async execute({ path: p, content }, ctx) {
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes === 0) {
      return `ERROR: content 为空，没有可追加的内容。`;
    }
    if (bytes > MAX_APPEND_BYTES) {
      return (
        `ERROR: 单次追加 ${Math.round(bytes / 1024)}KB 超过 8KB 上限——单次输出越长越容易被模型 token 上限截断成非法 JSON。\n` +
        `修复方式：把这段内容再拆小，分多次 append_file 追加。`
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

    if (oldBytes + bytes > MAX_BYTES) {
      return `ERROR: 追加后 ${Math.round((oldBytes + bytes) / 1024)}KB 超过单文件上限 200KB，请拆分文件或精简内容。`;
    }

    await mkdir(path.dirname(abs), { recursive: true });
    if (existed) {
      await appendFile(abs, content, "utf8");
      return `已追加 ${p}（+${bytes} 字节，共 ${oldBytes + bytes} 字节）。`;
    }
    await writeFile(abs, content, "utf8");
    return `已创建 ${p}（${bytes} 字节）。`;
  },
};
