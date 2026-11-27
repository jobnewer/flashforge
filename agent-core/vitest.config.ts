import { defineConfig } from "vitest/config";

/**
 * 三层确定性测试（L1 单测 / L2 契约 / L3 场景），`npm test` 全跑。
 * 约束：零网络、零真实 key、可离线重复执行（真实模型用例一律归 vitest.eval.config.ts）。
 * 日志隔离：测试统一关闭文件落盘与控制台输出（AGENT_LOG_FILE / AGENT_LOG_CONSOLE=off），
 * 避免写 agent-core/logs、污染测试报告并相互串扰；
 * logger 自身的落盘/轮转/脱敏由 test/unit/logger.test.ts 在临时目录显式覆盖。
 */
const logIsolation = { AGENT_LOG_FILE: "off", AGENT_LOG_CONSOLE: "off" };

export default defineConfig({
  test: {
    passWithNoTests: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text", "html"],
      reportsDirectory: "coverage",
    },
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/unit/**/*.test.ts"],
          environment: "node",
          env: logIsolation,
        },
      },
      {
        test: {
          name: "contract",
          include: ["test/contract/**/*.test.ts"],
          environment: "node",
          env: logIsolation,
          // 起独立 server 子进程 + 端口，禁止并行
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: "scenario",
          include: ["test/scenario/**/*.test.ts"],
          environment: "node",
          env: logIsolation,
          // 剧本 Mock + 进程级状态，禁止并行
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
