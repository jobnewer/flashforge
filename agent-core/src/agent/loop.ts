import { randomUUID } from "node:crypto";
import { stepCountIs, streamText } from "ai";
import { resolveModel } from "../models";
import { buildToolSet } from "../tools";
import { clipHeadTail, createLogger, toErrorFields } from "../util/logger";
import type { AgentContext, AgentEvent, TokenUsage } from "./context";
import { SYSTEM_PROMPT } from "./prompt";

/** 收尾总结轮的 system：所有工具已结束，只补一段结论，不调用工具 */
const CLOSING_SYSTEM_PROMPT = `你是前端开发 Agent 的收尾总结器：本轮所有工具调用已经结束，用户只能看到过程卡片，需要你补一段结论。用 2-3 句中文说明本轮实现了/修改了什么、验证是否通过。不要罗列文件清单、不要贴代码、不要输出标题或列表、不要使用「已完成 N 步操作」这类空话。`;

/** 收尾总结轮的超时：独立于整轮上限，失败也不影响本轮成功收尾 */
const CLOSING_TIMEOUT_MS = 20_000;

/** 收尾总结轮的步骤摘要（只保留工具名 + 短目标 + 成败，不塞完整参数） */
export interface StepDigest {
  name: string;
  target: string;
  ok: boolean;
}

export interface RunAgentOptions {
  /** 用户需求（单轮文本） */
  prompt: string;
  /** 项目根目录（工具边界） */
  appPath: string;
  /** 本轮 run 标识（server 生成用于响应头；缺省自动生成） */
  runId?: string;
  /** 模型 profile：atom-pro（默认）/ atom-flash / atom-reason */
  profileId?: string;
  /** 最大工具步数，默认 12 */
  maxSteps?: number;
  /** 单次模型调用的最大输出 token，默认 8192（防失控烧 token） */
  maxOutputTokens?: number;
  /** 单轮总时长上限，默认 5 分钟 */
  timeoutMs?: number;
  /** 外部取消 */
  abortSignal?: AbortSignal;
  /** 事件出口（SSE / console） */
  emit: (e: AgentEvent) => void;
}

export interface RunAgentResult {
  summary: string;
  toolSteps: number;
  aborted: boolean;
  profileId: string;
  modelName: string;
  /** 模型报告的 token 用量；Mock/部分 provider 不返回时为 undefined */
  usage?: TokenUsage;
}

