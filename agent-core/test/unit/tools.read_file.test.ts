import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readFileTool } from "../../src/tools/read_file";
import { PathSafetyError } from "../../src/util/path_safety";
import { createTempWorkspace, createTestContext, seedFiles } from "../helpers/temp-workspace";

const MAX_BYTES = 50 * 1024;

describe("read_file: 正常读取", () => {
  it("小文件原样返回，不带行号", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "index.html": "<h1>hi</h1>" });

    const out = await readFileTool.execute({ path: "index.html" }, createTestContext(root));
    expect(out).toBe("<h1>hi</h1>");
  });

  it("超过 400 行 → 自动带行号前缀", async () => {
    const root = await createTempWorkspace();
    const lines = Array.from({ length: 450 }, (_, i) => `line-${i + 1}`);
    await seedFiles(root, { "big.txt": lines.join("\n") });

    const out = await readFileTool.execute({ path: "big.txt" }, createTestContext(root));
    expect(out).toContain("共 450 行，已带行号");
    expect(out).toContain("1| line-1");
    expect(out).toContain("450| line-450");
  });

  it("start_line/end_line → 只返回指定范围并带行号", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": ["l1", "l2", "l3", "l4", "l5"].join("\n") });

    const out = await readFileTool.execute(
      { path: "a.txt", start_line: 2, end_line: 4 },
      createTestContext(root),
    );
    expect(out).toContain("第 2-4 行 / 共 5 行");
    expect(out).toContain("2| l2");
    expect(out).toContain("4| l4");
    expect(out).not.toContain("5| l5");
  });

  it("end_line 超过总行数 → 收敛到文件末尾", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "one\ntwo" });

    const out = await readFileTool.execute(
      { path: "a.txt", start_line: 1, end_line: 99 },
      createTestContext(root),
    );
    expect(out).toContain("第 1-2 行 / 共 2 行");
  });
});

describe("read_file: 可预期失败（ERROR 前缀，喂回模型自纠）", () => {
  it("目录 → ERROR 并引导去 list_files", async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, "sub"), { recursive: true });

    const out = await readFileTool.execute({ path: "sub" }, createTestContext(root));
    expect(out).toMatch(/^ERROR: .*是目录/);
    expect(out).toContain("list_files");
  });

  it("文件不存在 → ERROR", async () => {
    const root = await createTempWorkspace();
    const out = await readFileTool.execute({ path: "nope.txt" }, createTestContext(root));
    expect(out).toMatch(/^ERROR: 文件不存在或不可读/);
  });

  it("start_line > end_line → ERROR 且给出总行数", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "1\n2\n3" });

    const out = await readFileTool.execute(
      { path: "a.txt", start_line: 3, end_line: 2 },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: 行号范围无效/);
    expect(out).toContain("共 3 行");
  });

  it("路径逃逸 → 抛 PathSafetyError（不可预期崩溃由包装层兜底）", async () => {
    const root = await createTempWorkspace();
    await expect(
      readFileTool.execute({ path: "../x.txt" }, createTestContext(root)),
    ).rejects.toThrow(PathSafetyError);
  });
});

describe("read_file: 大小截断", () => {
  it("超大 ASCII 文件 → 截断并提示用 start_line 续读", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "big.txt": "A".repeat(60_000) });

    const out = await readFileTool.execute({ path: "big.txt" }, createTestContext(root));
    expect(out.startsWith("A")).toBe(true);
    expect(out).toContain("[已截断");
    expect(out).toContain("start_line/end_line");
  });

  // D-C：曾用 Buffer.byteLength 判断、slice(0, MAX_BYTES) 按 UTF-16 码元截断，
  // 中文下字符数 < 字节数 → 实际返回远超 50KB。已由 T-FIX-05 修复。
  it("60000 个中文字符 → 返回内容字节数 ≤ 50KB（D-C）", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "cn.txt": "中".repeat(60_000) });

    const out = await readFileTool.execute({ path: "cn.txt" }, createTestContext(root));
    expect(Buffer.byteLength(out, "utf8")).toBeLessThanOrEqual(MAX_BYTES);
    expect(out).not.toContain("\uFFFD");
  });
});
