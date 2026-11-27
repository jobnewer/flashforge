import path from "node:path";
import { realpathSync } from "node:fs";

/** 拒绝读取/写入的敏感路径（相对项目根） */
const DENIED_SEGMENTS = [".git", ".ssh", "node_modules", ".env"];
const DENIED_FILE_PATTERNS = [/^\.env/i, /\.pem$/i, /\.key$/i];

export class PathSafetyError extends Error {}

/**
 * 将工具传入的相对路径解析为绝对路径，并保证不逃逸 appPath。
 * - 拒绝绝对路径与 .. 逃逸
 * - 拒绝敏感目录/文件
 * - 对已存在的路径做 realpath 复查（防软链接逃逸）
 */
export function resolveInApp(appPath: string, relPath: string): string {
  const root = path.resolve(appPath);
  if (typeof relPath !== "string" || relPath.trim() === "") {
    throw new PathSafetyError("路径不能为空");
  }
  if (path.isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath)) {
    throw new PathSafetyError(`路径必须相对项目根目录，禁止绝对路径: ${relPath}`);
  }
  const abs = path.resolve(root, relPath);
  const rel = path.relative(root, abs);

  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new PathSafetyError(`路径逃逸项目目录: ${relPath}`);
  }

  const segments = rel.split(path.sep);
  for (const seg of segments) {
    // Windows 文件系统大小写不敏感：比较前统一小写，防止 NODE_MODULES/、.ENV/ 绕过（D-B）
    if (DENIED_SEGMENTS.includes(seg.toLowerCase())) {
      throw new PathSafetyError(`禁止访问敏感路径: ${relPath}`);
    }
  }
  const base = segments[segments.length - 1] ?? "";
  if (DENIED_FILE_PATTERNS.some((re) => re.test(base))) {
    throw new PathSafetyError(`禁止访问敏感文件: ${relPath}`);
  }

  // 软链接复查：仅当路径已存在时
  try {
    const real = realpathSync(abs);
    const realRoot = realpathSync(root);
    const realRel = path.relative(realRoot, real);
    if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
      throw new PathSafetyError(`路径经软链接逃逸项目目录: ${relPath}`);
    }
  } catch (err) {
    if (err instanceof PathSafetyError) throw err;
    // 文件不存在（ENOENT）属正常写入场景，忽略
  }

  return abs;
}

/** 判断某个相对路径是否应被遍历类工具忽略（大小写不敏感，与文件系统行为一致） */
export function isIgnoredDir(name: string): boolean {
  return ["node_modules", ".git", "dist", "build", ".next", ".cache", ".venv", "__pycache__"].includes(
    name.toLowerCase(),
  );
}

/** 判断是否为二进制文件（按扩展名粗判，用于 grep/读取） */
export function isBinaryLike(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|zip|gz|tar|7z|pdf|exe|dll|so|dylib|node)$/i.test(name);
}
