import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveInApp } from "./path_safety";
import { walkFiles } from "./walk";

export interface SyncFile {
  path: string;
  content: string;
}

export interface SyncResult {
  written: number;
  removed: string[];
  skipped: string[];
}

/** 宽松解析后端传来的 files 数组：非法条目跳过；不是数组时返回 null（视为不同步）。 */
export function parseSyncFiles(raw: unknown): SyncFile[] | null {
  if (!Array.isArray(raw)) return null;
  const files: SyncFile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rel = (item as { path?: unknown }).path;
    const content = (item as { content?: unknown }).content;
    if (typeof rel !== "string" || typeof content !== "string") continue;
    files.push({ path: rel, content });
  }
  return files;
}

/**
 * 将工作区重建为给定文件集合（《项目历史版本功能技术方案》§8.6 方案 B）：
 * 先写目标文件，再删除快照中没有的文本文件。
 * node_modules/.git/dist 等忽略目录与二进制文件不参与删除，避免破坏运行环境与静态资源。
 */
export async function syncWorkspace(appPath: string, files: SyncFile[]): Promise<SyncResult> {
  const root = path.resolve(appPath);
  const keep = new Set<string>();
  const skipped: string[] = [];
  let written = 0;

  for (const file of files) {
    try {
      const abs = resolveInApp(root, file.path);
      keep.add(path.relative(root, abs).split(path.sep).join("/"));
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, file.content, "utf8");
      written += 1;
    } catch {
      skipped.push(file.path);
    }
  }

  const removed: string[] = [];
  const existing = await walkFiles(root, { maxEntries: 5000 });
  for (const item of existing) {
    if (keep.has(item.rel)) continue;
    const abs = path.join(root, ...item.rel.split("/"));
    try {
      await rm(abs, { force: true });
      removed.push(item.rel);
    } catch {
      skipped.push(item.rel);
    }
  }

  return { written, removed, skipped };
}
