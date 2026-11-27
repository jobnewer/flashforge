import "dotenv/config";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { newRunId, runAgent } from "./agent/loop";
import type { AgentEvent } from "./agent/context";
import { createLogger, toErrorFields } from "./util/logger";

/** CLI 与服务端共用同一 logger：事件写入文件后，命令行排障不必重跑 */
const log = createLogger({ module: "cli" });

const USAGE = `用法:
  npx tsx src/main.ts "<需求描述>" [--dir workspaces/demo-app] [--model atom-pro] [--max-steps 12]

示例:
  npx tsx src/main.ts "做一个番茄钟页面，支持开始/暂停/重置" --dir workspaces/pomodoro
`;

function formatEvent(e: AgentEvent): string | null {
  switch (e.type) {
    case "text":
      return e.text;
    case "tool_start":
      return `\n\x1b[36m⚙ [${e.name}]\x1b[0m ${e.argsPreview}`;
    case "tool_end":
      return `  ${e.ok ? "\x1b[32m✓" : "\x1b[31m✗"}\x1b[0m ${e.name}: ${e.resultPreview}`;
    case "done":
      return `\n\x1b[32m=== 完成（${e.steps} 步工具调用）===\x1b[0m\n${e.summary}`;
    case "error":
      return `\n\x1b[31m[错误] ${e.message}\x1b[0m`;
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: "string", default: "workspaces/demo-app" },
      model: { type: "string", default: undefined },
      "max-steps": { type: "string", default: "12" },
    },
  });

  const prompt = positionals.join(" ").trim();
  if (!prompt) {
    console.log(USAGE);
    process.exitCode = 1;
    return;
  }

  const appPath = path.resolve(process.cwd(), values.dir!);
  await mkdir(appPath, { recursive: true });

  const runId = newRunId();
  const runLog = log.child({ run_id: runId });
  const maxSteps = Number(values["max-steps"]) || 12;

  console.log(`\x1b[90m[agent-core] 工作区: ${appPath}\x1b[0m`);
  console.log(`\x1b[90m[agent-core] 需求: ${prompt}\x1b[0m\n`);

  const controller = new AbortController();
  process.on("SIGINT", () => {
    console.log("\n[agent-core] 收到取消信号，正在中止…");
    controller.abort();
  });

  runLog.info("run_start", {
    app_dir: path.basename(appPath),
    model: values.model ?? "default",
    max_steps: maxSteps,
  });

  const started = performance.now();
  const result = await runAgent({
    prompt,
    appPath,
    runId,
    profileId: values.model,
    maxSteps,
    abortSignal: controller.signal,
    emit: (e) => {
      const line = formatEvent(e);
      if (line !== null) process.stdout.write(line);
    },
  });

  runLog.info("run_finish", {
    status: result.aborted ? "abort" : "done",
    dur_ms: Math.round(performance.now() - started),
    steps: result.toolSteps,
    tokens_total: result.usage?.totalTokens,
    profile: result.profileId,
    model: result.modelName,
  });
  if (result.aborted) process.exitCode = 1;
}

main().catch((err) => {
  log.error("run_error", { reason: "cli_throw", ...toErrorFields(err) });
  process.exitCode = 1;
});
