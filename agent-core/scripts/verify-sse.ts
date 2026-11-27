import assert from "node:assert/strict";
import { rm, stat } from "node:fs/promises";
import path from "node:path";
import { startMockLLM } from "../test/helpers/mock-llm";

type SseEvent = { type: string; [k: string]: unknown };

/** 读完整条 SSE 流并解析 data: 帧 */
async function readSse(res: Response): Promise<SseEvent[]> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const events: SseEvent[] = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of frame.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        events.push(JSON.parse(line.slice(6)) as SseEvent);
      }
    }
  }
  return events;
}

async function waitReady(port: number): Promise<void> {
  for (let i = 0; i < 20; i++) {
    try {
      const health = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(health.status, 200);
      const info = (await health.json()) as { ok: boolean; profiles: Array<{ id: string }> };
      assert.ok(info.ok);
      assert.ok(info.profiles.some((p) => p.id === "atom-pro"), "健康检查应包含 atom-pro");
      console.log("[verify-sse] ✓ GET /health 正常，profiles:", info.profiles.map((p) => p.id).join(", "));
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("agent-core server 未在 2s 内就绪");
}

/**
 * 验证 server.ts 的 SSE 管道与快照接口（不借助 curl）：
 * mock LLM + agent-core server 同进程，覆盖 /health、409 并发锁、
 * POST /run 事件流（含 done.usage）、GET /workspace/{id}/files、404/400 边界。
 */
async function main(): Promise<void> {
  // 首轮延迟 800ms：给并发锁测试留出"run 仍在执行"的窗口
  const mock = await startMockLLM(0, { firstTurnDelayMs: 800 });

  process.env.DEEPSEEK_API_KEY = "mock-key";
  process.env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${mock.port}/v1`;

  const port = 4311;
  process.env.AGENT_CORE_PORT = String(port);
  process.env.AGENT_WORKSPACES_ROOT = ".tmp-smoke/workspaces";

  const workspacesRoot = path.resolve(".tmp-smoke/workspaces");
  for (const dir of ["lock-smoke", "sse-smoke"]) {
    await rm(path.join(workspacesRoot, dir), { recursive: true, force: true });
  }

  // import 即启动监听
  await import("../src/server");
  await waitReady(port);

  // ========== 1. 并发锁：同一 project 第二个 run 返回 409 ==========
  const first = await fetch(`http://127.0.0.1:${port}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "生成一个演示页面", projectId: "lock-smoke" }),
  });
  assert.equal(first.status, 200);

  const dup = await fetch(`http://127.0.0.1:${port}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "并发请求", projectId: "lock-smoke" }),
  });
  assert.equal(dup.status, 409, "同一 project 并发 run 应返回 409");
  const dupBody = (await dup.json()) as { code?: string; error?: string };
  assert.equal(dupBody.code, "RUN_IN_PROGRESS");
  assert.ok(dupBody.error, "409 应返回可读错误信息");

  const lockEvents = await readSse(first);
  assert.equal(lockEvents.at(-1)?.type, "done", "首个 run 应正常收尾");
  console.log("[verify-sse] ✓ 同一 project 并发 run 返回 409，首个 run 不受影响");

  // ========== 2. SSE 事件流 ==========
  const res = await fetch(`http://127.0.0.1:${port}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "生成一个演示页面", projectId: "sse-smoke" }),
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/event-stream; charset=utf-8");
  assert.equal(res.headers.get("x-accel-buffering"), "no");

  const events = await readSse(res);
  const types = events.map((e) => e.type);
  assert.equal(
    types.filter((t) => t === "tool_start").length,
    3,
    `应有 3 个 tool_start，实际: ${types.join(",")}`,
  );
  assert.equal(types.filter((t) => t === "tool_end").length, 3);
  assert.ok(types.includes("text"), "应有 text 事件");

  const doneEvent = events.at(-1);
  assert.equal(doneEvent?.type, "done", "最后一个事件应为 done");
  assert.equal(doneEvent?.steps, 3, "done.steps 应等于工具步数");
  const usage = doneEvent?.usage as
    | { inputTokens?: number; outputTokens?: number; totalTokens?: number }
    | undefined;
  assert.ok(usage, "done 事件应携带 usage");
  assert.ok((usage?.totalTokens ?? 0) > 0, `usage.totalTokens 应大于 0，实际: ${JSON.stringify(usage)}`);

  console.log(
    `[verify-sse] ✓ POST /run 事件流正确（${types.length} 个事件，sequence: ${types.join(" → ")}，usage=${JSON.stringify(usage)}）`,
  );

  // ========== 3. 产物落盘 ==========
  const root = path.join(workspacesRoot, "sse-smoke");
  for (const f of ["index.html", "style.css", "app.js"]) {
    await stat(`${root}/${f}`);
  }
  console.log("[verify-sse] ✓ 产物已落盘到 .tmp-smoke/workspaces/sse-smoke");

  // ========== 4. GET /workspace/{id}/files 快照 ==========
  const filesRes = await fetch(`http://127.0.0.1:${port}/workspace/sse-smoke/files`);
  assert.equal(filesRes.status, 200);
  const payload = (await filesRes.json()) as {
    files: Array<{ path: string; language: string; content: string }>;
  };
  const byPath = new Map(payload.files.map((f) => [f.path, f]));
  assert.equal(payload.files.length, 3, `应有 3 个文件，实际: ${payload.files.map((f) => f.path).join(",")}`);
  assert.equal(byPath.get("index.html")?.language, "html");
  assert.equal(byPath.get("style.css")?.language, "css");
  assert.equal(byPath.get("app.js")?.language, "javascript");
  assert.ok(byPath.get("index.html")?.content.includes("Hello Agent"), "index.html 内容应为工作区真源");
  assert.ok(byPath.get("app.js")?.content.includes("Hello Agent"));
  console.log("[verify-sse] ✓ GET /workspace/{id}/files 返回 3 文件且 language 正确");

  // 工作区不存在 → 404
  const missing = await fetch(`http://127.0.0.1:${port}/workspace/no-such-project/files`);
  assert.equal(missing.status, 404);
  // 非法标识（解码后含 ..）→ 400
  const bad = await fetch(`http://127.0.0.1:${port}/workspace/..%2Fetc/files`);
  assert.equal(bad.status, 400);
  console.log("[verify-sse] ✓ files 接口对不存在工作区返回 404、对逃逸标识返回 400");

  console.log("\n[verify-sse] PASS");

  await mock.close();
  process.exit(0);
}

main().catch((err) => {
  console.error("\n[verify-sse] FAIL —", err instanceof Error ? err.message : err);
  process.exit(1);
});
