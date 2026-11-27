import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronRight, CircleDashed, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { BuildStep } from '@/lib/types';

type AgentProcessProps = {
  steps: BuildStep[];
  /** 本轮是否仍在执行：执行中默认展开，结束自动收起 */
  running?: boolean;
  /** 历史旁白：旧网关把旁白写进正文，命中回声后收进折叠块（展开可见，正文不再重复） */
  narration?: string;
  className?: string;
};

/** 单步状态：durationMs=0 视为未完成（取消后会被置为 1 并标记） */
function stepState(step: BuildStep, running: boolean): 'done' | 'running' | 'failed' | 'pending' {
  if (step.ok === false) return 'failed';
  if (step.durationMs > 0) return 'done';
  return running ? 'running' : 'pending';
}

/**
 * Agent 中间过程折叠块（对话区专用）。
 * 业界做法：过程默认收起成一行摘要，点开才是逐步细节；执行中自动展开，结束自动收起。
 */
export default function AgentProcess({ steps, running = false, narration, className }: AgentProcessProps) {
  const [open, setOpen] = useState(running);
  const listRef = useRef<HTMLOListElement>(null);

  // 跟随执行状态自动展开/收起；用户手动切换后仍以状态变化为准（新一轮开始=展开）
  useEffect(() => {
    setOpen(running);
  }, [running]);

  // 执行过程中始终把最新一步滚到可视区，避免步骤多时停在顶部
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [open, steps.length]);

  if (steps.length === 0) return null;

  const failed = steps.filter((step) => step.ok === false).length;
  const active = [...steps].reverse().find((step) => step.durationMs === 0);
  const label = running
    ? `${steps.length} 步 · 执行中`
    : `${steps.length} 步操作${failed > 0 ? ` · ${failed} 步失败` : ''}`;
  return (
    <div className={cn('overflow-hidden rounded-[10px] border border-border/80 bg-secondary/45', className)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={open ? '收起执行过程' : '展开执行过程'}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-secondary/40"
      >
        {running ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-primary" strokeWidth={2.2} />
        ) : failed > 0 ? (
          <AlertTriangle className="h-3 w-3 shrink-0 text-destructive" strokeWidth={2.2} />
        ) : (
          <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2.6} />
        )}
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
          {label}
          {running && active ? ` · ${active.label}` : ''}
        </span>
        <ChevronRight
          className={cn(
            'h-3 w-3 shrink-0 text-muted-foreground/50 transition-transform duration-200',
            open && 'rotate-90',
          )}
          strokeWidth={2}
        />
      </button>

      {open && (
        <div className="border-t border-border/60">
          <ol ref={listRef} className="max-h-[280px] divide-y divide-border/60 overflow-y-auto">
            {steps.map((step) => {
              const state = stepState(step, running);
              return (
                <li key={step.id} className="flex items-start gap-2 px-2.5 py-1.5">
                  <span className="mt-[3px] flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                    {state === 'done' ? (
                      <Check className="h-2.5 w-2.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2.8} />
                    ) : state === 'failed' ? (
                      <AlertTriangle className="h-2.5 w-2.5 text-destructive" strokeWidth={2.4} />
                    ) : state === 'running' ? (
                      <Loader2 className="h-2.5 w-2.5 animate-spin text-primary" strokeWidth={2.4} />
                    ) : (
                      <CircleDashed className="h-2.5 w-2.5 text-muted-foreground/35" strokeWidth={2} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.1em] text-muted-foreground/70">
                        {step.agent}
                      </span>
                      <span
                        className={cn(
                          'truncate text-[11.5px]',
                          state === 'pending' ? 'text-muted-foreground/50' : 'text-foreground/85',
                        )}
                      >
                        {step.label}
                      </span>
                    </div>
                    {step.note && (
                      <p
                        className="mt-0.5 line-clamp-2 text-[10.5px] leading-relaxed text-muted-foreground/85"
                        title={step.note}
                      >
                        {step.note}
                      </p>
                    )}
                    {/* 有旁白时只在完成后补一行结果预览；无旁白（历史数据）才回退参数预览 */}
                    {step.detail && (!step.note || step.durationMs > 0) && (
                      <p
                        className="mt-0.5 truncate font-mono text-[9.5px] leading-relaxed text-muted-foreground/50"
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
          {/* 历史旁白（旧网关把旁白写进正文）：只在展开时可见，正文区不再重复 */}
          {narration && (
            <p
              className="border-t border-border/60 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-muted-foreground/80"
              title={narration}
            >
              {narration}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
