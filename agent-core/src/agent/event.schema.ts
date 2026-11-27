import { z } from "zod";
import type { AgentEvent } from "./context";

/**
 * Agent 事件协议的运行时真源（zod discriminated union）。
 *
 * context.ts 里的 AgentEvent 是手写类型（零运行时开销，工具/循环直接使用）；
 * 本文件负责「线上字节」的校验：server 序列化前、网关转发、前端解析、测试断言。
 * 两者由文件底部的编译期断言强制一致，改一边不改另一边会直接编译失败。
 */

export const tokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});

export const agentEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("tool_start"),
    id: z.string(),
    name: z.string(),
    argsPreview: z.string(),
  }),
  z.object({
    type: z.literal("tool_end"),
    id: z.string(),
    name: z.string(),
    ok: z.boolean(),
    resultPreview: z.string(),
  }),
  z.object({
    type: z.literal("done"),
    summary: z.string(),
    steps: z.number().int().nonnegative(),
    usage: tokenUsageSchema.optional(),
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
    // 取消/失败帧可携带已产生的用量（可选加法，老消费方忽略即可）
    usage: tokenUsageSchema.optional(),
  }),
]);

export type AgentEventPayload = z.infer<typeof agentEventSchema>;

/** 严格解析：未知形状直接抛 ZodError（用于服务端出站前自检） */
export function parseAgentEvent(raw: unknown): AgentEventPayload {
  return agentEventSchema.parse(raw);
}

/** 宽松判定：SSE 消费方跳过无法识别的事件时使用 */
export function isAgentEvent(raw: unknown): raw is AgentEventPayload {
  return agentEventSchema.safeParse(raw).success;
}

// —— 编译期一致性：zod 推断类型与手写 AgentEvent 必须双向可赋值 ——
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _schemaMatchesContextType: Equal<AgentEventPayload, AgentEvent> = true;
void _schemaMatchesContextType;
