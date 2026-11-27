import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMockLLM, type MockLLM } from "../helpers/mock-llm";
import { postRun, startAgentServer, type ServerHandle } from "../helpers/server-process";
import { assertProtocolInvariants, readSse, type SseResult } from "../helpers/sse-client";

/**
 * L2 契约：独立子进程起 server + 剧本 Mock LLM，断言协议不变量与 HTTP 边界。
 * 覆盖《Agent测试与回归验证方案》§6.2 全部行（D-D 红测试待 T-FIX-06 转绿）。
 */
let mock: MockLLM;
let server: ServerHandle;
let workspacesRoot: string;

beforeAll(async () => {
  mock = await startMockLLM(0, { firstTurnDelayMs: 400 });
  workspacesRoot = await mkdtemp(path.join(os.tmpdir(), "agent-core-contract-"));
  server = await startAgentServer({
    DEEPSEEK_API_KEY: "mock-key",
    DEEPSEEK_BASE_URL: `http://127.0.0.1:${mock.port}/v1`,
    AGENT_WORKSPACES_ROOT: workspacesRoot,
  });
}, 60_000);

afterAll(async () => {
  await server?.stop();
  await mock?.close();
  await rm(workspacesRoot, { recursive: true, force: true }).catch(() => {});
});

/** 跑一个 run 并解析事件流 */
async function run(body: Record<string, unknown>): Promise<{ res: Response; sse: SseResult }> {
  const res = await postRun(server.baseUrl, body);
  const sse = await readSse(res);
  return { res, sse };
}

describe("GET /health", () => {
  it("200：ok / service / 3 个 profile / workspacesRoot", async () => {
    const res = await fetch(`${server.baseUrl}/health`);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      ok: boolean;
      service: string;
      profiles: Array<{ id: string }>;
      workspacesRoot: string;
    };
    expect(body.ok).toBe(true);
    expect(body.service).toBe("agent-core");
    expect(body.profiles.map((p) => p.id)).toEqual(["atom-pro", "atom-flash", "atom-reason"]);
    expect(path.resolve(body.workspacesRoot)).toBe(path.resolve(workspacesRoot));
  });
});

describe("POST /run: 入参边界", () => {
  it("空 message → 400", async () => {
    const res = await postRun(server.baseUrl, { message: "   " });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("message 不能为空");
  });

  it("message 超过 20000 字符 → 400", async () => {
    const res = await postRun(server.baseUrl, { message: "x".repeat(20_001) });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("20000");
  });

  it("非法 JSON → 400", async () => {
    const res = await fetch(`${server.baseUrl}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("JSON");
  });

  it("请求体超过 8MB → 400（而不是断开连接）", async () => {
    let status: number | string;
    try {
      const res = await fetch(`${server.baseUrl}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // 服务端 MAX_BODY_BYTES = 8MB（需容纳草稿快照，见技术方案 §8.6）
        body: JSON.stringify({ message: "x", padding: "y".repeat(8 * 1024 * 1024) }),
      });
      status = res.status;
    } catch {
      status = "network-error";
    }
    expect(status).toBe(400);
  });
});

