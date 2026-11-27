/**
 * 轻量结构化日志（《Agent 运行日志输出技术方案》§4.3）。
 *
 * 设计约束：
 * - 零新依赖：只用 node:fs / node:path 与现有 redactSecrets；
 * - 双格式：控制台人类可读（TTY 上色），文件 JSONL（一行一事件，可 grep/jq）；
 * - 单 fd 同步追加：一次 run 只有十几条日志，同步写换来「Ctrl+C 不丢最后一条」
 *   与「Windows 下轮转无需异步关闭句柄」；
 * - 任何 sink 异常只降级一次 log_sink_error，绝不向调用方抛出——日志不能成为故障源。
 *
 * 事件名与字段白名单见方案 §4.2；新增事件先登记再使用。
 */
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import path from "node:path";
import { redactSecrets } from "./redact";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, string | number | boolean | undefined>;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  /** 绑定固定字段（run_id 等），返回共享同一 sink 的子 logger */
  child(bindings: LogFields): Logger;
}

const LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const LEVEL_LABEL: Record<LogLevel, string> = { debug: "DEBUG", info: "INFO ", warn: "WARN ", error: "ERROR" };
const LEVEL_COLOR: Record<LogLevel, string> = { debug: "\x1b[90m", info: "\x1b[36m", warn: "\x1b[33m", error: "\x1b[31m" };

/** 单条日志序列化后的字节上限：超出按字段/整条逐级裁剪 */
const MAX_LINE_BYTES = 4096;
/** 字段级裁剪阈值（字符） */
const FIELD_CLIP_CHARS = 240;

const AGENT_CORE_ROOT = path.resolve(import.meta.dirname, "..", "..");

interface SinkState {
  level: LogLevel;
  /** 控制台格式；文件始终 JSONL */
  format: "pretty" | "json";
  /** 控制台输出开关（AGENT_LOG_CONSOLE=off 时静默，测试与批量脚本用） */
  consoleEnabled: boolean;
  /** null = 关闭文件落盘（AGENT_LOG_FILE=off） */
  filePath: string | null;
  fd: number | null;
  /** 已写过且失败：只报一次，之后静默降级 console */
  failed: boolean;
  bytesWritten: number;
  maxBytes: number;
  keep: number;
}

let sink: SinkState | null = null;

function env(name: string): string | undefined {
  const raw = process.env[name];
  return raw === undefined || raw.trim() === "" ? undefined : raw.trim();
}

function parseLevel(raw: string | undefined): LogLevel {
  const value = (raw ?? "info").toLowerCase();
  return value === "debug" || value === "warn" || value === "error" ? value : "info";
}

function parseNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) return fallback;
  return Math.min(value, max);
}

function isFileOff(raw: string): boolean {
  const value = raw.toLowerCase();
  return value === "off" || value === "0" || value === "false" || value === "none";
}

/** sink 初始化失败时的唯一通道：直接写 stderr，避免递归 logger */
function reportSinkError(message: string): void {
  try {
    process.stderr.write(`[agent-core][logger] ${message}\n`);
  } catch {
    // 连 stderr 都写不了：放弃，但绝不能抛
  }
}

