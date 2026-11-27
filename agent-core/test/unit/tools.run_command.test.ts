import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCommandTool } from "../../src/tools/run_command";
import { createTempWorkspace, createTestContext } from "../helpers/temp-workspace";

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));

vi.mock("node:child_process", () => ({ spawn: spawnMock }));

interface FakeChild extends EventEmitter {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: ReturnType<typeof vi.fn>;
}

function makeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  return child;
}

afterEach(() => {
  vi.useRealTimers();
  spawnMock.mockReset();
});

describe("run_command: 白名单与元字符（不启动子进程）", () => {
  it.each([["curl http://x"], ["rm -rf /"], ["powershell -c ls"]])(
    "非白名单命令 %s → ERROR",
    async (command) => {
      const root = await createTempWorkspace();
      const out = await runCommandTool.execute({ command }, createTestContext(root));
      expect(out).toMatch(/^ERROR: 命令 .* 不在白名单内/);
      expect(spawnMock).not.toHaveBeenCalled();
    },
  );

  it.each([["npm run a && npm run b"], ["npm run a; npm run b"], ["node -e \"console.log(1)\" > out.txt"], ["npm run $SCRIPT"], ["npm run build | tee out.txt"]])(
    "含 shell 元字符 %s → ERROR",
    async (command) => {
      const root = await createTempWorkspace();
      const out = await runCommandTool.execute({ command }, createTestContext(root));
      expect(out).toMatch(/^ERROR: 命令包含被禁止的 shell 元字符/);
      expect(spawnMock).not.toHaveBeenCalled();
    },
  );

  it("含 .. 路径 → ERROR", async () => {
    const root = await createTempWorkspace();
    const out = await runCommandTool.execute({ command: "node ../evil.js" }, createTestContext(root));
    expect(out).toMatch(/^ERROR: 命令中禁止使用 \.\. 路径/);
  });
});

describe("run_command: 子进程交互（spawn 已 mock）", () => {
  it("正常退出 → 返回输出尾部与退出码", async () => {
    const root = await createTempWorkspace();
    const child = makeChild();
    spawnMock.mockReturnValue(child);

    const pending = runCommandTool.execute({ command: "npm run build" }, createTestContext(root));
    child.stdout.emit("data", Buffer.from("build ok\n"));
    child.stderr.emit("data", Buffer.from("warn: x\n"));
    child.emit("close", 0);

    const out = await pending;
    expect(out).toBe("build ok\nwarn: x\n\n[退出码 0]");
    expect(spawnMock).toHaveBeenCalledWith(
      "npm run build",
      expect.objectContaining({ cwd: root, shell: true, windowsHide: true }),
    );
  });

  it("非零退出码 → 在结果尾部标注", async () => {
    const root = await createTempWorkspace();
    const child = makeChild();
    spawnMock.mockReturnValue(child);

    const pending = runCommandTool.execute({ command: "tsc --noEmit" }, createTestContext(root));
    child.emit("close", 2);
    expect(await pending).toBe("(无输出)\n[退出码 2]");
  });

  it("输出超过 10KB → 只保留尾部并标注截断", async () => {
    const root = await createTempWorkspace();
    const child = makeChild();
    spawnMock.mockReturnValue(child);

    const pending = runCommandTool.execute({ command: "node log.js" }, createTestContext(root));
    child.stdout.emit("data", Buffer.from("x".repeat(20_000)));
    child.emit("close", 0);

    const out = await pending;
    expect(out).toContain("[前段已截断]");
    expect(out.length).toBeLessThan(6_000);
  });

  it("60 秒超时 → kill 并返回超时文案", async () => {
    vi.useFakeTimers();
    const root = await createTempWorkspace();
    const child = makeChild();
    spawnMock.mockReturnValue(child);

    const pending = runCommandTool.execute({ command: "node hang.js" }, createTestContext(root));
    await vi.advanceTimersByTimeAsync(60_000);
    const out = await pending;

    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(out).toContain("[超时] 命令超过 60 秒被终止。");
  });

  it("外部 abort → kill 并返回已取消文案", async () => {
    const root = await createTempWorkspace();
    const child = makeChild();
    spawnMock.mockReturnValue(child);
    const controller = new AbortController();

    const pending = runCommandTool.execute(
      { command: "node long.js" },
      createTestContext(root, { abortSignal: controller.signal }),
    );
    controller.abort();
    const out = await pending;

    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(out).toContain("[已取消] 外部中止信号触发，命令终止。");
  });

  it("spawn 失败（error 事件）→ 返回执行失败文案", async () => {
    const root = await createTempWorkspace();
    const child = makeChild();
    spawnMock.mockReturnValue(child);

    const pending = runCommandTool.execute({ command: "node x.js" }, createTestContext(root));
    child.emit("error", new Error("ENOENT"));
    expect(await pending).toContain("[执行失败] ENOENT");
  });
});
