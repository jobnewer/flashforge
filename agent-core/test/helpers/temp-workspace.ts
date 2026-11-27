import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import type { AgentContext, AgentEvent } from "../../src/agent/context";

/**
 * 临时工作区：一律 mkdtemp 到系统临时目录，afterEach 自动清理。
 * 禁止在仓库内建测试目录——否则并行/失败会留下残渣，也会被 list_files 扫到。
 */
const created: string[] = [];

export async function createTempWorkspace(prefix = "agent-core-test-"): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  created.push(dir);
  return dir;
}

/** 在临时工作区里按相对路径批量落盘（自动建父目录；值为 Buffer 时原样写入） */
export async function seedFiles(
  root: string,
  files: Record<string, string | Buffer>,
): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split("/"));
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
}

/** 构造工具直调所需的 AgentContext，捕获事件供断言 */
export function createTestContext(
  appPath: string,
  overrides: Partial<AgentContext> = {},
): AgentContext & { events: AgentEvent[] } {
  const events: AgentEvent[] = [];
  const ctx: AgentContext = {
    appPath,
    abortSignal: new AbortController().signal,
    emit: (e) => events.push(e),
    todos: [],
    ...overrides,
  };
  return Object.assign(ctx, { events });
}

afterEach(async () => {
  while (created.length > 0) {
    const dir = created.pop()!;
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
