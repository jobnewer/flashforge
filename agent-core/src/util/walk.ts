import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { isBinaryLike, isIgnoredDir } from "./path_safety";

export interface WalkedFile {
  /** 相对 root 的路径（统一 / 分隔，跨平台稳定） */
  rel: string;
  /** 字节大小 */
  size: number;
}

export interface WalkOptions {
  /** 最多收集多少个文件 */
  maxEntries?: number;
  /** 最大遍历深度（相对 root 的层数） */
  maxDepth?: number;
  /** 是否包含二进制文件 */
  includeBinary?: boolean;
  /** 只收集这些扩展名（如 [".html", ".css"]），不传则全部 */
  extensions?: string[];
}

/**
 * 遍历项目目录，返回文件清单（相对路径 + 大小）。
 * 忽略 node_modules/.git/dist 等；默认跳过二进制文件。
 */
export async function walkFiles(root: string, opts: WalkOptions = {}): Promise<WalkedFile[]> {
  const { maxEntries = 200, maxDepth = 8, includeBinary = false, extensions } = opts;
  const results: WalkedFile[] = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];

  while (queue.length > 0 && results.length < maxEntries) {
    const { dir, depth } = queue.shift()!;
    if (depth > maxDepth) continue;

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (results.length >= maxEntries) break;
      const abs = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!isIgnoredDir(entry.name)) {
          queue.push({ dir: abs, depth: depth + 1 });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (!includeBinary && isBinaryLike(entry.name)) continue;
      if (extensions && !extensions.some((ext) => entry.name.toLowerCase().endsWith(ext))) continue;

      let size = 0;
      try {
        size = (await stat(abs)).size;
      } catch {
        continue;
      }
      results.push({ rel: path.relative(root, abs).split(path.sep).join("/"), size });
    }
  }

  return results;
}
