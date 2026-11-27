import { spawn } from "node:child_process";
import { z } from "zod";
import type { ToolDefinition } from "../agent/context";

/** 允许的命令前缀（防注入第一道锁；正式版接 LLM 审查 / 容器） */
const ALLOWED_PREFIXES = ["npm", "npx", "pnpm", "yarn", "node", "tsc", "git"];

/** 禁止的 shell 元字符：命令串联、重定向、变量展开、子命令、通配注入面 */
const FORBIDDEN_CHARS = /[&;|<>$`(){}^%!]/;

const TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 10 * 1024;

const schema = z.object({
  command: z.string().min(1).describe("要执行的命令，如 npm run build、tsc --noEmit、node script.js"),
});

type Args = z.infer<typeof schema>;

export const runCommandTool: ToolDefinition<Args> = {
  name: "run_command",
  description:
    "在项目目录执行白名单命令（npm/npx/pnpm/yarn/node/tsc/git），用于构建、类型检查或运行脚本。禁止 shell 元字符（&& ; | > < $ 括号等）与多条命令串联；单条执行，60 秒超时，输出尾部最多 10KB。",
  inputSchema: schema,
  async execute({ command }, ctx) {
    const trimmed = command.trim();

    const prefix = trimmed.split(/\s+/)[0];
    if (!ALLOWED_PREFIXES.includes(prefix)) {
      return `ERROR: 命令 ${prefix} 不在白名单内。允许: ${ALLOWED_PREFIXES.join(", ")}。`;
    }
    if (FORBIDDEN_CHARS.test(trimmed)) {
      return `ERROR: 命令包含被禁止的 shell 元字符（&& ; | > < $ \` 等），请改为单条简单命令。`;
    }
    if (/\.\.[\\/]/.test(trimmed)) {
      return `ERROR: 命令中禁止使用 .. 路径，请使用项目内相对路径。`;
    }

    return await new Promise<string>((resolve) => {
      let output = "";
      let settled = false;

      const finish = (suffix: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const tail = Buffer.byteLength(output) > MAX_OUTPUT_BYTES
          ? `…[前段已截断]\n${output.slice(-MAX_OUTPUT_BYTES / 2)}`
          : output;
        resolve(`${tail || "(无输出)"}\n${suffix}`);
      };

      // Windows 下 npm 是 .cmd，需要 shell 才能找到；命令已通过白名单+元字符双重校验
      const child = spawn(trimmed, {
        cwd: ctx.appPath,
        shell: true,
        windowsHide: true,
        env: { ...process.env, CI: "1", NO_COLOR: "1" },
      });

      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish("[超时] 命令超过 60 秒被终止。");
      }, TIMEOUT_MS);

      ctx.abortSignal.addEventListener("abort", () => {
        child.kill("SIGKILL");
        finish("[已取消] 外部中止信号触发，命令终止。");
      }, { once: true });

      child.stdout.on("data", (d: Buffer) => { output += d.toString("utf8"); });
      child.stderr.on("data", (d: Buffer) => { output += d.toString("utf8"); });

      child.on("error", (err) => finish(`[执行失败] ${err.message}`));
      child.on("close", (code) => {
        finish(code === 0 ? "[退出码 0]" : `[退出码 ${code}]`);
      });
    });
  },
};
