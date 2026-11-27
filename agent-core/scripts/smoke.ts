import assert from "node:assert/strict";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { runAgent } from "../src/agent/loop";
import type { AgentEvent } from "../src/agent/context";
import { editFileTool } from "../src/tools/edit_file";
import { resolveInApp, PathSafetyError } from "../src/util/path_safety";
import { startMockLLM } from "../test/helpers/mock-llm";

const ROOT = path.join(import.meta.dirname, "..", ".tmp-smoke");

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log("[smoke] 启动 Mock LLM…");
  const mock = await startMockLLM(0);
  process.env.DEEPSEEK_API_KEY = "mock-key";
  process.env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${mock.port}/v1`;

  const workspace = path.join(ROOT, `run-${Date.now()}`);
  await mkdir(workspace, { recursive: true });

  try {
    // ========== 1. 端到端循环：模型 → 3 个 write_file → 收尾文本 ==========
    console.log("[smoke] 运行 Agent 循环…");
    const events: AgentEvent[] = [];
    const result = await runAgent({
      prompt: "生成一个演示页面",
      appPath: workspace,
      emit: (e) => events.push(e),
    });

    const toolStarts = events.filter((e) => e.type === "tool_start");
    const toolEnds = events.filter((e) => e.type === "tool_end");
    const done = events.find((e) => e.type === "done");
    const errors = events.filter((e) => e.type === "error");

    assert.equal(errors.length, 0, `不应出现 error 事件: ${JSON.stringify(errors)}`);
    assert.equal(toolStarts.length, 3, `应有 3 次工具调用，实际 ${toolStarts.length}`);
    assert.equal(toolEnds.length, 3, `应有 3 个工具结果，实际 ${toolEnds.length}`);
    assert.ok(toolEnds.every((e) => e.type === "tool_end" && e.ok), "所有工具应成功");
    assert.ok(done, "应收到 done 事件");
    assert.ok(result.summary.includes("任务完成"), `总结应含收尾语，实际: ${result.summary}`);
    assert.ok(
      result.usage && result.usage.totalTokens > 0,
      `应返回 token 用量，实际: ${JSON.stringify(result.usage)}`,
    );
    assert.ok(done.type === "done" && done.steps === 3, "done.steps 应等于工具步数");
    console.log(
      `[smoke] ✓ 循环完成：3 次工具调用，usage=${JSON.stringify(result.usage)}，summary="${result.summary}"`,
    );

    // ========== 2. 产物落盘 ==========
    for (const f of ["index.html", "style.css", "app.js"]) {
      assert.ok(await exists(path.join(workspace, f)), `应生成 ${f}`);
    }
    const html = await readFile(path.join(workspace, "index.html"), "utf8");
    assert.ok(html.includes("./style.css") && html.includes("./app.js"), "index.html 应引用 css/js");
    console.log("[smoke] ✓ 三文件产物齐全且互相引用正确");

    // ========== 3. edit_file：唯一匹配成功 / 0 匹配报错 ==========
    const ctx = { appPath: workspace, abortSignal: new AbortController().signal, emit: () => {}, todos: [] };
    const okEdit = await editFileTool.execute(
      { path: "app.js", old_str: "Hello Agent", new_str: "Hello Atom" },
      ctx,
    );
    assert.ok(okEdit.startsWith("已修改"), `唯一匹配应成功，实际: ${okEdit}`);

    const failEdit = await editFileTool.execute(
      { path: "app.js", old_str: "不存在的片段", new_str: "x" },
      ctx,
    );
    assert.ok(failEdit.startsWith("ERROR"), `0 匹配应报错，实际: ${failEdit}`);
    console.log("[smoke] ✓ edit_file 唯一匹配/失败引导符合预期");

    // ========== 4. 路径安全 ==========
    for (const bad of ["../escape.txt", "C:\\Windows\\x.txt", ".env", "node_modules/x.js"]) {
      assert.throws(
        () => resolveInApp(workspace, bad),
        PathSafetyError,
        `应拦截危险路径: ${bad}`,
      );
    }
    console.log("[smoke] ✓ 路径 jail 拦截逃逸/敏感路径");

    console.log("\n[smoke] PASS — 全部断言通过");
  } finally {
    await mock.close();
    await rm(workspace, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error("\n[smoke] FAIL —", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
