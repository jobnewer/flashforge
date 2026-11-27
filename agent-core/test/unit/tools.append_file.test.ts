import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appendFileTool } from "../../src/tools/append_file";
import { PathSafetyError } from "../../src/util/path_safety";
import { createTempWorkspace, createTestContext, seedFiles } from "../helpers/temp-workspace";

/** 与 src/tools/append_file.ts 的 MAX_APPEND_BYTES 保持一致 */
const MAX_APPEND_BYTES = 8 * 1024;

describe("append_file: 正常写入", () => {
  it("文件不存在 → 创建并写入", async () => {
    const root = await createTempWorkspace();
    const out = await appendFileTool.execute(
      { path: "style.css", content: ":root{--a:1}" },
      createTestContext(root),
    );

    expect(out).toMatch(/^已创建 style\.css（12 字节）。$/);
    expect(await readFile(path.join(root, "style.css"), "utf8")).toBe(":root{--a:1}");
  });

  it("文件已存在 → 追加到末尾且保留原有内容", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "style.css": ":root{--a:1}\n" });

    const out = await appendFileTool.execute(
      { path: "style.css", content: "body{margin:0}\n" },
      createTestContext(root),
    );

    expect(out).toBe("已追加 style.css（+15 字节，共 28 字节）。");
    expect(await readFile(path.join(root, "style.css"), "utf8")).toBe(
      ":root{--a:1}\nbody{margin:0}\n",
    );
  });

  it("自动创建多级父目录", async () => {
    const root = await createTempWorkspace();
    const out = await appendFileTool.execute(
      { path: "a/b/c.txt", content: "ok" },
      createTestContext(root),
    );
    expect(out).toMatch(/^已创建/);
    expect(await readFile(path.join(root, "a/b/c.txt"), "utf8")).toBe("ok");
  });
});

describe("append_file: 可预期失败", () => {
  it("单次追加超过 8KB → ERROR 且不落盘", async () => {
    const root = await createTempWorkspace();
    const out = await appendFileTool.execute(
      { path: "big.css", content: "x".repeat(MAX_APPEND_BYTES + 1) },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: 单次追加 8KB 超过 8KB 上限/);
    await expect(readFile(path.join(root, "big.css"))).rejects.toThrow();
  });

  it("content 为空 → ERROR", async () => {
    const root = await createTempWorkspace();
    const out = await appendFileTool.execute(
      { path: "a.txt", content: "" },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: content 为空/);
  });

  it("目标路径是目录 → ERROR", async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, "dir"), { recursive: true });

    const out = await appendFileTool.execute(
      { path: "dir", content: "x" },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: .*是目录/);
  });

  it("路径逃逸 → 抛 PathSafetyError", async () => {
    const root = await createTempWorkspace();
    await expect(
      appendFileTool.execute({ path: "../escape.txt", content: "x" }, createTestContext(root)),
    ).rejects.toThrow(PathSafetyError);
  });
});
