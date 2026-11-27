import { symlink } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { grepTool } from "../../src/tools/grep";
import { createTempWorkspace, createTestContext, seedFiles } from "../helpers/temp-workspace";

async function linkOutside(ctx: { skip: () => void }, root: string, target: string): Promise<string | null> {
  try {
    await symlink(target, path.join(root, "portal"), process.platform === "win32" ? "junction" : "dir");
    return "portal";
  } catch {
    ctx.skip();
    return null;
  }
}

describe("grep: 正常搜索", () => {
  it("返回「文件:行号: 内容」格式", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, {
      "index.html": "<h1>Hello</h1>",
      "app.js": "const x = 1;\nconsole.log('hello');\n",
    });

    const out = await grepTool.execute({ query: "hello" }, createTestContext(root));
    expect(out).toContain("命中 2 条");
    expect(out).toContain("index.html:1: <h1>Hello</h1>");
    expect(out).toContain("app.js:2: console.log('hello');");
  });

  it("非法正则 → 回退字面量匹配", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "价格 [元]\n其他" });

    const out = await grepTool.execute({ query: "[" }, createTestContext(root));
    expect(out).toContain("a.txt:1: 价格 [元]");
  });

  it("include 归一化：ts 等价于 .ts", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.ts": "needle", "b.js": "needle" });

    const out = await grepTool.execute({ query: "needle", include: "ts" }, createTestContext(root));
    expect(out).toContain("a.ts:1: needle");
    expect(out).not.toContain("b.js");
  });

  it("dir 限定子目录（输出路径相对该子目录）", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "src/a.ts": "needle", "other/b.ts": "needle" });

    const out = await grepTool.execute({ query: "needle", dir: "src" }, createTestContext(root));
    expect(out).toContain("a.ts:1: needle");
    expect(out).not.toContain("b.ts");
  });

  it("无命中 → 给出扫描数量与建议", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "abc" });

    const out = await grepTool.execute({ query: "zzz" }, createTestContext(root));
    expect(out).toContain("未找到匹配（已扫描 1 个文本文件）");
  });
});

describe("grep: 上限与截断", () => {
  it("命中上限 100 条并提示缩小范围", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "many.txt": Array.from({ length: 150 }, () => "needle").join("\n") });

    const out = await grepTool.execute({ query: "needle" }, createTestContext(root));
    expect(out).toContain("命中 100 条");
    expect(out).toContain("已达上限 100 条");
  });

  it("单行超过 500 字符 → 截断并加省略号", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "long.txt": "needle" + "x".repeat(600) });

    const out = await grepTool.execute({ query: "needle" }, createTestContext(root));
    expect(out).toContain("…");
    const hitLine = out.split("\n").find((l) => l.startsWith("long.txt:1:"))!;
    expect(hitLine.length).toBeLessThan(530);
  });
});

describe("grep: dir 边界", () => {
  it.each([[".."], ["C:\\Windows"], ["/etc"], ["\\server"]])(
    "dir=%s → ERROR 必须是相对路径",
    async (dir) => {
      const root = await createTempWorkspace();
      const out = await grepTool.execute({ query: "x", dir }, createTestContext(root));
      expect(out).toMatch(/^ERROR: dir 必须是相对项目根目录的路径/);
    },
  );

  // D-B：dir 曾未走 resolveInApp，工作区内的软链目录可直接越界读取。已由 T-FIX-04 修复。
  it("dir 指向外部软链目录 → 应拒绝而非搜索（D-B）", async (ctx) => {
    const root = await createTempWorkspace();
    const outside = await createTempWorkspace("agent-core-outside-");
    await seedFiles(outside, { "secret.txt": "TOP SECRET" });
    const portal = await linkOutside(ctx, root, outside);
    if (!portal) return;

    const out = await grepTool.execute({ query: "TOP SECRET", dir: portal }, createTestContext(root));
    expect(out).toMatch(/^ERROR/);
  });

  it("dir 的大小写变体 NODE_MODULES → 应拒绝（D-B）", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "node_modules/pkg/index.js": "needle" });

    const out = await grepTool.execute({ query: "needle", dir: "NODE_MODULES" }, createTestContext(root));
    expect(out).toMatch(/^ERROR/);
  });
});