describe("POST /run: 并发锁", () => {
  it("同 project 第二个 run → 409 RUN_IN_PROGRESS，首个 run 不受影响", async () => {
    const first = await postRun(server.baseUrl, { message: "x", projectId: "lock-probe" });
    expect(first.status).toBe(200);

    const dup = await postRun(server.baseUrl, { message: "x", projectId: "lock-probe" });
    expect(dup.status).toBe(409);
    const body = (await dup.json()) as { code: string; error: string };
    expect(body.code).toBe("RUN_IN_PROGRESS");
    expect(body.error).toBeTruthy();

    const { events } = await readSse(first);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("不同 project 可并行（均返回 200）", async () => {
    const [a, b] = await Promise.all([
      postRun(server.baseUrl, { message: "x", projectId: "parallel-a" }),
      postRun(server.baseUrl, { message: "x", projectId: "parallel-b" }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    await Promise.all([readSse(a), readSse(b)]);
  });

  it("appDir 优先于 projectId", async () => {
    const { res } = await run({ message: "x", appDir: "appdir-probe", projectId: "projid-probe" });
    expect(res.status).toBe(200);

    const appDirFiles = await fetch(`${server.baseUrl}/workspace/appdir-probe/files`);
    expect(appDirFiles.status).toBe(200);
    const projFiles = await fetch(`${server.baseUrl}/workspace/projid-probe/files`);
    expect(projFiles.status).toBe(404);
  });
});

describe("POST /run: SSE 协议（P1~P5）", () => {
  it("响应头与首帧 `: connected`", async () => {
    const res = await postRun(server.baseUrl, { message: "x", projectId: "sse-headers-probe" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("cache-control")).toContain("no-cache");

    const { raw, events } = await readSse(res);
    expect(raw.startsWith(": connected\n\n")).toBe(true);
    expect(events.length).toBeGreaterThan(0);
  });

  it("P1~P4 不变量：3 个工具调用成对、done 收尾、steps 一致、无 error", async () => {
    const { res, sse } = await run({ message: "x", projectId: "invariants-probe" });
    expect(res.status).toBe(200);

    expect(() => assertProtocolInvariants(sse.events)).not.toThrow();
    const types = sse.events.map((e) => e.type);
    expect(types.filter((t) => t === "tool_start")).toHaveLength(3);
    expect(types.filter((t) => t === "tool_end")).toHaveLength(3);
    expect(types).not.toContain("error");

    const done = sse.events.at(-1)!;
    expect(done).toMatchObject({ type: "done", steps: 3 });
    expect(done.type === "done" && done.usage?.totalTokens).toBeGreaterThan(0);
  });

  it("P6：客户端断开后释放锁，同 project 可再次 run", async () => {
    const controller = new AbortController();
    const res = await postRun(
      server.baseUrl,
      { message: "x", projectId: "disconnect-probe" },
      { signal: controller.signal },
    );
    expect(res.status).toBe(200);
    controller.abort();

    let status = 0;
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      const retry = await postRun(server.baseUrl, { message: "x", projectId: "disconnect-probe" });
      status = retry.status;
      if (status === 200) {
        await readSse(retry);
        break;
      }
      if (status !== 409) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(status).toBe(200);
  });
});

describe("GET /workspace/{id}/files 快照", () => {
  it("language 映射、文本内容与路径", async () => {
    const dir = path.join(workspacesRoot, "snap-lang");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), "<h1>x</h1>");
    await writeFile(path.join(dir, "style.css"), "body{}");
    await writeFile(path.join(dir, "app.js"), "1");
    await writeFile(path.join(dir, "data.json"), "{}");
    await writeFile(path.join(dir, "note.xyz"), "?");

    const res = await fetch(`${server.baseUrl}/workspace/snap-lang/files`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { files: Array<{ path: string; language: string; content: string }> };
    const byPath = new Map(body.files.map((f) => [f.path, f]));

    expect(body.files).toHaveLength(5);
    expect(byPath.get("index.html")?.language).toBe("html");
    expect(byPath.get("style.css")?.language).toBe("css");
    expect(byPath.get("app.js")?.language).toBe("javascript");
    expect(byPath.get("data.json")?.language).toBe("json");
    expect(byPath.get("note.xyz")?.language).toBe("text");
    expect(byPath.get("index.html")?.content).toBe("<h1>x</h1>");
  });

  it("最多 50 个文件，超过 200KB 的文件被跳过", async () => {
    const dir = path.join(workspacesRoot, "snap-cap");
    await mkdir(dir, { recursive: true });
    for (let i = 0; i < 60; i++) {
      await writeFile(path.join(dir, `f${String(i).padStart(2, "0")}.txt`), "x");
    }
    // 名字排最后，确保不影响前 50 个的填充，同时验证 size 过滤
    await writeFile(path.join(dir, "zz-big.txt"), "y".repeat(300 * 1024));

    const res = await fetch(`${server.baseUrl}/workspace/snap-cap/files`);
    const body = (await res.json()) as { files: Array<{ path: string }> };
    expect(body.files).toHaveLength(50);
    expect(body.files.map((f) => f.path)).not.toContain("zz-big.txt");
  });

  it("工作区不存在 → 404 且不创建目录", async () => {
    const res = await fetch(`${server.baseUrl}/workspace/never-existed/files`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string; files: unknown[] };
    expect(body.files).toEqual([]);
    await expect(stat(path.join(workspacesRoot, "never-existed"))).rejects.toThrow();
  });

  it("逃逸标识 ..%2F → 400", async () => {
    const res = await fetch(`${server.baseUrl}/workspace/..%2Fetc/files`);
    expect(res.status).toBe(400);
  });
});

describe("工作区标识（D-D）", () => {
  // D-D：原实现归一化 raw.replace(/[^a-zA-Z0-9_-]/g,"-") 让 a.b 与 a-b 落到同一目录，
  // 表现为第二个 run 莫名 409、文件互相覆盖。T-FIX-06 起：归一化改变原 id 时追加短哈希。
  it("collide.a 与 collide-a 应并行且落到不同目录（D-D）", async () => {
    const [a, b] = await Promise.all([
      postRun(server.baseUrl, { message: "x", projectId: "collide.a" }),
      postRun(server.baseUrl, { message: "x", projectId: "collide-a" }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    await Promise.all([readSse(a), readSse(b)]);

    const related = (await readdir(workspacesRoot)).filter((d) => d.startsWith("collide-a"));
    expect(related).toHaveLength(2);
  });
});

describe("路由兜底", () => {
  it("未知路径 → 404 且给出可用路由", async () => {
    const res = await fetch(`${server.baseUrl}/no-such-route`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toContain("可用: GET /health");
  });
});
