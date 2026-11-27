import { getAPIBaseURL } from './config';
import type { BuildAgentRole, BuildStep, ProjectFile } from './types';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

/**
 * agent-core 事件协议（技术方案 §4.4，agent-core/src/agent/context.ts 为真源）。
 * tool_start.note 为网关按「工具边界」注入的旁白（加法字段，agent-core 本身不产出）。
 */
export type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_start'; id: string; name: string; argsPreview: string; note?: string }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; resultPreview: string }
  | { type: 'done'; summary: string; steps: number; usage?: TokenUsage }
  /** error 帧可选携带本轮已产生的用量（取消/失败照实记账，技术方案 §4.5.4） */
  | { type: 'error'; message: string; usage?: TokenUsage };

/** 取消专属异常：页面不需要再判断 DOM 层的 AbortError（技术方案 §4.6） */
export class AgentCancelledError extends Error {
  constructor(message = '运行已被取消') {
    super(message);
    this.name = 'AgentCancelledError';
  }
}

export interface CancelAgentResult {
  cancelled: boolean;
  run_id: string | null;
  /** user（已受理）/ idle（无运行中任务）/ finished（刚好已完成） */
  reason: string;
  /** 3s 内是否确认锁释放；idle / finished 分支不返回该字段（§4.4） */
  released?: boolean;
  /** 本轮已实际消耗的用量，用于「已消耗 xx tokens」弱提示；无则 undefined */
  usage?: { totalTokens: number };
}

export interface RunAgentOptions {
  model?: string;
  signal?: AbortSignal;
  onEvent: (event: AgentEvent) => void;
}

/* 工具 → 角色/标签映射：与后端 services/agent.py 保持同一份规则（技术方案 §4.4⑤） */
const TOOL_ROLE: Record<string, BuildAgentRole> = {
  grep: '架构',
  read_file: '架构',
  list_files: '架构',
  write_file: '工程',
  append_file: '工程',
  edit_file: '工程',
  run_command: '测试',
};

const TOOL_LABEL: Record<string, string> = {
  read_file: '读取文件',
  list_files: '浏览目录',
  grep: '搜索代码',
  write_file: '写入文件',
  append_file: '追加文件',
  edit_file: '修改文件',
  run_command: '运行命令',
  update_todos: '更新任务',
};

export function roleForTool(name: string): BuildAgentRole {
  return TOOL_ROLE[name] ?? '工程';
}

export function labelForTool(name: string): string {
  return TOOL_LABEL[name] ?? name;
}

/** tool_start → 进行中的 BuildStep（durationMs=0 表示未完成） */
export function toolStartToStep(event: Extract<AgentEvent, { type: 'tool_start' }>): BuildStep {
  const note = event.note?.trim();
  return {
    id: event.id,
    agent: roleForTool(event.name),
    label: labelForTool(event.name),
    detail: event.argsPreview,
    durationMs: 0,
    ...(note ? { note } : {}),
  };
}

/** tool_end → 更新对应步骤的详情与时长 */
export function applyToolEnd(
  steps: BuildStep[],
  event: Extract<AgentEvent, { type: 'tool_end' }>,
  startedAt: number | undefined,
): BuildStep[] {
  return steps.map((step) => {
    if (step.id !== event.id) return step;
    const durationMs = startedAt ? Math.max(Date.now() - startedAt, 1) : Math.max(step.durationMs, 1);
    const preview = event.resultPreview || '';
    return {
      ...step,
      detail: event.ok ? preview : preview ? `失败：${preview}` : '失败',
      durationMs,
      ok: event.ok,
    };
  });
}

/** 把 HTTP 状态码映射为用户可读文案（导出以便锁定文案契约，不参与运行时分支）。 */
export function errorMessageForStatus(status: number, detail: string): string {
  if (status === 401) return '登录状态已失效，请重新登录';
  if (status === 404) return '项目不存在或不属于当前用户';
  if (status === 409) return detail || '同一项目已有运行中的任务，请稍候';
  if (status === 429) return detail || '请求过于频繁，请稍后重试';
  if (status === 503) return detail || 'Agent 服务未启动，请先运行 agent-core（npm run serve）';
  return detail || `Agent 请求失败（HTTP ${status}）`;
}

/** 解析单个 SSE 帧；注释帧 / 坏 JSON / 非对象一律返回 null（坏帧跳过，不中断整条流）。 */
export function parseSseFrame(frame: string): AgentEvent | null {
  const dataLines = frame
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim());
  if (dataLines.length === 0) return null; // 注释帧（: connected）
  try {
    const payload = JSON.parse(dataLines.join('\n')) as AgentEvent;
    return payload && typeof payload.type === 'string' ? payload : null;
  } catch {
    return null;
  }
}

/** 从缓冲区切出完整帧（以空行分隔），返回帧列表与未完结的残留（等下一个 chunk）。 */
export function splitSseFrames(buffer: string): { frames: string[]; rest: string } {
  const frames: string[] = [];
  let rest = buffer;
  let boundary = rest.indexOf('\n\n');
  while (boundary >= 0) {
    frames.push(rest.slice(0, boundary));
    rest = rest.slice(boundary + 2);
    boundary = rest.indexOf('\n\n');
  }
  return { frames, rest };
}

