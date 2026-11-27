import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";

/**
 * 独立子进程启动 agent-core server（server.ts 顶层 listen，import 即启动，无法同进程多实例）。
 * 用 AGENT_CORE_PORT=0 拿随机端口，从 stdout 解析实际绑定端口。
 */
export interface ServerHandle {
  port: number;
  baseUrl: string;
  proc: ChildProcess;
  logs: string[];
  stop: () => Promise<void>;
}

const READY_PATTERN = /SSE 服务已启动: http:\/\/127\.0\.0\.1:(\d+)/;

export async function startAgentServer(env: Record<string, string>): Promise<ServerHandle> {
  const cwd = path.resolve(import.meta.dirname, "..", "..");
  const proc = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd,
    env: { ...process.env, AGENT_CORE_PORT: "0", ...env },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const logs: string[] = [];
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`agent-core server 15s 内未就绪。日志:\n${logs.join("")}`));
    }, 15_000);

    const onData = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      logs.push(text);
      for (const line of text.split(/\r?\n/)) {
        const m = READY_PATTERN.exec(line);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
          return;
        }
      }
    };

    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", (chunk: Buffer) => logs.push(chunk.toString("utf8")));
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`agent-core server 提前退出（code=${code}）。日志:\n${logs.join("")}`));
    });
  });

  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    port,
    baseUrl,
    proc,
    logs,
    stop: () =>
      new Promise<void>((resolve) => {
        if (proc.exitCode !== null) {
          resolve();
          return;
        }
        const force = setTimeout(() => proc.kill("SIGKILL"), 3_000);
        proc.once("exit", () => {
          clearTimeout(force);
          resolve();
        });
        proc.kill();
      }),
  };
}

/** POST /run 的薄封装 */
export function postRun(
  baseUrl: string,
  body: Record<string, unknown>,
  init: { signal?: AbortSignal } = {},
): Promise<Response> {
  return fetch(`${baseUrl}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: init.signal,
  });
}
