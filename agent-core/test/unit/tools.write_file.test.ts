import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { writeFileTool } from "../../src/tools/write_file";
import { PathSafetyError } from "../../src/util/path_safety";
import { createTempWorkspace, createTestContext, seedFiles } from "../helpers/temp-workspace";

const MAX_BYTES = 200 * 1024;
/** 与 src/tools/write_file.ts 的 SOFT_LIMIT_BYTES 保持一致 */
const SOFT_LIMIT_BYTES = 16 * 1024;

describe("write_file: 正常写入", () => {
  it("新建文件 → 文案为「已创建」且内容落盘", async () => {
    const root = await createTempWorkspace();
    const out = await writeFileTool.execute(
      { path: "a/index.html", content: "<h1>x</h1>" },
      createTestContext(root),
    );

    expect(out).toMatch(/^已创建 a\/index\.html（10 字节）。$/);
    expect(await readFile(path.join(root, "a", "index.html"), "utf8")).toBe("<h1>x</h1>");
  });

  it("自动创建多级父目录", async () => {
    const root = await createTempWorkspace();
    const out = await writeFileTool.execute(
      { path: "deep/nested/deeper/f.txt", content: "ok" },
      createTestContext(root),
    );
    expect(out).toMatch(/^已创建/);
    expect(await readFile(path.join(root, "deep/nested/deeper/f.txt"), "utf8")).toBe("ok");
  });

  it("覆盖已有文件 → 文案含旧/新字节数", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "app.js": "12345" });

    const out = await writeFileTool.execute(
      { path: "app.js", content: "abc" },
      createTestContext(root),
    );
    expect(out).toBe("已覆盖 app.js（5 → 3 字节）。");
  });

  it("UTF-8 多字节内容按字节计数", async () => {
    const root = await createTempWorkspace();
    const out = await writeFileTool.execute(
      { path: "cn.txt", content: "中文" },
      createTestContext(root),
    );
    expect(out).toContain("6 字节");
  });
});

describe("write_file: 可预期失败", () => {
  it("内容超过 200KB → ERROR 且不落盘", async () => {
    const root = await createTempWorkspace();
    const out = await writeFileTool.execute(
      { path: "huge.txt", content: "x".repeat(MAX_BYTES + 1) },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: 内容 200KB 超过单文件上限 200KB/);
    await expect(readFile(path.join(root, "huge.txt"))).rejects.toThrow();
  });

  it("内容超过单次软上限 16KB → ERROR 并引导分片，且不落盘", async () => {
    const root = await createTempWorkspace();
    const out = await writeFileTool.execute(
      { path: "big.css", content: "x".repeat(SOFT_LIMIT_BYTES + 1) },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: 内容 16KB 超过单次写入上限 16KB/);
    expect(out).toContain("append_file");
    await expect(readFile(path.join(root, "big.css"))).rejects.toThrow();
  });

  it("目标路径是目录 → ERROR", async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, "dir"), { recursive: true });

    const out = await writeFileTool.execute(
      { path: "dir", content: "x" },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: .*是目录/);
  });

  it("路径逃逸 → 抛 PathSafetyError", async () => {
    const root = await createTempWorkspace();
    await expect(
      writeFileTool.execute({ path: "../escape.txt", content: "x" }, createTestContext(root)),
    ).rejects.toThrow(PathSafetyError);
  });

  it("敏感文件 → 抛 PathSafetyError", async () => {
    const root = await createTempWorkspace();
    await expect(
      writeFileTool.execute({ path: ".env", content: "KEY=1" }, createTestContext(root)),
    ).rejects.toThrow(PathSafetyError);
  });
});
