import "dotenv/config";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { newRunId, runAgent } from "./agent/loop";
import { listProfiles } from "./models";
import { createLogger, shutdownLogs, toErrorFields } from "./util/logger";
import { redactSecrets } from "./util/redact";
import { walkFiles } from "./util/walk";
import { parseSyncFiles, syncWorkspace } from "./util/workspace_sync";

const PORT = Number(process.env.AGENT_CORE_PORT ?? 4310);
const WORKSPACES_ROOT = path.resolve(
  process.env.AGENT_WORKSPACES_ROOT ?? path.join(import.meta.dirname, "..", "workspaces"),
);

/** 服务端日志：run 级字段通过 child 绑定（见《Agent运行日志输出技术方案》§4.2） */
const log = createLogger({ module: "server" });
/** 逐帧镜像默认关闭：一次 run 数千个 text-delta，全量落盘会淹没日志 */
const SSE_LOG = process.env.AGENT_LOG_SSE === "1";
/** 与 Agent 侧一致的单轮步数上限（仅用于日志字段，实际值由请求传入） */
const DEFAULT_MAX_STEPS = 12;

/** GET /workspace/{id}/files 快照上限：单文件 200KB、最多 50 个 */
const SNAPSHOT_MAX_FILE_BYTES = 200 * 1024;
const SNAPSHOT_MAX_FILES = 50;

/** 同一工作区同时只允许一个 run：网关侧预检之外，进程内再兜一道锁 */
const runningRuns = new Set<string>();

/** 扩展名 → 前端高亮语言名；未知扩展名回退 text */
const LANGUAGE_BY_EXT: Record<string, string> = {
  ".html": "html",
  ".htm": "html",
  ".css": "css",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "jsx",
  ".ts": "typescript",
  ".tsx": "tsx",
  ".json": "json",
  ".md": "markdown",
  ".txt": "text",
  ".yml": "yaml",
  ".yaml": "yaml",
  ".py": "python",
  ".sh": "shell",
  ".sql": "sql",
  ".svg": "xml",
};

function languageOf(rel: string): string {
  return LANGUAGE_BY_EXT[path.extname(rel).toLowerCase()] ?? "text";
}

interface RunRequestBody {
  message?: string;
  model?: string;
  projectId?: string;
  appDir?: string;
  maxSteps?: number;
  /** 后端传入的草稿文件快照：run 前用它把工作区重建为与数据库一致（技术方案 §8.6 方案 B） */
  files?: unknown;
}

/**
 * 请求体上限 8MB：需容纳后端下发的草稿快照（§8.6，发布域总上限 5MB 文本 + JSON 开销）。
 */
const MAX_BODY_BYTES = 8 * 1024 * 1024;

/** 读取 JSON body，限制 MAX_BODY_BYTES。超限后不再累积但继续排空，保证能回 400 而不是断连。 */
function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return; // 丢弃剩余数据，等 end 后统一回 400
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(new Error("请求体过大"));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * 解析工作区标识为绝对目录：必须落在 WORKSPACES_ROOT 内，名字只允许安全字符。
 * 归一化改变了原 id（如 a.b）时追加短哈希，避免 a.b 与 a-b 落到同一目录（D-D）；
 * 本来就合法的 id 保持不变，已有目录继续可用。
 * POST /run 与 GET /workspace/{id}/files 共用，避免两处校验漂移。
 */
function resolveWorkspacePath(rawInput: string): string {
  const raw = rawInput.trim();
  if (raw === "" || raw.includes("..") || path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw)) {
    throw new Error(`非法的工作区标识: ${raw}`);
  }
  const safeName = raw.replace(/[^a-zA-Z0-9_-]/g, "-");
  if (safeName === raw) return path.join(WORKSPACES_ROOT, safeName);
  const suffix = createHash("sha1").update(raw).digest("hex").slice(0, 8);
  return path.join(WORKSPACES_ROOT, `${safeName}-${suffix}`);
}

/** POST /run 的工作区取 appDir 优先，其次 projectId */
function resolveWorkspace(body: RunRequestBody): string {
  return resolveWorkspacePath(body.appDir ?? body.projectId ?? "default-app");
}

/** 日志里的工作区标识：只记相对于 WORKSPACES_ROOT 的末段，不写用户绝对路径 */
function workspaceLabel(appPath: string): string {
  const rel = path.relative(WORKSPACES_ROOT, appPath);
  if (!rel || rel.startsWith("..")) return path.basename(appPath);
  return `workspaces/${rel.split(path.sep).join("/")}`;
}