/** 生成本轮 run 标识（与网关 ActiveRun.run_id 同格式：r_<12hex>） */
export function newRunId(): string {
  return `r_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

/**
 * M1 核心循环：AI SDK streamText + 原生 function calling。
 * 与 dyad 的差异（有意为之）：单 pass、无 retry replay、无 mid-turn compaction，
 * 先验证「模型 → 工具 → 观察 → 继续」主链路，复杂度留给 M2。
 */
export async function runAgent(opts: RunAgentOptions): Promise<RunAgentResult> {
  const runId = opts.runId ?? newRunId();
  const log = createLogger({ module: "loop", bindings: { run_id: runId } });
  const startedAt = performance.now();
  const { model, profileId, modelName, baseURLHost } = resolveModel(opts.profileId);
  const maxSteps = opts.maxSteps ?? 12;
  const maxOutputTokens = opts.maxOutputTokens ?? 8_192;

  log.info("model_resolved", { profile: profileId, model: modelName, base_url_host: baseURLHost });

  const timeoutMs = opts.timeoutMs ?? 5 * 60_000;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const abortSignal = opts.abortSignal
    ? AbortSignal.any([opts.abortSignal, timeoutSignal])
    : timeoutSignal;

  // 统计工具步数：tool_start 即一次工具调用；同时留一份步骤摘要给收尾总结轮
  let toolSteps = 0;
  const stepDigest: StepDigest[] = [];
  const digestIndex = new Map<string, number>();
  const emit = (e: AgentEvent) => {
    if (e.type === "tool_start") {
      toolSteps++;
      digestIndex.set(e.id, stepDigest.length);
      stepDigest.push({ name: e.name, target: digestTarget(e.argsPreview), ok: true });
    } else if (e.type === "tool_end") {
      const index = digestIndex.get(e.id);
      if (index !== undefined) stepDigest[index].ok = e.ok;
    }
    opts.emit(e);
  };

  const ctx: AgentContext = {
    appPath: opts.appPath,
    runId,
    abortSignal,
    emit,
    todos: [],
  };

  let text = "";
  let usage: TokenUsage | undefined;
  let textChars = 0;
  let firstPartLogged = false;
  let modelCallStarted = 0;
  /** 流内错误（error part）是终止性的：记录后不再发 done，保证 error/done 互斥 */
  let streamError: string | undefined;
  /** 取消/超时时 AI SDK 以 abort part 结束迭代（不抛错）：必须补 error 而不是 done */
  let abortedBySignal = false;
  /** 最后一轮模型调用的文字与工具调用数：收尾总结轮据此判断「有没有结论文字」 */
  let lastStepText = "";
  let lastStepToolCalls = 0;

  /** 失败/取消的统一文案：超时与外部取消必须可区分 */
  const describeFailure = (err: unknown): string => {
    const isTimeout = timeoutSignal.aborted && !opts.abortSignal?.aborted;
    const isExternal = opts.abortSignal?.aborted === true;
    if (isExternal) return "运行已被取消";
    if (isTimeout) return `运行超过 ${Math.round(timeoutMs / 1000)} 秒上限，已终止`;
    return `模型调用失败: ${err instanceof Error ? err.message : String(err)}`;
  };

  try {
    modelCallStarted = performance.now();
    log.info("model_call_start", { max_output_tokens: maxOutputTokens, step_limit: maxSteps });

    const result = streamText({
      model,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: opts.prompt }],
      tools: buildToolSet(ctx),
      stopWhen: stepCountIs(maxSteps),
      maxOutputTokens,
      abortSignal,
      // AI SDK 默认 onError 会 console.error 整个错误对象（含 requestBodyValues → 完整 prompt），
      // 既绕过脱敏边界又与我们自己的 run_error 重复；stream 的 error part 仍会正常产出
      onError: () => {},
    });

    for await (const part of result.fullStream) {
      if (!firstPartLogged) {
        firstPartLogged = true;
        log.info("model_first_token", { ttft_ms: Math.round(performance.now() - modelCallStarted) });
      }
      switch (part.type) {
        case "text-delta": {
          // AI SDK v5+ 为 text，v4 为 textDelta；做兼容取值
          const delta =
            (part as { text?: string }).text ??
            (part as { textDelta?: string }).textDelta ??
            "";
          if (delta) {
            text += delta;
            textChars += delta.length;
            emit({ type: "text", text: delta });
          }
          break;
        }
        case "finish": {
          // AI SDK v5+ 为 totalUsage（input/output），旧版为 prompt/completion
          const next = toTokenUsage((part as { totalUsage?: unknown }).totalUsage);
          if (next) usage = next;
          log.info("model_stream_done", {
            tokens_in: usage?.inputTokens,
            tokens_out: usage?.outputTokens,
            tokens_total: usage?.totalTokens,
            text_chars: textChars,
            dur_ms: Math.round(performance.now() - modelCallStarted),
          });
          break;
        }
        case "tool-error": {
          // inputSchema 校验失败、未知工具等错误不会进入 execute，
          // 包装层因此没有发过 tool_start；这里补成对事件，保证前端步骤不悬空
          const p = part as {
            toolCallId?: string;
            toolName?: string;
            input?: unknown;
            error?: unknown;
          };
          const raw = p.error instanceof Error ? p.error.message : String(p.error ?? "未知错误");
          const name = p.toolName ?? "unknown";
          const id = p.toolCallId ?? `tool-error-${toolSteps}`;
          // 原文可能长达数十 KB（截断的 tool-call JSON 会整段回显）：事件流只放摘要，服务端日志留头尾便于定位截断点
          const logged = clipHeadTail(raw, 600);
          log.warn("tool_invalid_args", {
            tool: name,
            err_head_tail: logged,
            args_preview: previewArgs(p.input, 120),
          });
          emit({ type: "tool_start", id, name, argsPreview: previewArgs(p.input) });
          emit({
            type: "tool_end",
            id,
            name,
            ok: false,
            resultPreview: `工具执行失败: ${describeToolCallError(raw)}`,
          });
          break;
        }
        case "abort": {
          abortedBySignal = true;
          break;
        }
        case "error": {
          const err = (part as { error?: unknown }).error;
          streamError = err instanceof Error ? err.message : String(err);
          log.error("run_error", {
            reason: "stream_error",
            err_msg: clipHeadTail(streamError),
            tokens_total: usage?.totalTokens,
            dur_ms: Math.round(performance.now() - modelCallStarted),
          });
          // 失败也带回已累计的 usage：网关按实际消耗记账（技术方案 §4.5.4）
          emit({ type: "error", message: streamError, usage });
          break;
        }
        default:
          // tool-call / tool-result 由 buildToolSet 包装层统一发射，这里忽略
          break;
      }
    }

    // 流已结束，steps 此时可用：取最后一轮的文字与工具调用数（取不到就当没有文字）
    try {
      const finalSteps = await result.steps;
      const last = finalSteps.at(-1);
      lastStepText = (last?.text ?? "").trim();
      lastStepToolCalls = last?.toolCalls?.length ?? 0;
    } catch {
      // 只是总结轮的判断依据，失败不影响主链路
    }
  } catch (err) {
    const reason =
      opts.abortSignal?.aborted === true ? "client_abort" : timeoutSignal.aborted ? "timeout" : "run_throw";
    log.error("run_error", {
      reason,
      ...toErrorFields(err),
      tokens_total: usage?.totalTokens,
      dur_ms: Math.round(performance.now() - startedAt),
    });
    emit({ type: "error", message: describeFailure(err), usage });
    return { summary: "", toolSteps, aborted: true, profileId, modelName, usage };
  }

  if (streamError) {
    // 已发过 error：不再补充 done（P3：error 与 done 互斥），本次 run 视为未正常完成
    return { summary: "", toolSteps, aborted: true, profileId, modelName, usage };
  }

  if (abortedBySignal || abortSignal.aborted) {
    // 取消/超时：流以 abort part 正常结束，这里补 error，绝不能用 done 冒充成功。
    // usage 必须带上：取消不等于"没发生"，网关按实际消耗记账（技术方案 §4.5.4）
    log.warn("run_error", {
      reason: opts.abortSignal?.aborted === true ? "client_abort" : "timeout",
      err_msg: describeFailure(undefined),
      steps: toolSteps,
      tokens_total: usage?.totalTokens,
      dur_ms: Math.round(performance.now() - startedAt),
    });
    emit({ type: "error", message: describeFailure(undefined), usage });
    return { summary: "", toolSteps, aborted: true, profileId, modelName, usage };
  }

  // 收尾总结轮（补结论）：模型跑满步数时最后一轮往往仍在调工具、没有文字，
  // 网关会把本轮正文落成空（或「已完成 N 步操作」），用户只看到过程卡片。
  // 这里补一次不带工具的总结调用，产出的 text 帧在 done 之前发出：
  // 前端实时可见，网关也会把它作为「最后一个工具之后的文字」落库为正文。
  let closing = "";
  try {
    const pendingToolCalls = lastStepToolCalls;
    if (toolSteps > 0 && !abortSignal.aborted && (pendingToolCalls > 0 || lastStepText.length < 8)) {
      const closingStartedAt = performance.now();
      // 必须用 streamText：OpenAI 兼容端点（含本地 mock）只回 SSE，
      // generateText 走非流式 doGenerate 会解析失败（实测 AI_APICallError: Invalid JSON response）。
      const closingStream = streamText({
        model,
        system: CLOSING_SYSTEM_PROMPT,
        prompt: buildClosingPrompt(opts.prompt, stepDigest),
        maxOutputTokens: 300,
        maxRetries: 1,
        abortSignal: AbortSignal.any([abortSignal, AbortSignal.timeout(CLOSING_TIMEOUT_MS)]),
        onError: () => {},
      });
      let closingRaw = "";
      let closingUsage: TokenUsage | undefined;
      for await (const part of closingStream.fullStream) {
        if (part.type === "text-delta") {
          const delta = (part as { text?: string }).text ?? "";
          if (!delta) continue;
          closingRaw += delta;
          // 边收边转发：前端实时可见，网关也会把它当成本轮正文
          emit({ type: "text", text: delta });
        } else if (part.type === "finish") {
          const next = toTokenUsage((part as { totalUsage?: unknown }).totalUsage);
          if (next) closingUsage = next;
        } else if (part.type === "error") {
          throw (part as { error?: unknown }).error ?? new Error("收尾总结流返回错误");
        }
      }
      closing = closingRaw.trim();
      if (closing) {
        text = text ? `${text}\n${closing}` : closing;
        // text_chars 是「本轮发给用户的文字」口径：总结轮的字数必须计入，否则日志看起来仍是空正文
        textChars += closing.length;
        if (closingUsage) usage = addUsage(usage, closingUsage);
      }
      log.info("closing_summary", {
        chars: closing.length,
        last_step_chars: lastStepText.length,
        pending_tool_calls: pendingToolCalls,
        tokens_total: usage?.totalTokens,
        dur_ms: Math.round(performance.now() - closingStartedAt),
      });
    }
  } catch (err) {
    // 总结只是补一段结论：失败不能影响本轮成功收尾
    log.warn("closing_summary_failed", toErrorFields(err));
  }

  const summary = closing || extractSummary(text, toolSteps);
  log.info("run_done", {
    steps: toolSteps,
    tokens_total: usage?.totalTokens,
    summary_len: summary.length,
    text_chars: textChars,
    dur_ms: Math.round(performance.now() - startedAt),
  });
  emit({ type: "done", summary, steps: toolSteps, usage });
  return { summary, toolSteps, aborted: false, profileId, modelName, usage };
}

/** 事件里的参数预览：单行、限长（导出仅供测试） */
export function previewArgs(input: unknown, max = 300): string {
  let raw: string;
  try {
    raw = JSON.stringify(input ?? {});
  } catch {
    raw = String(input);
  }
  const flat = raw.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * tool-error 的目标文案（导出仅供测试）：
 * - 参数 JSON 被截断/非法（模型单次输出超 token 上限）时，给可执行的修复指引，
 *   而不是把几十 KB 的残缺 JSON 原文灌进 SSE / steps_json / 前端；
 * - 其余错误限长 400 字符。
 */
export function describeToolCallError(message: string, max = 400): string {
  if (/JSON parsing failed/i.test(message)) {
    return (
      "工具参数 JSON 不完整——单次输出内容过长，已在流式输出中途被截断成非法 JSON。" +
      "请拆小重写：先 write_file 写第一段（≤8KB），再用 append_file 逐段追加，禁止原样重试。"
    );
  }
  return message.length > max ? `${message.slice(0, max)}…` : message;
}

/** 兼容 AI SDK v5+（input/output）与旧版（prompt/completion）的 usage 字段（导出仅供测试） */
export function toTokenUsage(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, number | undefined>;
  const inputTokens = r.inputTokens ?? r.promptTokens ?? 0;
  const outputTokens = r.outputTokens ?? r.completionTokens ?? 0;
  const totalTokens = r.totalTokens ?? inputTokens + outputTokens;
  if (!inputTokens && !outputTokens && !totalTokens) return undefined;
  return { inputTokens, outputTokens, totalTokens };
}

/** 从 argsPreview（JSON 字符串）提取一个短目标，供总结轮指代文件/命令（导出仅供测试） */
export function digestTarget(argsPreview: string | undefined, max = 80): string {
  if (!argsPreview) return "";
  try {
    const args = JSON.parse(argsPreview) as Record<string, unknown>;
    const target = args.path ?? args.pattern ?? args.command ?? args.query ?? args.keyword;
    return typeof target === "string" ? target.replace(/\s+/g, " ").slice(0, max) : "";
  } catch {
    return "";
  }
}

/** 收尾总结轮的输入：用户需求 + 步骤摘要（不重复整段对话历史，控制成本；导出仅供测试） */
export function buildClosingPrompt(prompt: string, steps: StepDigest[]): string {
  const lines = steps.map(
    (s, i) => `${i + 1}. ${s.name}${s.target ? ` ${s.target}` : ""} ${s.ok ? "成功" : "失败"}`,
  );
  return [
    `用户需求：${prompt.slice(0, 600)}`,
    "",
    `本轮执行了 ${steps.length} 步工具调用：`,
    ...lines.slice(-24),
    "",
    "请用 2-3 句中文向用户总结本轮结果：实现了/修改了什么，验证情况如何。",
    "直接给结论，不要罗列文件清单、不要贴代码、不要输出标题或列表。",
  ].join("\n");
}

/** 叠加两段用量（主循环 + 收尾总结轮），网关按总消耗记账（导出仅供测试） */
export function addUsage(current: TokenUsage | undefined, extra: TokenUsage): TokenUsage {
  if (!current) return extra;
  return {
    inputTokens: current.inputTokens + extra.inputTokens,
    outputTokens: current.outputTokens + extra.outputTokens,
    totalTokens: current.totalTokens + extra.totalTokens,
  };
}

/** 从模型文字输出里抽一句收尾语；纯工具轮（无文字）给默认总结（导出仅供测试） */
export function extractSummary(text: string, toolSteps: number): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const last = lines[lines.length - 1] ?? "";
  if (last.length >= 6) {
    return last.length > 300 ? `${last.slice(0, 300)}…` : last;
  }
  return `已完成 ${toolSteps} 步操作。`;
}
