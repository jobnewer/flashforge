import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * 剧本科 Mock LLM（OpenAI 兼容 /chat/completions）。
 *
 * 设计约束（见《Agent测试与回归验证方案》5.1）：
 * 1. 行为由数据决定，mock 本身没有 if-else 业务分支；
 * 2. 记录每次请求的 messages 快照，供断言"自纠时第 N 次请求是否包含 ERROR 观察结果"；
 * 3. 保持真实 SSE 帧格式，不 mock AI SDK——provider 适配层也一起被测。
 */

export interface MockToolCall {
  name: string;
  args: unknown;
}

export interface MockTurn {
  /** 工具调用（可多个 = 并行调用） */
  toolCalls?: MockToolCall[];
  /** 文本增量（数组 = 分多段流式发送） */
  text?: string | string[];
  /** 直接返回该 HTTP 状态码（模拟上游失败） */
  httpStatus?: number;
  /** 本轮响应前延迟（ms），用于超时/断流/并发窗口 */
  delayMs?: number;
  /** 返回非法 JSON 帧（触发 AI SDK 解析错误） */
  malformed?: boolean;
  /** 返回真实工具名但参数不满足 zod schema（走 loop 的 tool-error 分支） */
  badArgs?: boolean;
  /** 覆盖 usage（默认仅文本轮返回） */
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

export interface MockRequestRecord {
  /** 从 1 开始的请求序号 */
  index: number;
  messages: unknown[];
  /** 原始 body（解析失败时保留文本） */
  raw: string;
}

export interface MockLLMOptions {
  /** 剧本；缺省为"首轮 3 个 write_file，之后收尾文本"的冒烟剧本 */
  script?: MockTurn[];
  /** 首轮延迟（兼容旧调用；等价于 script[0].delayMs） */
  firstTurnDelayMs?: number;
}

export interface MockLLM {
  server: Server;
  port: number;
  /** 请求记录（按到达顺序） */
  requests: MockRequestRecord[];
  close: () => Promise<void>;
}

interface ChatMessage {
  role: string;
  content?: unknown;
  tool_calls?: unknown[];
}

interface ChatPayload {
  messages?: ChatMessage[];
  tools?: unknown[];
}

/** 冒烟默认剧本：与旧 mock-llm.ts 行为一致 */
export const PAGE_FILES: MockToolCall[] = [
  {
    name: "write_file",
    args: {
      path: "index.html",
      content:
        '<!doctype html>\n<html lang="zh-CN">\n<head>\n  <meta charset="utf-8" />\n  <title>Mock 页面</title>\n  <link rel="stylesheet" href="./style.css" />\n</head>\n<body>\n  <h1 id="title">Hello Agent</h1>\n  <script src="./app.js"></script>\n</body>\n</html>\n',
    },
  },
  {
    name: "write_file",
    args: {
      path: "style.css",
      content:
        "body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui;background:#0f172a;color:#e2e8f0}\n",
    },
  },
  {
    name: "write_file",
    args: {
      path: "app.js",
      content: 'document.getElementById("title").textContent = "Hello Agent";\n',
    },
  },
];

export function defaultScript(): MockTurn[] {
  return [{ toolCalls: PAGE_FILES }, { text: ["任务完成：已生成三文件页面", "（index.html / style.css / app.js）。"] }];
}

function chunk(delta: Record<string, unknown>, finishReason: string | null) {
  return {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "deepseek-chat",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function toolCall(index: number, name: string, args: unknown) {
  return {
    index,
    id: `call_mock_${index}`,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString("utf8")));
    req.on("end", () => resolve(body));
  });
}

export async function startMockLLM(port = 0, opts: MockLLMOptions = {}): Promise<MockLLM> {
  const script = opts.script ?? defaultScript();
  if (script.length === 0) throw new Error("mock 剧本不能为空");
  const requests: MockRequestRecord[] = [];

  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || !(req.url ?? "").includes("/chat/completions")) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }

    const raw = await readBody(req);
    let payload: ChatPayload = {};
    try {
      payload = JSON.parse(raw || "{}") as ChatPayload;
    } catch {
      // 记录原始 body，按首轮处理
    }
    const index = requests.length + 1;
    requests.push({ index, messages: payload.messages ?? [], raw });

    // 按"本次 run 内已返回过多少个工具结果"选剧本：对多 run 复用同一 mock 也成立；
    // 超出剧本长度后重复最后一轮（便于 maxSteps 之类"恒返工具调用"）。
    // 不带 tools 的请求是收尾总结轮（loop 在 done 前补结论）：一定回文本，
    // 剧本末轮是工具调用时退回通用结论文案（无 tools 的请求不可能响应工具调用）。
    const toolResults = (payload.messages ?? []).filter((m) => m.role === "tool").length;
    const hasTools = Array.isArray(payload.tools);
    let turn = hasTools ? script[Math.min(toolResults, script.length - 1)] : script[script.length - 1];
    if (!hasTools && (turn.toolCalls?.length || turn.badArgs)) {
      turn = { text: "mock-closing: 本轮已完成。" };
    }
    const delayMs = turn.delayMs ?? (index === 1 ? opts.firstTurnDelayMs : undefined);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));

    if (turn.httpStatus && turn.httpStatus >= 400) {
      res.writeHead(turn.httpStatus, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: `mock upstream ${turn.httpStatus}` } }));
      return;
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    const send = (c: unknown) => res.write(`data: ${JSON.stringify(c)}\n\n`);

    if (turn.malformed) {
      // 合法的 SSE 外壳 + 无法解析的 JSON 载荷
      res.write('data: {"choices": [ this is not json\n\n');
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    if (turn.badArgs) {
      // 真实工具名 + 参数不满足 zod schema（例如 path 传 number）
      send(chunk({ role: "assistant", content: "", tool_calls: [toolCall(0, "write_file", { path: 123 })] }, null));
      send(chunk({}, "tool_calls"));
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    if (turn.toolCalls && turn.toolCalls.length > 0) {
      send(
        chunk(
          {
            role: "assistant",
            content: "",
            tool_calls: turn.toolCalls.map((c, i) => toolCall(i, c.name, c.args)),
          },
          null,
        ),
      );
      send(chunk({}, "tool_calls"));
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    const texts = Array.isArray(turn.text) ? turn.text : turn.text ? [turn.text] : [""];
    send(chunk({ role: "assistant", content: texts[0] }, null));
    for (const t of texts.slice(1)) send(chunk({ content: t }, null));
    const usage = turn.usage ?? { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
    send({ ...chunk({}, "stop"), usage });
    res.write("data: [DONE]\n\n");
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const actualPort = (server.address() as AddressInfo).port;

  return {
    server,
    port: actualPort,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
