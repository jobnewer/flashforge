import { defineConfig } from "vitest/config";

/**
 * L4 评测：唯一允许使用真实模型与网络的层（需 DEEPSEEK_API_KEY）。
 * 不进 npm test，不进 CI 门禁；单线程、长超时。
 */
export default defineConfig({
  test: {
    include: ["test/eval/**/*.eval.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 120_000,
    passWithNoTests: true,
  },
});
