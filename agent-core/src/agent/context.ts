import type { ZodType } from "zod";

/** 待办项（update_todos 工具维护，M1 仅存内存） */
export interface TodoItem {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

/** 单次 run 的 token 用量（取自 AI SDK finish part 的 totalUsage） */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

/**
 * Agent 对外事件协议。
 * CLI 直接打印；server 序列化为 SSE；FastAPI 网关原样转发给前端。
 * 与 atoms-demo-main 的 BuildStep / ChatMessage 天然对齐（见技术方案 §4.4）。
 */
export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool_start"; id: string; name: string; argsPreview: string }
  | { type: "tool_end"; id: string; name: string; ok: boolean; resultPreview: string }
  | { type: "done"; summary: string; steps: number; usage?: TokenUsage }
  /** usage 为可选加法：取消/失败帧带上已产生的用量，网关据此照实记账（技术方案 §4.5.4） */
  | { type: "error"; message: string; usage?: TokenUsage };

/** 一次运行的上下文：路径、取消信号、事件出口、待办 */
export interface AgentContext {
  /** 项目根目录（工具只能在此目录内读写） */
  appPath: string;
  /** 本轮 run 标识（日志串联用；测试直调工具时可缺省） */
  runId?: string;
  /** 外部取消 + 内部超时合并后的信号 */
  abortSignal: AbortSignal;
  /** 事件发射（由调用方决定落点：console / SSE） */
  emit: (e: AgentEvent) => void;
  /** update_todos 的工作数据 */
  todos: TodoItem[];
}

/**
 * 工具定义：与 dyad 的 ToolDefinition 同构（裁剪版）。
 * M1 不含 consent / modifiesState，默认全部允许，边界由工具内部保证。
 */
export interface ToolDefinition<A = unknown> {
  name: string;
  description: string;
  inputSchema: ZodType<A>;
  /** 返回字符串即工具的观察结果；可预期失败以 "ERROR: " 前缀返回（喂回模型自纠） */
  execute(args: A, ctx: AgentContext): Promise<string>;
}

/** 包装 AI SDK tool 时注入的执行元信息 */
export interface ToolExecMeta {
  toolCallId: string;
  abortSignal: AbortSignal;
}
