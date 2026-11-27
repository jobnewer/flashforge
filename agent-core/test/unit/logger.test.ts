import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  clipHeadTail,
  createLogger,
  resetLoggerForTests,
  toErrorFields,
} from "../../src/util/logger";

/**
 * 日志落盘/格式/脱敏/轮转/降级（《Agent运行日志输出技术方案》§7.1 T1-T7）。
 * 每个用例独立临时目录 + AGENT_LOG_FILE 覆盖；vitest 全局默认 off（见 vitest.config.ts）。
 */
let dir: string;
let file: string;
let stdoutSpy: MockInstance;

function useLogFile(overrides: Record<string, string> = {}): void {
  resetLoggerForTests();
  vi.stubEnv("AGENT_LOG_FILE", file);
  vi.stubEnv("AGENT_LOG_LEVEL", "info");
  vi.stubEnv("AGENT_LOG_FORMAT", "json");
  vi.stubEnv("AGENT_LOG_MAX_MB", "10");
  vi.stubEnv("AGENT_LOG_KEEP", "3");
  vi.stubEnv("AGENT_LOG_STACK", "1");
  for (const [key, value] of Object.entries(overrides)) vi.stubEnv(key, value);
}

async function readLines(): Promise<string[]> {
  const raw = await readFile(file, "utf8");
  return raw.trim() === "" ? [] : raw.trim().split("\n");
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "agent-log-"));
  file = path.join(dir, "agent-core.log");
  // 控制台输出会污染测试报告：静默掉，只断言文件内容
  stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  useLogFile();
});

afterEach(async () => {
  resetLoggerForTests();
  stdoutSpy.mockRestore();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe("logger: 级别与上下文字段", () => {
  it("T1 info 级别下 debug 不落盘，info/warn/error 落盘", async () => {
    const log = createLogger({ module: "test" });
    log.debug("debug_event", { value: 1 });
    log.info("info_event", { value: 2 });
    log.warn("warn_event", { value: 3 });
    log.error("error_event", { value: 4 });

    const lines = await readLines();
    expect(lines).toHaveLength(3);
    expect(lines.map((line) => JSON.parse(line).event)).toEqual(["info_event", "warn_event", "error_event"]);
  });

  it("T1b AGENT_LOG_LEVEL=debug 时 debug 也落盘", async () => {
    useLogFile({ AGENT_LOG_LEVEL: "debug" });
    const log = createLogger({ module: "test" });
    log.debug("debug_event");
    const lines = await readLines();
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).level).toBe("debug");
  });

  it("T2 child 合并 run_id 与调用点字段，父 logger 不受影响", async () => {
    const log = createLogger({ module: "test" });
    const runLog = log.child({ run_id: "r_abc123456789" });
    runLog.info("run_start", { app_dir: "workspaces/10" });
    log.info("plain_event");

    const [first, second] = (await readLines()).map((line) => JSON.parse(line));
    expect(first.run_id).toBe("r_abc123456789");
    expect(first.app_dir).toBe("workspaces/10");
    expect(first.module).toBe("test");
    expect(second.run_id).toBeUndefined();
  });
});

describe("logger: 脱敏与限长", () => {
  it("T3 字段值中的 sk- / Bearer / api_key 均被替换", async () => {
    const log = createLogger({ module: "test" });
    log.error("run_error", {
      err_msg: "401: provided key sk-live0123456789ab, header Authorization: Bearer abcdefgh12345678",
      detail: '{"api_key":"0f9e8d7c6b5a4321"}',
    });

    const raw = await readFile(file, "utf8");
    expect(raw).not.toMatch(/sk-live0123456789ab|abcdefgh12345678|0f9e8d7c6b5a4321/);
    expect(raw).toContain("sk-***");
    expect(raw).toContain("Bearer ***");
  });

  it("T4 单条超过 4KB 时裁字段并保留 truncate 标记", async () => {
    const log = createLogger({ module: "test" });
    log.info("huge", { payload: "x".repeat(10_000) });

    const [line] = await readLines();
    expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(4096);
    expect(line).toContain("…[truncated]");
    expect(() => JSON.parse(line)).not.toThrow();
  });

  it("T5 每行都是合法 JSONL 且含公共字段", async () => {
    const log = createLogger({ module: "server" }).child({ run_id: "r_1" });
    log.info("run_accept", { msg_len: 12 });
    log.info("run_start", { app_dir: "workspaces/7" });

    const lines = await readLines();
    expect(lines.length).toBe(2);
    for (const line of lines) {
      const record = JSON.parse(line);
      expect(typeof record.ts).toBe("string");
      expect(typeof record.level).toBe("string");
      expect(typeof record.event).toBe("string");
      expect(record.pid).toBe(process.pid);
      expect(record.module).toBe("server");
    }
  });
});

describe("logger: 轮转与降级", () => {
  it("T6 超过阈值后轮转出 .1，当前文件继续写入", async () => {
    useLogFile({ AGENT_LOG_MAX_MB: "0.001", AGENT_LOG_KEEP: "3" });
    const log = createLogger({ module: "test" });
    // 每行约 140 字节，1KB 阈值 → 十余条内触发轮转
    for (let index = 0; index < 40; index += 1) {
      log.info("tick", { index });
    }

    const rotated = await stat(`${file}.1`);
    expect(rotated.size).toBeGreaterThan(0);
    // 最后一次轮转可能发生在第 40 条之后，补写一条确保当前文件非空
    log.info("tail_after_rotate");
    const current = await stat(file);
    expect(current.size).toBeGreaterThan(0);
    expect((await readLines()).length).toBeGreaterThan(0);
  });

  it("T7 落盘路径不可用时不抛错，降级为控制台输出", async () => {
    // 父路径是一个普通文件 → mkdir 必然失败（跨平台稳定复现）
    const blocker = path.join(dir, "blocker");
    await writeFile(blocker, "not a directory", "utf8");
    resetLoggerForTests();
    vi.stubEnv("AGENT_LOG_FILE", path.join(blocker, "nested", "agent.log"));
    vi.stubEnv("AGENT_LOG_CONSOLE", "on");

    const log = createLogger({ module: "test" });
    expect(() => log.info("degraded", { value: 1 })).not.toThrow();
    // 降级路径：文件写不了时仍要能看到输出
    expect(stdoutSpy).toHaveBeenCalled();
    await expect(stat(path.join(blocker, "nested", "agent.log"))).rejects.toThrow();
  });
});

describe("logger: 错误字段与裁剪辅助", () => {
  it("toErrorFields 输出 err_name / err_msg / err_stack", () => {
    const err = new TypeError("boom");
    const fields = toErrorFields(err);
    expect(fields.err_name).toBe("TypeError");
    expect(fields.err_msg).toBe("boom");
    expect(String(fields.err_stack)).toContain("logger.test.ts");
  });

  it("toErrorFields 在 AGENT_LOG_STACK=0 时不带堆栈", () => {
    vi.stubEnv("AGENT_LOG_STACK", "0");
    const fields = toErrorFields(new Error("boom"));
    expect(fields.err_stack).toBeUndefined();
  });

  it("clipHeadTail 未超限原样返回，超限保留头尾", () => {
    expect(clipHeadTail("short", 10)).toBe("short");
    const clipped = clipHeadTail("a".repeat(100), 10);
    expect(clipped.length).toBe(12); // 5 + 两个省略号 + 5
    expect(clipped.startsWith("aaaaa")).toBe(true);
    expect(clipped.endsWith("aaaaa")).toBe(true);
  });
});