function initSink(): SinkState {
  const consoleRaw = env("AGENT_LOG_CONSOLE");
  const state: SinkState = {
    level: parseLevel(env("AGENT_LOG_LEVEL")),
    format: (env("AGENT_LOG_FORMAT") ?? "pretty").toLowerCase() === "json" ? "json" : "pretty",
    consoleEnabled: !(consoleRaw !== undefined && isFileOff(consoleRaw)),
    filePath: null,
    fd: null,
    failed: false,
    bytesWritten: 0,
    maxBytes: parseNumber(env("AGENT_LOG_MAX_MB"), 10, 0.001, 1024) * 1024 * 1024,
    keep: Math.floor(parseNumber(env("AGENT_LOG_KEEP"), 3, 0, 9)),
  };

  const fileRaw = env("AGENT_LOG_FILE") ?? path.join("logs", "agent-core.log");
  if (isFileOff(fileRaw)) return state;

  state.filePath = path.isAbsolute(fileRaw) ? fileRaw : path.resolve(AGENT_CORE_ROOT, fileRaw);
  try {
    mkdirSync(path.dirname(state.filePath), { recursive: true });
    state.fd = openSync(state.filePath, "a");
  } catch (err) {
    // 目录不可写 / 路径被普通文件占位：降级 console，run 继续
    state.failed = true;
    state.filePath = null;
    reportSinkError(`文件落盘已关闭，降级为控制台输出: ${err instanceof Error ? err.message : String(err)}`);
  }
  return state;
}

function getSink(): SinkState {
  if (sink === null) sink = initSink();
  return sink;
}

/** 仅供测试：关闭句柄并丢弃配置，使下一次调用重新读取 env */
export function resetLoggerForTests(): void {
  if (sink?.fd !== null && sink?.fd !== undefined) {
    try {
      closeSync(sink.fd);
    } catch {
      // 忽略：测试清理尽力而为
    }
  }
  sink = null;
}

