import type { AgentEvent } from "../../src/agent/context";

/**
 * SSE 客户端：解析 data: 帧，并把"协议不变量"做成断言函数。
 * 对模型文本做断言是脆弱的；对 P1~P6 这类协议不变量做断言才是稳定的。
 */
export interface SseResult {
  events: AgentEvent[];
  /** 原始响应文本（用于断言首帧 `: connected` 等非 data 帧） */
  raw: string;
}

export async function readSse(res: Response): Promise<SseResult> {
  const raw = await res.text();
  const events: AgentEvent[] = [];

  for (const frame of raw.split("\n\n")) {
    for (const line of frame.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6).trim();
      if (data === "" || data === "[DONE]") continue;
      events.push(JSON.parse(data) as AgentEvent);
    }
  }
  return { events, raw };
}

/** P1：tool_start 与 tool_end 数量相等、id 一一配对、顺序单调 */
export function assertToolPairs(events: AgentEvent[]): void {
  const starts = events.filter((e) => e.type === "tool_start");
  const ends = events.filter((e) => e.type === "tool_end");
  if (starts.length !== ends.length) {
    throw new Error(`tool_start(${starts.length}) 与 tool_end(${ends.length}) 数量不等`);
  }
  const open = new Set<string>();
  for (const e of events) {
    if (e.type === "tool_start") {
      if (open.has(e.id)) throw new Error(`tool_start 重复 id: ${e.id}`);
      open.add(e.id);
    } else if (e.type === "tool_end") {
      if (!open.has(e.id)) throw new Error(`tool_end 无对应 tool_start: ${e.id}`);
      open.delete(e.id);
    }
  }
  if (open.size > 0) throw new Error(`tool_start 未闭合: ${[...open].join(",")}`);
}

/** P2：done 是最后一个事件，且 done.steps === tool_start 数量 */
export function assertDoneLast(events: AgentEvent[]): void {
  const doneIndexes = events.flatMap((e, i) => (e.type === "done" ? [i] : []));
  if (doneIndexes.length !== 1) throw new Error(`done 事件应恰好 1 个，实际 ${doneIndexes.length}`);
  if (doneIndexes[0] !== events.length - 1) throw new Error("done 必须是最后一个事件");
  const done = events[events.length - 1];
  const starts = events.filter((e) => e.type === "tool_start").length;
  if (done.type === "done" && done.steps !== starts) {
    throw new Error(`done.steps(${done.steps}) 与 tool_start 数量(${starts}) 不一致`);
  }
}

/** P3：error 与 done 互斥（出现 error 后不得再有 done，反之亦然） */
export function assertErrorDoneExclusive(events: AgentEvent[]): void {
  const hasError = events.some((e) => e.type === "error");
  const hasDone = events.some((e) => e.type === "done");
  if (hasError && hasDone) throw new Error("error 与 done 同时出现");
}

/** P4：tool_end.ok === false 之后必须还有后续事件（不静默挂死） */
export function assertNoSilentHang(events: AgentEvent[]): void {
  events.forEach((e, i) => {
    if (e.type === "tool_end" && e.ok === false && i === events.length - 1) {
      throw new Error(`tool_end(ok=false, ${e.name}) 之后没有任何后续事件`);
    }
  });
}

/** 一次性跑完 P1~P4 */
export function assertProtocolInvariants(events: AgentEvent[]): void {
  assertToolPairs(events);
  if (events.some((e) => e.type === "done")) assertDoneLast(events);
  assertErrorDoneExclusive(events);
  assertNoSilentHang(events);
}
