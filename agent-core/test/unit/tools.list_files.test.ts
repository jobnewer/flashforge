import { symlink } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { listFilesTool } from "../../src/tools/list_files";
import { createTempWorkspace, createTestContext, seedFiles } from "../helpers/temp-workspace";

describe("list_files: 正常列举", () => {
  it("递归列出文件（相对路径 + 字节数）", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "index.html": "<h1>x</h1>", "src/app.js": "console.log(1)" });

    const out = await listFilesTool.execute({}, createTestContext(root));
    expect(out).toContain("共 2 个文件");
    expect(out).toContain("index.html (10b)");
    expect(out).toContain("src/app.js (14b)");
  });

  it("空目录 → 明确文案", async () => {
    const root = await createTempWorkspace();
    expect(await listFilesTool.execute({}, createTestContext(root))).toBe("目录为空（尚无任何文件）。");
  });

  it("忽略 node_modules 等目录与二进制文件", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, {
      "a.html": "x",
      "logo.png": Buffer.from([1, 2, 3]),
      "node_modules/pkg/index.js": "x",
      "dist/out.js": "x",
    });

    const out = await listFilesTool.execute({}, createTestContext(root));
    expect(out).toContain("共 1 个文件");
    expect(out).not.toContain("logo.png");
    expect(out).not.toContain("node_modules");
  });

  it("dir 限定子目录", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "src/a.ts": "x", "other/b.ts": "x" });

    const out = await listFilesTool.execute({ dir: "src" }, createTestContext(root));
    expect(out).toContain("a.ts");
    expect(out).not.toContain("b.ts");
  });
});

describe("list_files: 上限", () => {
  it("超过 200 个文件 → 只显示 200 条并提示", async () => {
    const root = await createTempWorkspace();
    const files: Record<string, string> = {};
    for (let i = 0; i < 205; i++) files[`f${String(i).padStart(3, "0")}.txt`] = "x";
    await seedFiles(root, files);

    const out = await listFilesTool.execute({}, createTestContext(root));
    expect(out).toContain("共 200 个文件（已达上限，仅显示前 200 条）");
    expect(out.split("\n")).toHaveLength(201);
  });
});

describe("list_files: dir 边界", () => {
  it.each([[".."], ["C:\\Windows"], ["/etc"], ["\\server"]])(
    "dir=%s → ERROR 必须是相对路径",
    async (dir) => {
      const root = await createTempWorkspace();
      const out = await listFilesTool.execute({ dir }, createTestContext(root));
      expect(out).toMatch(/^ERROR: dir 必须是相对项目根目录的路径/);
    },
  );

  // D-B：dir 曾未走 resolveInApp → 软链目录可越界列举。已由 T-FIX-04 修复。
  it("dir 指向外部软链目录 → 应拒绝（D-B）", async (ctx) => {
    const root = await createTempWorkspace();
    const outside = await createTempWorkspace("agent-core-outside-");
    await seedFiles(outside, { "secret.txt": "TOP SECRET" });

    try {
      await symlink(outside, path.join(root, "portal"), process.platform === "win32" ? "junction" : "dir");
    } catch {
      ctx.skip();
      return;
    }

    const out = await listFilesTool.execute({ dir: "portal" }, createTestContext(root));
    expect(out).toMatch(/^ERROR/);
  });

  it("dir 的大小写变体 NODE_MODULES → 应拒绝（D-B）", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "node_modules/pkg/index.js": "x" });

    const out = await listFilesTool.execute({ dir: "NODE_MODULES" }, createTestContext(root));
    expect(out).toMatch(/^ERROR/);
  });
});