/** 供进程退出路径（如 listen_error）显式关闭文件句柄 */
export function shutdownLogs(): void {
  if (sink?.fd !== null && sink?.fd !== undefined) {
    try {
      closeSync(sink.fd);
    } catch {
      // 忽略：退出路径尽力而为
    }
  }
  if (sink) sink.fd = null;
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

/** 本地时间 ISO8601（带偏移），如 2026-11-27T10:32:11.084+08:00 */
function isoLocal(date: Date): string {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const offset = `${sign}${pad(Math.floor(Math.abs(offsetMinutes) / 60))}:${pad(Math.abs(offsetMinutes) % 60)}`;
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}${offset}`
  );
}

function timeOnly(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/** 单行化 + 头尾裁剪；未超限原样返回（与 loop.ts 的截断错误文案策略一致） */
export function clipHeadTail(text: string, max = 600): string {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  return `${text.slice(0, half)}……${text.slice(-half)}`;
}

/** 错误对象 → 固定日志字段（err_name / err_msg / err_stack） */
export function toErrorFields(err: unknown, max = 600): LogFields {
  const error = err instanceof Error ? err : new Error(String(err));
  const fields: LogFields = {
    err_name: error.name || "Error",
    err_msg: clipHeadTail(error.message, max),
  };
  if (process.env.AGENT_LOG_STACK !== "0" && error.stack) {
    const frames = error.stack
      .split("\n")
      .slice(1, 4)
      .map((line) => line.trim())
      .filter(Boolean);
    if (frames.length > 0) fields.err_stack = frames.join(" | ");
  }
  return fields;
}

/** 字段值脱敏 + 丢弃 undefined（顺序即输出顺序：bindings 在前，调用点字段在后） */
function cleanFields(fields: LogFields): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    clean[key] = typeof value === "string" ? redactSecrets(value) : value;
  }
  return clean;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** JSONL 行：超限时先裁字段，再兜底整条收敛（保证每行仍可 JSON.parse） */
function toJsonLine(base: LogFields, clean: Record<string, unknown>): string {
  let line = JSON.stringify({ ...base, ...clean });
  if (byteLength(line) <= MAX_LINE_BYTES) return line;

  const shrunk: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(clean)) {
    shrunk[key] =
      typeof value === "string" && value.length > FIELD_CLIP_CHARS
        ? `${value.slice(0, FIELD_CLIP_CHARS)}…[truncated]`
        : value;
  }
  line = JSON.stringify({ ...base, ...shrunk });
  if (byteLength(line) <= MAX_LINE_BYTES) return line;
  return JSON.stringify({ ...base, truncated: "…[truncated]" });
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  return String(value);
}

function toPrettyLine(date: Date, level: LogLevel, event: string, clean: Record<string, unknown>): string {
  const pairs = Object.entries(clean)
    .map(([key, value]) => `${key}=${formatValue(value)}`)
    .join(" ");
  const text = `${timeOnly(date)} ${LEVEL_LABEL[level]} ${event.padEnd(18)}${pairs ? ` ${pairs}` : ""}`;
  return byteLength(text) > MAX_LINE_BYTES ? `${text.slice(0, MAX_LINE_BYTES - 24)}…[truncated]` : text;
}

function renameIfExists(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch {
    // ENOENT：没有上一份，正常
  }
}

/** 轮转：关闭 → 递补 → 重开。同步执行，Windows 上不存在「打开的文件不能改名」问题 */
function rotate(state: SinkState): void {
  const file = state.filePath;
  if (!file || state.fd === null) return;
  try {
    closeSync(state.fd);
    state.fd = null;
    if (state.keep <= 0) {
      try {
        unlinkSync(file);
      } catch {
        // 不存在
      }
    } else {
      for (let index = state.keep - 1; index >= 1; index -= 1) {
        renameIfExists(`${file}.${index}`, `${file}.${index + 1}`);
      }
      renameIfExists(file, `${file}.1`);
    }
    state.fd = openSync(file, "a");
    state.bytesWritten = 0;
  } catch (err) {
    // 轮转失败：尽量重新打开原文件继续写，不丢后续日志
    try {
      state.fd = openSync(file, "a");
    } catch {
      state.fd = null;
    }
    if (!state.failed) {
      state.failed = true;
      reportSinkError(`日志轮转失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function writeFileLine(state: SinkState, line: string): void {
  if (state.fd === null) return;
  try {
    writeSync(state.fd, `${line}\n`, undefined, "utf8");
    state.bytesWritten += byteLength(line) + 1;
    if (state.bytesWritten > state.maxBytes) rotate(state);
  } catch (err) {
    // 磁盘满 / 句柄被回收：关闭文件 sink，仅提示一次
    try {
      closeSync(state.fd);
    } catch {
      // 忽略
    }
    state.fd = null;
    if (!state.failed) {
      state.failed = true;
      reportSinkError(`日志写入失败，已降级为控制台输出: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function emit(module: string, bindings: LogFields, level: LogLevel, event: string, fields?: LogFields): void {
  const state = getSink();
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[state.level]) return;

  const date = new Date();
  const base: LogFields = { ts: isoLocal(date), level, event, pid: process.pid, module };
  const clean = cleanFields({ ...bindings, ...fields });
  const jsonLine = toJsonLine(base, clean);

  if (state.filePath !== null && state.fd !== null) writeFileLine(state, jsonLine);

  // 显式关闭控制台时静默；但文件 sink 失效时强制打印，避免日志彻底丢失
  const shouldPrint = state.consoleEnabled || (state.filePath !== null && state.fd === null);
  if (!shouldPrint) return;

  const raw = state.format === "json" ? jsonLine : toPrettyLine(date, level, event, clean);
  const colored =
    process.stdout.isTTY === true ? `${LEVEL_COLOR[level]}${raw}\x1b[0m` : raw;
  try {
    process.stdout.write(`${colored}\n`);
  } catch {
    // 控制台写失败（管道已关闭）：不影响业务
  }
}

export function createLogger(options: { module: string; bindings?: LogFields }): Logger {
  const { module } = options;
  const bindings = options.bindings ?? {};

  const make = (bound: LogFields): Logger => ({
    debug: (event, fields) => emit(module, bound, "debug", event, fields),
    info: (event, fields) => emit(module, bound, "info", event, fields),
    warn: (event, fields) => emit(module, bound, "warn", event, fields),
    error: (event, fields) => emit(module, bound, "error", event, fields),
    child: (extra) => make({ ...bound, ...extra }),
  });

  return make(bindings);
}
