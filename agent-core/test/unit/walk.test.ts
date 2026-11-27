import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { walkFiles } from "../../src/util/walk";
import { createTempWorkspace, seedFiles } from "../helpers/temp-workspace";

async function seedTree(root: string): Promise<void> {
  await seedFiles(root, {
    "index.html": "<h1>x</h1>",
    "style.css": "body{}",
    "app.js": "console.log(1)",
    "logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    "sub/a.html": "<p>a</p>",
    "sub/deep/b.css": ".b{}",
    "node_modules/pkg/index.js": "x",
    ".git/config": "x",
    "dist/bundle.js": "x",
    "build/out.js": "x",
  });
}

describe("walkFiles: 基本遍历", () => {
  it("递归收集文件，rel 统一 / 分隔且大小正确", async () => {
    const root = await createTempWorkspace();
    await seedTree(root);

    const files = await walkFiles(root);
    const rels = files.map((f) => f.rel).sort();

    expect(rels).toEqual(["app.js", "index.html", "style.css", "sub/a.html", "sub/deep/b.css"]);
    expect(rels.every((r) => !r.includes("\\"))).toBe(true);
    expect(files.find((f) => f.rel === "index.html")?.size).toBe(10);
  });

  it("默认跳过二进制文件，includeBinary 时包含", async () => {
    const root = await createTempWorkspace();
    await seedTree(root);

    expect((await walkFiles(root)).map((f) => f.rel)).not.toContain("logo.png");
    expect((await walkFiles(root, { includeBinary: true })).map((f) => f.rel)).toContain("logo.png");
  });

  it("忽略 node_modules/.git/dist/build 等目录", async () => {
    const root = await createTempWorkspace();
    await seedTree(root);

    const rels = (await walkFiles(root)).map((f) => f.rel);
    for (const ignored of ["node_modules/pkg/index.js", ".git/config", "dist/bundle.js", "build/out.js"]) {
      expect(rels, ignored).not.toContain(ignored);
    }
  });
});

describe("walkFiles: 上限与过滤", () => {
  it("maxEntries 截断", async () => {
    const root = await createTempWorkspace();
    await seedTree(root);
    expect(await walkFiles(root, { maxEntries: 3 })).toHaveLength(3);
  });

  it("extensions 只保留指定扩展名", async () => {
    const root = await createTempWorkspace();
    await seedTree(root);

    const rels = (await walkFiles(root, { extensions: [".html", ".css"] })).map((f) => f.rel).sort();
    expect(rels).toEqual(["index.html", "style.css", "sub/a.html", "sub/deep/b.css"]);
  });

  it("maxDepth 限制层级：0 只含根文件，1 含一层子目录", async () => {
    const root = await createTempWorkspace();
    await seedTree(root);

    expect((await walkFiles(root, { maxDepth: 0 })).map((f) => f.rel).sort()).toEqual([
      "app.js",
      "index.html",
      "style.css",
    ]);
    expect((await walkFiles(root, { maxDepth: 1 })).map((f) => f.rel)).toContain("sub/a.html");
    expect((await walkFiles(root, { maxDepth: 1 })).map((f) => f.rel)).not.toContain("sub/deep/b.css");
  });

  it("不存在的根目录 → 返回空数组而非抛错", async () => {
    expect(await walkFiles(path.join(await createTempWorkspace(), "no-such-dir"))).toEqual([]);
  });

  it("空目录 → 返回空数组", async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, "empty"), { recursive: true });
    expect(await walkFiles(root)).toEqual([]);
  });
});
