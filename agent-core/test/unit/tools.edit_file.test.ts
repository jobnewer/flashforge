import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { editFileTool } from "../../src/tools/edit_file";
import { PathSafetyError } from "../../src/util/path_safety";
import { createTempWorkspace, createTestContext, seedFiles } from "../helpers/temp-workspace";

describe("edit_file: 正常替换", () => {
  it("唯一匹配 → 内容替换并报告字节增量", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "app.js": "const color = 'red';\n" });

    const out = await editFileTool.execute(
      { path: "app.js", old_str: "'red'", new_str: "'blue'" },
      createTestContext(root),
    );

    expect(out).toBe("已修改 app.js（+1 字节）。");
    expect(await readFile(path.join(root, "app.js"), "utf8")).toBe("const color = 'blue';\n");
  });

  it("new_str 为空 → 删除片段", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "keep\ndrop\nkeep2" });

    const out = await editFileTool.execute(
      { path: "a.txt", old_str: "drop\n", new_str: "" },
      createTestContext(root),
    );
    expect(out).toContain("已修改");
    expect(await readFile(path.join(root, "a.txt"), "utf8")).toBe("keep\nkeep2");
  });
});

describe("edit_file: 可预期失败", () => {
  it("0 次匹配 → ERROR 并给出修复路径", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "hello" });

    const out = await editFileTool.execute(
      { path: "a.txt", old_str: "absent", new_str: "x" },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: old_str 在 a\.txt 中未找到（0 次匹配）/);
    expect(out).toContain("read_file");
    expect(await readFile(path.join(root, "a.txt"), "utf8")).toBe("hello");
  });

  it("多次匹配 → ERROR，报告命中次数且不写盘", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "<p>x</p>\n<p>x</p>\n" });

    const out = await editFileTool.execute(
      { path: "a.txt", old_str: "<p>x</p>", new_str: "<p>y</p>" },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: old_str 在 a\.txt 中命中 2 处/);
    expect(await readFile(path.join(root, "a.txt"), "utf8")).toBe("<p>x</p>\n<p>x</p>\n");
  });

  it("文件不存在 → ERROR 并提示用 write_file", async () => {
    const root = await createTempWorkspace();
    const out = await editFileTool.execute(
      { path: "nope.txt", old_str: "a", new_str: "b" },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: 文件不存在/);
    expect(out).toContain("write_file");
  });

  it("目录 → ERROR", async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, "sub"), { recursive: true });

    const out = await editFileTool.execute(
      { path: "sub", old_str: "a", new_str: "b" },
      createTestContext(root),
    );
    expect(out).toMatch(/^ERROR: .*是目录/);
  });

  it("路径逃逸 → 抛 PathSafetyError", async () => {
    const root = await createTempWorkspace();
    await expect(
      editFileTool.execute({ path: "../x.txt", old_str: "a", new_str: "b" }, createTestContext(root)),
    ).rejects.toThrow(PathSafetyError);
  });
});

describe("edit_file: 替换串特殊模式", () => {
  // D-A：String.replace 曾把 $& / $$ / $` / $' 当替换模式，落盘内容被静默改写且返回成功。
  // 已由 T-FIX-03 修复（函数形式替换）。
  it("new_str 含 $& 与 $$ → 落盘逐字符一致（D-A）", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "app.js": "const r = X;\n" });

    const out = await editFileTool.execute(
      { path: "app.js", old_str: "X", new_str: "s.replace(/a/g, '$&!') + '$$'" },
      createTestContext(root),
    );
    expect(out).toContain("已修改");
    expect(await readFile(path.join(root, "app.js"), "utf8")).toBe(
      "const r = s.replace(/a/g, '$&!') + '$$';\n",
    );
  });

  it("$1 在没有捕获组时保持字面（字符串替换的真实语义）", async () => {
    const root = await createTempWorkspace();
    await seedFiles(root, { "a.txt": "v = X" });

    await editFileTool.execute({ path: "a.txt", old_str: "X", new_str: "$1" }, createTestContext(root));
    expect(await readFile(path.join(root, "a.txt"), "utf8")).toBe("v = $1");
  });
});
