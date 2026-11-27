/**
 * lib/agent.ts 单元用例（Q-06）。
 *
 * 覆盖三类最易回归的逻辑：
 * 1. 工具映射与步骤状态机（纯函数，与后端 services/agent.py 同源）；
 * 2. SSE 分帧 / 帧解析（跨 chunk、坏帧、注释帧、EOF 残留）；
 * 3. 网络边界（409 退避、abort、状态码文案、取消端点超时）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AgentCancelledError,
  applyToolEnd,
  buildSrcDoc,
  cancelAgentRun,
  errorMessageForStatus,
  labelForTool,
  parseSseFrame,
  roleForTool,
  runAgentStream,
  splitSseFrames,
  toolStartToStep,
  type AgentEvent,
} from './agent';
import type { BuildStep, ProjectFile } from './types';

const originalFetch = globalThis.fetch;

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 工具映射与步骤状态机
// ---------------------------------------------------------------------------

describe('tool mapping', () => {
  it.each([
    ['grep', '架构'],
    ['read_file', '架构'],
    ['list_files', '架构'],
    ['write_file', '工程'],
    ['append_file', '工程'],
    ['edit_file', '工程'],
    ['run_command', '测试'],
    ['unknown_tool', '工程'],
  ])('roleForTool(%s) = %s', (tool, expected) => {
    expect(roleForTool(tool)).toBe(expected);
  });

  it.each([
    ['read_file', '读取文件'],
    ['list_files', '浏览目录'],
    ['grep', '搜索代码'],
    ['write_file', '写入文件'],
    ['append_file', '追加文件'],
    ['edit_file', '修改文件'],
    ['run_command', '运行命令'],
    ['update_todos', '更新任务'],
    ['unknown_tool', 'unknown_tool'],
  ])('labelForTool(%s) = %s', (tool, expected) => {
    expect(labelForTool(tool)).toBe(expected);
  });
});

describe('toolStartToStep / applyToolEnd', () => {
  it('tool_start 生成进行中步骤，durationMs 为 0', () => {
    const step = toolStartToStep({
      type: 'tool_start',
      id: 't1',
      name: 'write_file',
      argsPreview: 'index.html',
      note: '  先写入口页  ',
    });
    expect(step).toEqual({
      id: 't1',
      agent: '工程',
      label: '写入文件',
      detail: 'index.html',
      durationMs: 0,
      note: '先写入口页',
    });
  });

  it('空旁白不写入 note 字段', () => {
    const step = toolStartToStep({
      type: 'tool_start',
      id: 't1',
      name: 'grep',
      argsPreview: 'TODO',
      note: '   ',
    });
    expect('note' in step).toBe(false);
  });

  it('tool_end 成功时把预览写进 detail 并记录时长', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);

    const steps: BuildStep[] = [
      { id: 't1', agent: '工程', label: '写入文件', detail: 'index.html', durationMs: 0 },
    ];
    const updated = applyToolEnd(
      steps,
      { type: 'tool_end', id: 't1', name: 'write_file', ok: true, resultPreview: '已写入 2 个文件' },
      400,
    );

    expect(updated[0]).toMatchObject({
      detail: '已写入 2 个文件',
      durationMs: 600,
      ok: true,
    });
  });

  it('失败且无预览时 detail 为「失败」', () => {
    const steps: BuildStep[] = [
      { id: 't1', agent: '工程', label: '写入文件', detail: 'index.html', durationMs: 0 },
    ];
    const updated = applyToolEnd(
      steps,
      { type: 'tool_end', id: 't1', name: 'write_file', ok: false, resultPreview: '' },
      undefined,
    );
    expect(updated[0].detail).toBe('失败');
    expect(updated[0].ok).toBe(false);
    expect(updated[0].durationMs).toBeGreaterThanOrEqual(1);
  });

  it('失败且有预览时 detail 带「失败：」前缀', () => {
    const steps: BuildStep[] = [
      { id: 't1', agent: '工程', label: '写入文件', detail: 'index.html', durationMs: 0 },
    ];
    const updated = applyToolEnd(
      steps,
      { type: 'tool_end', id: 't1', name: 'write_file', ok: false, resultPreview: '磁盘只读' },
      undefined,
    );
    expect(updated[0].detail).toBe('失败：磁盘只读');
  });

  it('id 不匹配的步骤保持不变', () => {
    const steps: BuildStep[] = [
      { id: 't1', agent: '工程', label: '写入文件', detail: 'a.html', durationMs: 5, ok: true },
    ];
    const updated = applyToolEnd(
      steps,
      { type: 'tool_end', id: 't2', name: 'write_file', ok: false, resultPreview: 'x' },
      undefined,
    );
    expect(updated[0]).toEqual(steps[0]);
  });
});

// ---------------------------------------------------------------------------
// 状态码文案
// ---------------------------------------------------------------------------

describe('errorMessageForStatus', () => {
  it.each([
    [401, '', '登录状态已失效，请重新登录'],
    [404, '', '项目不存在或不属于当前用户'],
    [409, '', '同一项目已有运行中的任务，请稍候'],
    [429, '', '请求过于频繁，请稍后重试'],
    [503, '', 'Agent 服务未启动，请先运行 agent-core（npm run serve）'],
    [500, '', 'Agent 请求失败（HTTP 500）'],
  ])('status %s 映射固定文案', (status, detail, expected) => {
    expect(errorMessageForStatus(status, detail)).toBe(expected);
  });

  it('409/429/503 优先使用后端 detail', () => {
    expect(errorMessageForStatus(409, '上游忙')).toBe('上游忙');
    expect(errorMessageForStatus(429, '慢点')).toBe('慢点');
    expect(errorMessageForStatus(503, '未启动')).toBe('未启动');
  });

  it('401/404 不泄露后端 detail', () => {
    expect(errorMessageForStatus(401, 'token expired')).toBe('登录状态已失效，请重新登录');
    expect(errorMessageForStatus(404, 'project 42')).toBe('项目不存在或不属于当前用户');
  });
});

// ---------------------------------------------------------------------------
// buildSrcDoc
// ---------------------------------------------------------------------------

const entryHtml = [
  '<!doctype html><html><head>',
  '<link rel="stylesheet" href="./style.css">',
  '<link rel="stylesheet" href="missing.css">',
  '</head><body>',
  '<script src="app.js?v=3"></script>',
  '<script src="./vendor/lib.js#x"></script>',
  '</body></html>',
].join('\n');

const srcDocFiles: ProjectFile[] = [
  { path: 'index.html', language: 'html', content: entryHtml },
  { path: 'style.css', language: 'css', content: 'body { color: red; }' },
  { path: 'app.js', language: 'js', content: 'console.log("app");' },
  { path: 'vendor/lib.js', language: 'js', content: 'console.log("lib");' },
];

describe('buildSrcDoc', () => {
  it('把 link 内联为 style、script 内联为 script', () => {
    const doc = buildSrcDoc(srcDocFiles);
    expect(doc).toContain('<style>\nbody { color: red; }\n</style>');
    expect(doc).toContain('<script>\nconsole.log("app");\n</script>');
    expect(doc).toContain('<script>\nconsole.log("lib");\n</script>');
    expect(doc).not.toContain('href="./style.css"');
    expect(doc).not.toContain('src="app.js?v=3"');
  });

  it('缺失的引用保留原标签', () => {
    const doc = buildSrcDoc(srcDocFiles);
    expect(doc).toContain('<link rel="stylesheet" href="missing.css">');
  });

  it('没有 index.html 时退回第一个 html 文件', () => {
    const doc = buildSrcDoc([{ path: 'page.html', language: 'html', content: '<h1>hi</h1>' }]);
    expect(doc).toBe('<h1>hi</h1>');
  });

  it('既无 index.html 也无 html 文件时返回空串', () => {
    expect(buildSrcDoc([{ path: 'a.css', language: 'css', content: 'x' }])).toBe('');
  });
});

// ---------------------------------------------------------------------------
// SSE 帧解析 / 分帧
// ---------------------------------------------------------------------------

describe('parseSseFrame / splitSseFrames', () => {
  it('解析 data 行', () => {
    expect(parseSseFrame('data: {"type":"text","text":"hi"}')).toEqual({ type: 'text', text: 'hi' });
  });

  it('注释帧返回 null', () => {
    expect(parseSseFrame(': connected')).toBeNull();
    expect(parseSseFrame('event: ping')).toBeNull();
  });

  it('坏 JSON 与非对象返回 null', () => {
    expect(parseSseFrame('data: {broken')).toBeNull();
    expect(parseSseFrame('data: [1,2]')).toBeNull();
    expect(parseSseFrame('data: "text"')).toBeNull();
    expect(parseSseFrame('data: {"text":"no-type"}')).toBeNull();
  });

  it('多 data 行按 SSE 规范合并', () => {
    expect(parseSseFrame('data: {"type":\ndata: "done"}')).toEqual({ type: 'done' });
  });

  it('单 chunk 多帧全部切出', () => {
    const { frames, rest } = splitSseFrames('a\n\nb\n\nc\n\n');
    expect(frames).toEqual(['a', 'b', 'c']);
    expect(rest).toBe('');
  });

  it('未闭合的尾帧留在 rest', () => {
    const { frames, rest } = splitSseFrames('a\n\npartial');
    expect(frames).toEqual(['a']);
    expect(rest).toBe('partial');
  });
});

// ---------------------------------------------------------------------------
// runAgentStream（网络边界）
// ---------------------------------------------------------------------------

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

function jsonResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('runAgentStream', () => {
  it('跨 chunk 切帧并按顺序回调事件', async () => {
    globalThis.fetch = vi.fn(async () =>
      sseResponse([
        'data: {"type":"text","text":"你"}\n\ndata: {"type":"tool_start","id":"t1","name":"write_file","argsPreview":"index.html"}\n\ndata: {"ty',
        'pe":"tool_end","id":"t1","name":"write_file","ok":true,"resultPreview":"ok"}\n\ndata: {"type":"done","summary":"完成","steps":1}\n\n',
      ]),
    ) as unknown as typeof fetch;

    const events: AgentEvent[] = [];
    await runAgentStream('7', '做一个页面', { onEvent: (event) => events.push(event) });

    expect(events.map((event) => event.type)).toEqual(['text', 'tool_start', 'tool_end', 'done']);
    expect(events[3]).toEqual({ type: 'done', summary: '完成', steps: 1 });
  });

  it('注释帧与坏帧被跳过，不中断整条流', async () => {
    globalThis.fetch = vi.fn(async () =>
      sseResponse([': connected\n\ndata: {broken\n\ndata: {"type":"text","text":"ok"}\n\n']),
    ) as unknown as typeof fetch;

    const events: AgentEvent[] = [];
    await runAgentStream('7', 'hi', { onEvent: (event) => events.push(event) });

    expect(events).toEqual([{ type: 'text', text: 'ok' }]);
  });

  it('EOF 处没有空行分隔的残留帧也会被派发', async () => {
    globalThis.fetch = vi.fn(async () =>
      sseResponse(['data: {"type":"done","summary":"结束","steps":0}']),
    ) as unknown as typeof fetch;

    const events: AgentEvent[] = [];
    await runAgentStream('7', 'hi', { onEvent: (event) => events.push(event) });

    expect(events).toEqual([{ type: 'done', summary: '结束', steps: 0 }]);
  });

  it('404 抛固定文案而不是后端 detail', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ detail: 'project 42' }, 404)) as unknown as typeof fetch;

    await expect(runAgentStream('7', 'hi', { onEvent: () => {} })).rejects.toThrow(
      '项目不存在或不属于当前用户',
    );
  });

  it('409 按退避窗口重试，之后成功', async () => {
    vi.useFakeTimers();
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      if (calls <= 2) return new Response('busy', { status: 409 });
      return sseResponse(['data: {"type":"done","summary":"ok","steps":0}\n\n']);
    }) as unknown as typeof fetch;

    const events: AgentEvent[] = [];
    const promise = runAgentStream('7', 'hi', { onEvent: (event) => events.push(event) });
    await vi.advanceTimersByTimeAsync(2_000);
    await promise;

    expect(calls).toBe(3);
    expect(events).toEqual([{ type: 'done', summary: 'ok', steps: 0 }]);
  });

  it('连续 409 超过重试次数后抛忙文案', async () => {
    vi.useFakeTimers();
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return new Response('busy', { status: 409 });
    }) as unknown as typeof fetch;

    const promise = runAgentStream('7', 'hi', { onEvent: () => {} });
    const assertion = expect(promise).rejects.toThrow('同一项目已有运行中的任务，请稍候');
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;
    expect(calls).toBe(7); // 首次 + 6 次退避
  });

  it('abort 立即中断退避等待', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn(async () => new Response('busy', { status: 409 })) as unknown as typeof fetch;
    const controller = new AbortController();

    const promise = runAgentStream('7', 'hi', {
      signal: controller.signal,
      onEvent: () => {},
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();

    await expect(promise).rejects.toBeInstanceOf(AgentCancelledError);
  });

  it('网络异常给出可操作的文案', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;

    await expect(runAgentStream('7', 'hi', { onEvent: () => {} })).rejects.toThrow(
      '无法连接后端服务，请确认 uvicorn 已启动',
    );
  });
});

// ---------------------------------------------------------------------------
// cancelAgentRun
// ---------------------------------------------------------------------------

describe('cancelAgentRun', () => {
  it('解析权威 reason', async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResponse({ cancelled: true, run_id: 'r1', reason: 'user', released: true }, 200),
    ) as unknown as typeof fetch;

    await expect(cancelAgentRun('7')).resolves.toMatchObject({ reason: 'user', released: true });
  });

  it('非 200 映射为可读错误', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ detail: '运行不属于当前用户' }, 403)) as unknown as typeof fetch;

    await expect(cancelAgentRun('7')).rejects.toThrow('运行不属于当前用户');
  });

  it('2s 超时给出重试提示', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
        }),
    ) as unknown as typeof fetch;

    const promise = cancelAgentRun('7');
    const assertion = expect(promise).rejects.toThrow('取消请求超时，请稍后刷新确认');
    await vi.advanceTimersByTimeAsync(2_000);
    await assertion;
  });
});