function writeSse(res: ServerResponse, event: unknown): void {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

/**
 * SSE 出站前对 error 事件脱敏（阶段 0 安全基线）：
 * 上游错误体 / URL 可能回显 API Key 或 Authorization 头。
 * 只处理 error 事件——text 事件是模型产出，替换会误伤用户生成内容。
 */
function sanitizeOutboundEvent(event: unknown): unknown {
  if (
    event !== null &&
    typeof event === "object" &&
    "type" in event &&
    event.type === "error" &&
    "message" in event &&
    typeof event.message === "string"
  ) {
    return { ...event, message: redactSecrets(event.message) };
  }
  return event;
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}

/**
 * GET /workspace/{projectId}/files：只读快照，供网关在 done 时回写 DB。
 * 不创建目录、不写盘；文本文件、单文件 ≤200KB、最多 50 个。
 */
async function handleWorkspaceFiles(res: ServerResponse, rawProjectId: string): Promise<void> {
  let appPath: string;
  let projectId: string;
  try {
    projectId = decodeURIComponent(rawProjectId);
    appPath = resolveWorkspacePath(projectId);
  } catch (err) {
    writeJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    return;
  }

  try {
    const info = await stat(appPath);
    if (!info.isDirectory()) throw new Error("not a directory");
  } catch {
    writeJson(res, 404, { error: `工作区不存在: ${projectId}`, files: [] });
    return;
  }

  // 多取一些候选，剔掉超大/读取失败的文件后仍可能凑满 50 个
  const candidates = await walkFiles(appPath, { maxEntries: SNAPSHOT_MAX_FILES * 4 });
  const files: Array<{ path: string; language: string; content: string }> = [];
  for (const f of candidates) {
    if (files.length >= SNAPSHOT_MAX_FILES) break;
    if (f.size > SNAPSHOT_MAX_FILE_BYTES) continue;
    try {
      const abs = path.join(appPath, ...f.rel.split("/"));
      const content = await readFile(abs, "utf8");
      files.push({ path: f.rel, language: languageOf(f.rel), content });
    } catch {
      // 单文件读失败（并发删除/权限）跳过，不整体 5xx
    }
  }

  writeJson(res, 200, { files });
}

async function handleRun(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const runId = newRunId();
  const startedAt = performance.now();
  let runLog = log.child({ run_id: runId });
  let status: "done" | "error" | "abort" = "error";
  let steps = 0;
  let tokensTotal: number | undefined;
  let errorCount = 0;
  let finished = false;

  let body: RunRequestBody;
  try {
    body = (await readJson(req)) as RunRequestBody;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    runLog.warn("run_reject", { reason: "bad_request", status: 400, err_msg: message });
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: message }));
    return;
  }

  const projectId = body.appDir ?? body.projectId ?? "default-app";
  runLog = log.child({ run_id: runId, project_id: projectId });
  const message = (body.message ?? "").trim();
  const maxSteps = typeof body.maxSteps === "number" ? body.maxSteps : DEFAULT_MAX_STEPS;
  const filesCount = Array.isArray(body.files) ? body.files.length : 0;

  // prompt 落盘策略：preview（默认，单行前 120 字符）/ off / full（仅本地排障）
  const promptMode = (process.env.AGENT_LOG_PROMPT ?? "preview").toLowerCase();
  const promptPreview =
    promptMode === "off"
      ? undefined
      : promptMode === "full"
        ? message
        : message.replace(/\s+/g, " ").slice(0, 120);

  runLog.info("run_accept", {
    model: body.model ?? "default",
    msg_len: message.length,
    files_count: filesCount,
    max_steps: maxSteps,
    prompt_preview: promptPreview,
  });

  if (!message) {
    runLog.warn("run_reject", { reason: "empty_message", status: 400 });
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "message 不能为空" }));
    return;
  }
  if (message.length > 20_000) {
    runLog.warn("run_reject", { reason: "too_long", status: 400 });
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "message 超过 20000 字符" }));
    return;
  }

  let appPath: string;
  try {
    appPath = resolveWorkspace(body);
    await mkdir(appPath, { recursive: true });
  } catch (err) {
    runLog.warn("run_reject", { reason: "invalid_workspace", status: 400, ...toErrorFields(err) });
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    return;
  }

  // 同一 project 并发 run 直接拒绝：409 在 SSE 头之前返回，避免前端读到半截流
  if (runningRuns.has(appPath)) {
    runLog.warn("run_reject", { reason: "run_in_progress", status: 409 });
    writeJson(res, 409, {
      error: "同一 project 已有 run 在执行，请等待完成或先中止",
      code: "RUN_IN_PROGRESS",
    });
    return;
  }
  runningRuns.add(appPath);

  // 技术方案 §8.6 方案 B：run 前把工作区重建为数据库中的草稿快照，
  // 保证「恢复旧版本」之后下一轮迭代基于恢复后的文件继续。
  if (body.files !== undefined) {
    const syncFiles = parseSyncFiles(body.files);
    if (syncFiles) {
      try {
        const sync = await syncWorkspace(appPath, syncFiles);
        if (sync.skipped.length > 0) {
          runLog.warn("workspace_sync", {
            written: sync.written,
            removed: sync.removed.length,
            skipped_count: sync.skipped.length,
            skipped_sample: sync.skipped.slice(0, 5).join(", "),
          });
        } else {
          runLog.info("workspace_sync", {
            written: sync.written,
            removed: sync.removed.length,
            skipped_count: 0,
          });
        }
      } catch (err) {
        runLog.warn("workspace_sync", { failed: true, ...toErrorFields(err) });
      }
    }
  }

  // SSE 响应头（X-Accel-Buffering: no 供 FastAPI/Nginx 反代时禁止缓冲）
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    // run_id 透出给网关：两边日志可按同一 id 串联（非破坏性加法）
    "X-Agent-Run-Id": runId,
  });
  res.write(": connected\n\n");

  const controller = new AbortController();
  req.on("close", () => {
    if (!finished) {
      runLog.warn("client_disconnect", { dur_ms: Math.round(performance.now() - startedAt) });
    }
    controller.abort();
  });

  try {
    runLog.info("run_start", {
      app_dir: workspaceLabel(appPath),
      model: body.model ?? "default",
      max_steps: maxSteps,
      files_count: filesCount,
    });
    const result = await runAgent({
      prompt: message,
      appPath,
      runId,
      profileId: body.model,
      maxSteps,
      abortSignal: controller.signal,
      emit: (e) => {
        if (e.type === "error") errorCount++;
        if (SSE_LOG) {
          runLog.debug("sse_event", { type: e.type, bytes: Buffer.byteLength(JSON.stringify(e), "utf8") });
        }
        if (!res.writableEnded) writeSse(res, sanitizeOutboundEvent(e));
      },
    });
    status = result.aborted ? "abort" : "done";
    steps = result.toolSteps;
    tokensTotal = result.usage?.totalTokens;
  } catch (err) {
    status = "error";
    runLog.error("run_error", { reason: "run_throw", ...toErrorFields(err) });
    if (!res.writableEnded) {
      writeSse(
        res,
        sanitizeOutboundEvent({
          type: "error",
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  } finally {
    finished = true;
    runningRuns.delete(appPath);
    runLog.info("run_finish", {
      status,
      dur_ms: Math.round(performance.now() - startedAt),
      steps,
      tokens_total: tokensTotal,
      error_count: errorCount,
    });
    if (!res.writableEnded) res.end();
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        ok: true,
        service: "agent-core",
        profiles: listProfiles(),
        workspacesRoot: WORKSPACES_ROOT,
      }),
    );
    return;
  }

  if (req.method === "POST" && url.pathname === "/run") {
    void handleRun(req, res);
    return;
  }

  const filesMatch = /^\/workspace\/([^/]+)\/files$/.exec(url.pathname);
  if (req.method === "GET" && filesMatch) {
    void handleWorkspaceFiles(res, filesMatch[1]);
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
  res.end(
    JSON.stringify({
      error: "Not Found. 可用: GET /health, POST /run, GET /workspace/{id}/files",
    }),
  );
});

// 监听失败（最常见是端口占用）必须留痕并退出：原行为是抛栈到窗口，窗口一关无迹可查
server.on("error", (err: NodeJS.ErrnoException) => {
  log.error("listen_error", { code: err.code ?? "unknown", port: PORT, ...toErrorFields(err) });
  shutdownLogs();
  process.exit(1);
});

// 只监听回环地址：鉴权在 FastAPI 网关层
server.listen(PORT, "127.0.0.1", () => {
  // 打印实际绑定端口（PORT=0 时由系统分配，测试据此拿到随机端口）
  const address = server.address();
  const boundPort = typeof address === "object" && address ? address.port : PORT;
  console.log(`[agent-core] SSE 服务已启动: http://127.0.0.1:${boundPort}`);
  log.info("server_start", {
    port: boundPort,
    workspaces_root: WORKSPACES_ROOT,
    log_file: process.env.AGENT_LOG_FILE ?? "logs/agent-core.log",
    level: process.env.AGENT_LOG_LEVEL ?? "info",
    node: process.version,
  });
});
