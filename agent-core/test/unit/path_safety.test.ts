import { symlink } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isBinaryLike, isIgnoredDir, PathSafetyError, resolveInApp } from "../../src/util/path_safety";
import { createTempWorkspace, seedFiles } from "../helpers/temp-workspace";

describe("resolveInApp: 基础放行", () => {
  it("普通相对路径 → 解析为项目内绝对路径", async () => {
    const root = await createTempWorkspace();
    expect(resolveInApp(root, "src/index.ts")).toBe(path.resolve(root, "src/index.ts"));
  });

  it("嵌套相对路径 → 归一化后仍在项目内", async () => {
    const root = await createTempWorkspace();
    expect(resolveInApp(root, "a/b/../c.html")).toBe(path.resolve(root, "a/c.html"));
  });
});

describe("resolveInApp: 逃逸与非法输入", () => {
  it.each([
    ["空字符串", ""],
    ["纯空白", "   "],
    ["相对上级逃逸", "../escape.txt"],
    ["中间层级逃逸", "a/../../b.txt"],
    ["POSIX 绝对路径", "/etc/passwd"],
    ["Windows 盘符路径", "C:\\Windows\\win.ini"],
  ])("%s → 抛 PathSafetyError", async (_label, input) => {
    const root = await createTempWorkspace();
    expect(() => resolveInApp(root, input)).toThrow(PathSafetyError);
  });
});

describe("resolveInApp: 敏感路径", () => {
  it.each([
    [".git/config"],
    [".ssh/id_rsa"],
    ["node_modules/pkg/index.js"],
    [".env"],
    ["config/.env.production"],
    ["certs/server.pem"],
    ["certs/server.key"],
  ])("%s → 抛 PathSafetyError", async (input) => {
    const root = await createTempWorkspace();
    expect(() => resolveInApp(root, input)).toThrow(PathSafetyError);
  });
});

describe("resolveInApp: 软链接逃逸", () => {
  it("工作区内指向外部的目录软链 → 抛 PathSafetyError", async (ctx) => {
    const root = await createTempWorkspace();
    const outside = await createTempWorkspace("agent-core-outside-");
    await seedFiles(outside, { "secret.txt": "TOP SECRET" });

    try {
      await symlink(outside, path.join(root, "portal"), process.platform === "win32" ? "junction" : "dir");
    } catch {
      // Windows 无权限建链接时跳过（CI 的 ubuntu job 会覆盖同一用例）
      ctx.skip();
      return;
    }

    expect(() => resolveInApp(root, "portal/secret.txt")).toThrow(PathSafetyError);
  });
});

describe("resolveInApp: 大小写变体（D-B，已由 T-FIX-04 修复）", () => {
  // D-B：DENIED_SEGMENTS 曾用 includes 精确匹配，Windows 文件系统大小写不敏感 → 可绕过。
  it("NODE_MODULES/ 在 Windows 上同样应被拦截", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "node_modules/x.js": "module.exports = 1" });
    expect(() => resolveInApp(root, "NODE_MODULES/x.js")).toThrow(PathSafetyError);
  });

  it("敏感**目录**段的大小写变体 .ENV/ 应被拦截（D-B）", async () => {
    const root = await createTempWorkspace();
    // 注意：文件名 .ENV 已被 DENIED_FILE_PATTERNS（/^\.env/i）拦住，
    // 缺陷只在"目录段"：.ENV/config 的末段是 config，不触发文件名规则。
    expect(() => resolveInApp(root, ".ENV/config")).toThrow(PathSafetyError);
  });
});

describe("isIgnoredDir / isBinaryLike", () => {
  it("忽略目录名单命中", () => {
    for (const name of ["node_modules", ".git", "dist", "build", ".next", ".cache", ".venv", "__pycache__"]) {
      expect(isIgnoredDir(name), name).toBe(true);
    }
    expect(isIgnoredDir("src")).toBe(false);
  });

  it("大小写变体 NODE_MODULES 也应被忽略（D-B）", () => {
    expect(isIgnoredDir("NODE_MODULES")).toBe(true);
  });

  it("二进制扩展名识别（大小写不敏感）", () => {
    for (const name of ["a.png", "b.JPG", "c.woff2", "d.pdf", "e.zip", "f.exe", "g.dll"]) {
      expect(isBinaryLike(name), name).toBe(true);
    }
    expect(isBinaryLike("index.html")).toBe(false);
    expect(isBinaryLike("app.js")).toBe(false);
  });
});