/** 409 覆盖式重试窗口：400ms 起退避共 6 次，覆盖网关 wait_for(finished, 3.0) 的收尾窗口（§4.6） */
const BUSY_RETRY_DELAYS_MS = [400, 800, 1200, 1600, 2400, 3200];
/** 取消端点超时不阻塞页面：2s 内必返回（§4.4） */
const CANCEL_REQUEST_TIMEOUT_MS = 2000;

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = typeof window !== 'undefined' ? window.localStorage.getItem('token') : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/** 可被 signal 打断的延时；abort 时抛 AgentCancelledError，让取消不必等待退避窗口结束 */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new AgentCancelledError());
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 建立 Agent 事件流（POST /api/v1/agent/run）。
 * 409 表示上一轮 run 还在收尾（网关登记表未释放），按退避窗口自动重试后再报错。
 */
async function postAgentRun(url: string, body: string, signal?: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, { method: 'POST', headers: authHeaders(), body, signal });
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw new AgentCancelledError();
      throw new Error('无法连接后端服务，请确认 uvicorn 已启动');
    }
    if (response.status !== 409 || attempt >= BUSY_RETRY_DELAYS_MS.length) return response;
    try {
      await response.body?.cancel();
    } catch {
      // 释放 409 响应体失败不影响重试
    }
    await delay(BUSY_RETRY_DELAYS_MS[attempt], signal);
  }
}

/**
 * 调用网关 POST /api/v1/agent/run，按 SSE 帧解析事件并回调。
 * 正常返回表示流已读到 EOF（done 或 error 帧已由 onEvent 接收）；
 * HTTP 非 200 或网络异常时抛可读错误；本地 abort 统一归一为 AgentCancelledError。
 */
export async function runAgentStream(
  projectId: string,
  message: string,
  { model = 'atom-pro', signal, onEvent }: RunAgentOptions,
): Promise<void> {
  const response = await postAgentRun(
    `${getAPIBaseURL()}/api/v1/agent/run`,
    JSON.stringify({ project_id: Number(projectId), message, model }),
    signal,
  );

  if (!response.ok || !response.body) {
    let detail = '';
    try {
      const payload = await response.json();
      detail = payload?.detail || payload?.error || '';
    } catch {
      // 非 JSON 响应体时退回状态码文案
    }
    throw new Error(errorMessageForStatus(response.status, detail));
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatch = (frame: string) => {
    const payload = parseSseFrame(frame);
    if (payload) onEvent(payload);
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, rest } = splitSseFrames(buffer);
      buffer = rest;
      for (const frame of frames) dispatch(frame);
    }
    if (buffer.trim()) dispatch(buffer);
  } catch (error) {
    // 本地 abort 时 reader.read() 抛 AbortError：归一为取消异常（§4.6）
    if ((error as Error).name === 'AbortError') throw new AgentCancelledError();
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/**
 * 取消该项目的当前 Agent 运行（POST /api/v1/agent/projects/{id}/cancel）。
 * 2s 超时；失败抛可读错误，由调用方静默降级（本地 abort 已生效）。
 * 返回的 reason 是"完成还是取消"的唯一权威（§4.6）。
 */
export async function cancelAgentRun(projectId: string): Promise<CancelAgentResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), CANCEL_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${getAPIBaseURL()}/api/v1/agent/projects/${projectId}/cancel`, {
      method: 'POST',
      headers: authHeaders(),
      signal: controller.signal,
    });
    if (!response.ok) {
      let detail = '';
      try {
        const payload = await response.json();
        detail = payload?.detail || payload?.error || '';
      } catch {
        // 非 JSON 响应体时退回状态码文案
      }
      throw new Error(errorMessageForStatus(response.status, detail));
    }
    return (await response.json()) as CancelAgentResult;
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw new Error('取消请求超时，请稍后刷新确认');
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * 把多文件产物内联成单页 srcdoc：CSS → <style>、JS → <script>。
 * about:srcdoc 下相对 URL 失效，因此 index.html 的外部引用必须内联（技术方案 §4.6）。
 */
export function buildSrcDoc(files: ProjectFile[]): string {
  const entry = files.find((file) => /(^|\/)index\.html?$/i.test(file.path)) ?? files.find((f) => f.language === 'html');
  if (!entry) return '';

  const byPath = new Map(files.map((file) => [file.path.replace(/^\.?\//, ''), file]));
  const lookup = (raw: string): ProjectFile | undefined => {
    const clean = raw.replace(/^\.?\//, '').split('?')[0].split('#')[0];
    return byPath.get(clean) ?? files.find((file) => file.path.endsWith(`/${clean}`)) ?? files.find((file) => file.path.endsWith(clean));
  };

  let doc = entry.content;
  doc = doc.replace(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi, (match, href: string) => {
    const file = lookup(href);
    return file ? `<style>\n${file.content}\n</style>` : match;
  });
  doc = doc.replace(/<script\b([^>]*?)src=["']([^"']+)["']([^>]*)><\/script>/gi, (match, _pre, src: string) => {
    const file = lookup(src);
    return file ? `<script>\n${file.content}\n</script>` : match;
  });
  return doc;
}
