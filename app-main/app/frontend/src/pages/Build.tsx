import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, ChevronRight, CircleDashed, Loader2, RotateCcw, X } from 'lucide-react';
import { toast } from 'sonner';
import AgentMarkdown from '@/components/chat/AgentMarkdown';
import AppShell from '@/components/layout/AppShell';
import AppPreview from '@/components/previews/AppPreview';
import { applyToolEnd, buildSrcDoc, cancelAgentRun, runAgentStream, toolStartToStep } from '@/lib/agent';
import { buildSteps, createBlankProject, createProject, inferAccent, inferKind } from '@/lib/generator';
import { createTemplateProject } from '@/lib/templateFiles';
import { useProjectStore } from '@/hooks/useProjectStore';
import { useStreamText } from '@/hooks/useStreamText';
import { KIND_LABEL, MODELS, TEMPLATES, type BuildStep, type Project } from '@/lib/types';
import { cn } from '@/lib/utils';

type Phase = 'planning' | 'building' | 'preview' | 'done';

export default function Build() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const prompt = params.get('prompt') ?? '';
  /** 旧链接可能携带已下线的 model 参数，非法时回退默认模型 */
  const model = MODELS.find((item) => item.id === params.get('model'))?.id ?? 'atom-pro';
  /** 从模板创建：模板自带文件，项目启动时即拥有真实可运行的初始产物 */
  const template = TEMPLATES.find((item) => item.id === params.get('template')) ?? undefined;

  const [stepIndex, setStepIndex] = useState(-1);
  const [phase, setPhase] = useState<Phase>('planning');
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState('');
  /** 登录分支：步骤完全由真实 tool_start / tool_end 事件驱动 */
  const [liveSteps, setLiveSteps] = useState<BuildStep[]>([]);
  /** 本轮模型输出的正文增量（与过程分开：过程可折叠，正文是结论），按 80ms 窗口节流刷新 */
  const {
    text: liveText,
    reset: resetLiveText,
    append: appendLiveText,
    take: takeLiveText,
  } = useStreamText();
  /** 过程面板展开态：执行中自动展开，完成后自动收起 */
  const [stepsOpen, setStepsOpen] = useState(true);
  /** 本轮已被取消：步骤停表 + 文案收敛，不进入错误态（§4.6 Build 改造点） */
  const [runCancelled, setRunCancelled] = useState(false);
  const startedAtRef = useRef<Record<string, number>>({});
  const abortRef = useRef<AbortController | null>(null);

  const kind = useMemo(() => template?.kind ?? inferKind(prompt), [template, prompt]);
  const accent = useMemo(() => template?.accent ?? inferAccent(prompt, kind), [template, prompt, kind]);
  const mockSteps = useMemo(() => buildSteps(kind, model), [kind, model]);
  /** 模板分支的落地步骤：模板自带产物，无需 Agent，只展示加载与落库过程 */
  const templateSteps = useMemo<BuildStep[]>(
    () =>
      template
        ? [
            { id: 'tpl-load', agent: '工程', label: '加载模板', detail: `读取「${template.name}」的初始文件`, durationMs: 1 },
            { id: 'tpl-write', agent: '工程', label: '写入文件', detail: 'index.html / style.css / app.js 已就绪', durationMs: 1 },
            { id: 'tpl-version', agent: '工程', label: '建立初始版本', detail: '保存草稿并创建 v1 快照', durationMs: 1 },
          ]
        : [],
    [template],
  );
  const speed = MODELS.find((item) => item.id === model)?.speed ?? 1;
  const { store, ready, signedIn } = useProjectStore();
  /** 真实产物（登录分支）按 srcdoc 渲染；访客分支为空时退回演示组件 */
  const srcDoc = useMemo(() => buildSrcDoc(project?.files ?? []), [project?.files]);

  /** 取消后把进行中的步骤停表并标注「已取消」，避免列表一直转圈（§4.6） */
  function markPendingStepsCancelled() {
    setLiveSteps((prev) =>
      prev.map((step) =>
        step.durationMs === 0 ? { ...step, detail: '已取消', durationMs: 1 } : step,
      ),
    );
  }

  /** 构建页统一停止逻辑：本地 abort 立即生效，取消端点并行确认，失败静默（§4.6） */
  function stopRun() {
    setRunCancelled(true);
    markPendingStepsCancelled();
    abortRef.current?.abort();
    const projectId = project?.id;
    if (projectId) void cancelAgentRun(projectId).catch(() => undefined);
  }

  // 访客分支：沿用本地模拟步骤（generator.ts），不受真实 Agent 影响
  useEffect(() => {
    if (!ready || signedIn) return;
    if (!prompt) {
      setError('缺少提示词，请返回工作台重新描述你的需求。');
      return;
    }

    let cancelled = false;
    const timers: number[] = [];
    let elapsed = 420;

    mockSteps.forEach((step, index) => {
      timers.push(
        window.setTimeout(() => {
          setStepIndex(index);
          setPhase(index === mockSteps.length - 1 ? 'building' : 'planning');
        }, elapsed),
      );
      elapsed += Math.round(step.durationMs / 2.2);
    });

    timers.push(
      window.setTimeout(() => {
        store
          .save(template ? createTemplateProject(template, model) : createProject(prompt, model))
          .then((saved) => {
            if (cancelled) return;
            setProject(saved);
            setStepIndex(mockSteps.length);
            setPhase('preview');
            timers.push(window.setTimeout(() => setPhase('done'), 700));
          })
          .catch((saveError: Error) => {
            if (!cancelled) setError(`保存项目失败：${saveError.message}`);
          });
      }, elapsed + 380),
    );

    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [ready, signedIn, prompt, model, mockSteps, store, template]);

  // 登录分支：模板直接落库完成（不调 Agent）；普通需求建空项目拿服务端 id → 真实 Agent SSE → done 后重取项目
  useEffect(() => {
    if (!ready || !signedIn) return;
    if (!prompt) {
      setError('缺少提示词，请返回工作台重新描述你的需求。');
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    abortRef.current = controller;

    const run = async () => {
      setError('');
      setLiveSteps([]);
      resetLiveText();
      setStepsOpen(true);
      startedAtRef.current = {};
      setPhase('planning');

      // 模板自带完整可运行产物：直接保存即完成，不调用 Agent（省 token，也避免生成覆盖模板文件）。
      // 工作区无需预建——下一轮 Agent run 时后端会用草稿快照重建（历史版本技术方案 §8.6 方案 B）。
      if (template) {
        const saved = await store.save(createTemplateProject(template, model));
        if (cancelled) return;
        setProject(saved);
        setPhase('done');
        return;
      }

      const saved = await store.save(createBlankProject(prompt, model));
      if (cancelled) return;
      setProject(saved);
      setPhase('building');

      let failure = '';
      await runAgentStream(saved.id, prompt, {
        model,
        signal: controller.signal,
        onEvent: (event) => {
          if (cancelled) return;
          if (event.type === 'tool_start') {
            startedAtRef.current[event.id] = Date.now();
            setPhase('building');
            const step = toolStartToStep(event);
            // 旁白归属：网关随 tool_start 注入 note；旧网关缺失时用本地缓冲兜底（D2）
            const pending = takeLiveText().trim();
            setLiveSteps((prev) => [...prev, step.note || !pending ? step : { ...step, note: pending }]);
          } else if (event.type === 'tool_end') {
            const startedAt = startedAtRef.current[event.id];
            setLiveSteps((prev) => applyToolEnd(prev, event, startedAt));
          } else if (event.type === 'text') {
            appendLiveText(event.text);
          } else if (event.type === 'done') {
            setPhase('preview');
          } else if (event.type === 'error') {
            // 取消帧：本页点停止或多标签取消，都按静默收敛处理（§3.4）
            if (event.message === '运行已被取消') {
              setRunCancelled(true);
              markPendingStepsCancelled();
            } else {
              failure = event.message;
            }
          }
        },
      });
      if (cancelled) return;
      if (failure) {
        setError(`Agent 执行失败：${failure}`);
        return;
      }

      const fresh = await store.get(saved.id);
      if (cancelled) return;
      if (fresh) setProject(fresh);
      setPhase('done');
    };

    void run().catch((runError: Error) => {
      if (cancelled) return;
      // 本地 abort 统一归一为 AgentCancelledError：静默停表，不进入错误态
      if (runError.name === 'AgentCancelledError' || runError.name === 'AbortError') {
        setRunCancelled(true);
        markPendingStepsCancelled();
        return;
      }
      setError(runError.message);
    });

    return () => {
      cancelled = true;
      controller.abort();
      if (abortRef.current === controller) abortRef.current = null;
    };
  }, [ready, signedIn, prompt, model, store, template, resetLiveText, appendLiveText, takeLiveText]);

  const steps = signedIn ? (template ? templateSteps : liveSteps) : mockSteps;
  const isComplete = phase === 'preview' || phase === 'done';
  const completedCount = steps.filter((step) => step.durationMs > 0).length;
  const progress = signedIn
    ? isComplete
      ? 100
      : Math.min(92, Math.round((completedCount / Math.max(steps.length + 1, 4)) * 100))
    : steps.length === 0
      ? 0
      : Math.min(100, Math.round((Math.max(stepIndex, 0) / steps.length) * 100));
  const activeStep = signedIn
    ? ([...steps].reverse().find((step) => step.durationMs === 0) ?? steps[steps.length - 1])
    : steps[Math.min(stepIndex, steps.length - 1)];
  /** 完成即收起过程：先看结果，需要复盘再展开——和对话页的过程折叠保持同一套交互 */
  useEffect(() => {
    if (isComplete) setStepsOpen(false);
  }, [isComplete]);

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[880px] px-5 pb-16 pt-5 sm:px-8 lg:pt-7">
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-muted-foreground/70">
            {runCancelled ? 'build cancelled' : isComplete ? 'build complete' : 'build in progress'}
          </span>
          <button
            type="button"
            onClick={() => {
              // 统一停止逻辑：未完成时先停（abort + 取消端点并行），再返回工作台（§4.6）
              if (!isComplete && !runCancelled) {
                stopRun();
                toast.message('已取消构建，已生成的内容不会保存');
              }
              navigate('/');
            }}
            aria-label={isComplete ? '返回工作台' : '停止并返回工作台'}
            title={isComplete ? '返回工作台' : '停止并返回工作台'}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {error ? (
          <div className="mt-8 rounded-[14px] border border-destructive/30 bg-destructive/[0.06] px-5 py-4">
            <p className="text-[13px] text-destructive">{error}</p>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="mt-3 flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-[12px] transition-colors hover:bg-secondary"
            >
              <RotateCcw className="h-3.5 w-3.5" /> 返回工作台
            </button>
          </div>
        ) : (
          <>
            <div className="mt-4 rounded-[14px] border border-border bg-card px-4 py-3">
              <p className="label-xs">需求</p>
              <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-foreground/90">
                {prompt}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5">
                <span className="rounded border border-border bg-secondary/60 px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                  {KIND_LABEL[kind]}
                </span>
                <span className="rounded border border-border bg-secondary/60 px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                  {MODELS.find((item) => item.id === model)?.name}
                </span>
                <span className="ml-auto font-mono text-[9.5px] text-muted-foreground/60">
                  {isComplete
                    ? '已完成'
                    : signedIn
                      ? `${steps.length} 步操作`
                      : `~${Math.ceil((steps.length * 1900 * speed) / 1000)}s`}
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-center gap-3">
              <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300 ease-workbench"
                  style={{ width: `${isComplete ? 100 : progress}%` }}
                />
              </div>
              <span className="w-9 shrink-0 text-right font-mono text-[10.5px] text-muted-foreground">
                {isComplete ? 100 : progress}%
              </span>
            </div>

            <div className="mt-5 overflow-hidden rounded-[14px] border border-border bg-card">
              {/* 过程总是一行摘要：执行中展开给实时反馈，完成后收起把版面留给结果 */}
              <button
                type="button"
                onClick={() => setStepsOpen((value) => !value)}
                aria-expanded={stepsOpen}
                aria-label={stepsOpen ? '收起运行过程' : '展开运行过程'}
                className="flex w-full items-center gap-2 px-4 py-2.5 text-left transition-colors hover:bg-secondary/40"
              >
                {isComplete ? (
                  <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2.6} />
                ) : (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-primary" strokeWidth={2.2} />
                )}
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/75">
                  {isComplete ? '运行过程' : '执行中'}
                </span>
                <span className="truncate font-mono text-[10px] text-muted-foreground/60">
                  {steps.length} 步
                </span>
                <ChevronRight
                  className={cn(
                    'ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-200',
                    stepsOpen && 'rotate-90',
                  )}
                  strokeWidth={2}
                />
              </button>

              {stepsOpen && (
                <ol className="divide-y divide-border/70 border-t border-border/70">
                  {steps.map((step, index) => {
                    const state =
                      step.ok === false
                        ? 'failed'
                        : signedIn
                          ? step.durationMs > 0 || isComplete
                            ? 'done'
                            : 'running'
                          : index < stepIndex || isComplete
                            ? 'done'
                            : index === Math.max(stepIndex, 0) && !isComplete
                              ? 'running'
                              : 'pending';
                    return (
                      <li key={step.id} className="flex items-start gap-3 px-4 py-3">
                        <div className="mt-[1px] flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border/80 bg-secondary/50">
                          {state === 'done' ? (
                            <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" strokeWidth={2.6} />
                          ) : state === 'failed' ? (
                            <X className="h-3 w-3 text-destructive" strokeWidth={2.4} />
                          ) : state === 'running' ? (
                            <Loader2 className="h-3 w-3 animate-spin text-primary" strokeWidth={2.4} />
                          ) : (
                            <CircleDashed className="h-3 w-3 text-muted-foreground/35" strokeWidth={2} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                'font-mono text-[9.5px] uppercase tracking-[0.1em]',
                                state === 'running'
                                  ? 'text-primary'
                                  : state === 'failed'
                                    ? 'text-destructive/80'
                                    : state === 'done'
                                      ? 'text-muted-foreground'
                                      : 'text-muted-foreground/45',
                              )}
                            >
                              {step.agent}
                            </span>
                            <span className="text-[12.5px] font-medium text-foreground/90">
                              {step.label}
                            </span>
                          </div>
                          {/* 旁白优先（网关按工具边界归属）；有旁白时结果预览降为辅助行 */}
                          {step.note && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground/85">
                              {step.note}
                            </p>
                          )}
                          {step.detail && (!step.note || step.durationMs > 0) && (
                            <p
                              className={cn(
                                'mt-0.5 truncate font-mono text-[10.5px] leading-relaxed',
                                state === 'pending' ? 'text-muted-foreground/40' : 'text-muted-foreground/60',
                              )}
                              title={step.detail}
                            >
                              {step.detail}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {liveText && (
              <div className="mt-4 rounded-[14px] border border-border bg-card px-4 py-3">
                <p className="label-xs">Agent 输出</p>
                <div className="mt-2 max-h-[260px] overflow-y-auto pr-1">
                  <AgentMarkdown text={liveText} />
                  {!isComplete && (
                    <span className="ml-0.5 inline-block h-[10px] w-[2px] translate-y-[1px] animate-pulse bg-primary/60 align-middle" />
                  )}
                </div>
              </div>
            )}

            {isComplete && project ? (
              <div className="mt-5 rounded-[14px] border border-primary/25 bg-primary/[0.04] p-4">
                <div className="flex items-start gap-3">
                  <div className="relative hidden h-[104px] w-[168px] shrink-0 overflow-hidden rounded-md border border-border bg-canvas sm:block">
                    <div className="pointer-events-none absolute left-1/2 top-1/2 h-[320px] w-[520px] -translate-x-1/2 -translate-y-1/2 scale-[0.32]">
                      <div className="h-[320px] w-[520px] overflow-hidden">
                        {srcDoc ? (
                          <iframe
                            title={project.name}
                            srcDoc={srcDoc}
                            sandbox="allow-scripts"
                            className="h-full w-full border-0 bg-white"
                          />
                        ) : (
                          <AppPreview
                            kind={project.kind}
                            name={project.name}
                            accent={project.accent}
                            compact
                          />
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-emerald-600 dark:text-emerald-400/90">
                        ready
                      </span>
                    </div>
                    <p className="mt-1 truncate text-[14px] font-semibold tracking-tight">
                      {project.name}
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                      {project.files.length} 个文件
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/project/${project.id}`)}
                        className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[12px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                      >
                        打开工作区
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.2} />
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('/')}
                        className="rounded-md border border-border px-3 py-1.5 text-[12px] transition-colors hover:bg-secondary"
                      >
                        继续新建
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-4 flex items-center gap-1.5 text-[11.5px] text-muted-foreground/70">
                {runCancelled ? (
                  '已取消构建，已生成的内容不会保存'
                ) : (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {activeStep
                      ? `${activeStep.agent}智能体正在${activeStep.label}`
                      : signedIn
                        ? '正在创建项目并连接 Agent…'
                        : '正在初始化构建环境'}
                  </>
                )}
              </p>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}