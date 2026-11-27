import { tool } from "ai";
import type { ToolSet } from "ai";
import type { AgentContext, AgentEvent, ToolDefinition } from "../agent/context";
import { createLogger, type LogFields } from "../util/logger";
import { readFileTool } from "./read_file";
import { listFilesTool } from "./list_files";
import { writeFileTool } from "./write_file";
import { appendFileTool } from "./append_file";
import { editFileTool } from "./edit_file";
import { grepTool } from "./grep";
import { runCommandTool } from "./run_command";
import { updateTodosTool } from "./update_todos";

/** M1 全部工具（顺序即提示词中的展示顺序） */
export const ALL_TOOLS: ToolDefinition<any>[] = [
  listFilesTool,
  readFileTool,
  grepTool,
  writeFileTool,
  appendFileTool,
  editFileTool,
  runCommandTool,
  updateTodosTool,
];

/** 预览截断：事件流里只放摘要，完整结果喂回模型 */
function preview(text: string, max = 400): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** 参数字节数：循环引用/不可序列化时记 0，日志不能因为序列化失败中断工具执行 */
function argsBytes(args: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(args ?? {}), "utf8");
  } catch {
    return 0;
  }
}

/** 安全序列化（debug 预览用），失败退回 String() */
function safeJson(args: unknown): string {
  try {
    return JSON.stringify(args ?? {});
  } catch {
    return String(args);
  }
}

/**
 * 把 ToolDefinition 包装为 AI SDK ToolSet：
 * - 统一 try/catch：工具内的可预期错误转 "ERROR: " 字符串喂回模型自纠
 * - 统一事件发射：tool_start / tool_end（id 用 SDK 的 toolCallId）
 * - 统一日志打点：工具实现内部不写日志，耗时/成败/字节数全在这一层
 */
export function buildToolSet(ctx: AgentContext): ToolSet {
  const tools: ToolSet = {};
  const log = createLogger({ module: "tool", bindings: { run_id: ctx.runId ?? "-" } });
  const debug = (process.env.AGENT_LOG_LEVEL ?? "info").toLowerCase() === "debug";
  /** 并发工具调用下按 toolCallId 取回 step 与起点 */
  const callMeta = new Map<string, { step: number; startedAt: number }>();
  let toolStep = 0;

  for (const def of ALL_TOOLS) {
    tools[def.name] = tool({
      description: def.description,
      inputSchema: def.inputSchema,
      execute: async (args: unknown, options: { toolCallId: string; abortSignal?: AbortSignal }) => {
        const emit = (e: AgentEvent) => ctx.emit(e);
        const callId = options.toolCallId;
        const step = ++toolStep;
        const startedAt = performance.now();

        const startFields: LogFields = { step, tool: def.name, args_bytes: argsBytes(args) };
        if (debug) startFields.args_preview = preview(safeJson(args), 300);
        log.info("tool_start", startFields);
        callMeta.set(callId, { step, startedAt });

        emit({
          type: "tool_start",
          id: callId,
          name: def.name,
          argsPreview: preview(JSON.stringify(args ?? {}), 300),
        });

        try {
          const scoped: AgentContext = {
            ...ctx,
            abortSignal: options.abortSignal ?? ctx.abortSignal,
          };
          const result = await def.execute(args, scoped);
          const ok = !result.startsWith("ERROR");
          const meta = callMeta.get(callId);
          callMeta.delete(callId);
          const endFields: LogFields = {
            step: meta?.step ?? step,
            tool: def.name,
            ok,
            dur_ms: Math.round(performance.now() - (meta?.startedAt ?? startedAt)),
            result_bytes: Buffer.byteLength(result, "utf8"),
          };
          if (ok) {
            log.info("tool_end", endFields);
          } else {
            log.warn("tool_end", { ...endFields, err_msg: preview(result, 300) });
          }
          emit({ type: "tool_end", id: callId, name: def.name, ok, resultPreview: preview(result) });
          return result;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const text = `ERROR: ${def.name} 执行失败: ${message}`;
          const meta = callMeta.get(callId);
          callMeta.delete(callId);
          log.warn("tool_end", {
            step: meta?.step ?? step,
            tool: def.name,
            ok: false,
            dur_ms: Math.round(performance.now() - (meta?.startedAt ?? startedAt)),
            result_bytes: Buffer.byteLength(text, "utf8"),
            err_msg: preview(message, 300),
          });
          emit({ type: "tool_end", id: callId, name: def.name, ok: false, resultPreview: preview(text) });
          return text;
        }
      },
    });
  }

  return tools;
}
