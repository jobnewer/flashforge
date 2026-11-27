import { useEffect, useRef, useState } from 'react';
import { ArrowUp, CornerDownLeft, Paperclip } from 'lucide-react';
import { MODELS, type ModelId } from '@/lib/types';
import { cn } from '@/lib/utils';

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (prompt: string) => void;
  model: ModelId;
  onModelChange: (model: ModelId) => void;
  autoFocus?: boolean;
  placeholder?: string;
  compact?: boolean;
}

const EXAMPLES = [
  '做一个团队 OKR 追踪看板',
  '做一个手冲咖啡订阅小店',
  '做一个番茄钟专注应用',
];

export default function Composer({
  value,
  onChange,
  onSubmit,
  model,
  onModelChange,
  autoFocus = false,
  placeholder = '描述你想构建的应用，例如：做一个带趋势图和渠道拆分的营收分析看板…',
  compact = false,
}: Props) {
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState('');
  const [modelOpen, setModelOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const selected = MODELS.find((item) => item.id === model) ?? MODELS[0];

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, compact ? 132 : 180)}px`;
  }, [value, compact]);

  useEffect(() => {
    if (!modelOpen) return;
    const close = () => setModelOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [modelOpen]);

  function submit() {
    const trimmed = value.trim();
    if (trimmed.length < 4) {
      setError('至少输入 4 个字符，说明你想构建什么。');
      textareaRef.current?.focus();
      return;
    }
    setError('');
    onSubmit(trimmed);
  }

  return (
    <div>
      <div
        className={cn(
          'rounded-[18px] border bg-surface transition-all duration-200 ease-workbench',
          focused || value.length > 0
            ? 'border-primary/45 shadow-[0_0_0_1px_rgba(240,180,41,.22),0_22px_64px_-34px_rgba(240,180,41,.4)]'
            : 'border-border hover:border-border-strong',
        )}
      >
        <div className={cn('px-4', compact ? 'pt-3' : 'pt-4')}>
          <div className="mb-2 flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            <span className="label-xs">新建项目 · 提示词</span>
            <span className="ml-auto font-mono text-[10px] text-muted-foreground/60">
              {value.length}/4000
            </span>
          </div>
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(event) => {
              onChange(event.target.value.slice(0, 4000));
              if (error) setError('');
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                submit();
              }
            }}
            rows={compact ? 2 : 3}
            aria-label="应用描述"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'composer-error' : undefined}
            placeholder={placeholder}
            className={cn(
              'w-full resize-none bg-transparent text-foreground placeholder:text-muted-foreground/55 focus-visible:outline-none',
              compact ? 'text-[13.5px] leading-[1.65]' : 'text-[15px] leading-[1.7]',
            )}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-3 py-2.5">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() => setModelOpen((prev) => !prev)}
              aria-haspopup="listbox"
              aria-expanded={modelOpen}
              className="flex items-center gap-1.5 rounded-md border border-border bg-secondary/70 px-2 py-1.5 font-mono text-[11px] text-foreground/85 transition-colors hover:border-border-strong hover:bg-accent"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {selected.name}
            </button>
            {modelOpen && (
              <div
                role="listbox"
                aria-label="选择模型"
                className="absolute bottom-full left-0 z-30 mb-1.5 w-[236px] overflow-hidden rounded-lg border border-border bg-surface-2 shadow-overlay"
              >
                {MODELS.map((item) => (
                  <button
                    key={item.id}
                    role="option"
                    aria-selected={item.id === model}
                    onClick={() => {
                      onModelChange(item.id);
                      setModelOpen(false);
                    }}
                    className={cn(
                      'block w-full px-3 py-2 text-left transition-colors hover:bg-accent',
                      item.id === model && 'bg-accent/60',
                    )}
                  >
                    <span className="flex items-center gap-1.5 font-mono text-[11.5px]">
                      {item.name}
                      {item.id === model && <span className="text-primary">·</span>}
                    </span>
                    <span className="mt-0.5 block text-[10.5px] leading-snug text-muted-foreground">
                      {item.description}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            aria-label="附加参考文件（即将开放）"
            title="附加参考文件（即将开放）"
            className="flex h-[30px] w-[30px] items-center justify-center rounded-md border border-border bg-secondary/40 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Paperclip className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>

          <span className="hidden items-center gap-1 text-[10.5px] text-muted-foreground/60 sm:flex">
            <CornerDownLeft className="h-3 w-3" /> ⌘ + Enter 生成
          </span>

          <button
            type="button"
            onClick={submit}
            disabled={value.trim().length === 0}
            className={cn(
              'ml-auto flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-semibold transition-all duration-150',
              value.trim().length === 0
                ? 'cursor-not-allowed bg-primary/35 text-primary-foreground/60'
                : 'bg-primary text-primary-foreground hover:bg-primary-hover',
            )}
          >
            生成应用
            <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.4} />
          </button>
        </div>
      </div>

      {error && (
        <p id="composer-error" role="alert" className="mt-2 text-[12px] text-destructive">
          {error}
        </p>
      )}

      {!compact && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="label-xs mr-0.5">试试</span>
          {EXAMPLES.map((example, index) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                onChange(example);
                textareaRef.current?.focus();
              }}
              className="rounded-full border border-border bg-secondary/40 px-2.5 py-1 text-[11.5px] text-muted-foreground transition-colors hover:border-primary/35 hover:bg-primary/[0.08] hover:text-foreground"
            >
              {example}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}