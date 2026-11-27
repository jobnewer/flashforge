import { Check, CircleAlert, Globe2, Link2, Loader2 } from 'lucide-react';
import type { PublishVisibility } from '@/lib/types';
import { cn } from '@/lib/utils';

export type SlugStatusState = 'idle' | 'checking' | 'ok' | 'taken' | 'invalid';

export interface SlugStatus {
  state: SlugStatusState;
  reason?: string;
}

export const PUBLISH_INPUT_CLASS =
  'h-9 w-full rounded-md border border-input bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/50 transition-colors focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60';

export function SlugField({
  value,
  onChange,
  origin,
  status,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  origin: string;
  status: SlugStatus;
  disabled?: boolean;
}) {
  const invalid = status.state === 'taken' || status.state === 'invalid';
  return (
    <div>
      <label htmlFor="publish-slug" className="mb-1.5 block text-[12px] font-medium">
        访问路径
      </label>
      <div
        className={cn(
          'flex h-9 items-stretch overflow-hidden rounded-md border bg-background text-[12px] transition-colors',
          invalid
            ? 'border-destructive/50'
            : 'border-input focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/20',
        )}
      >
        <span className="flex shrink-0 items-center border-r border-border bg-secondary/40 px-2.5 font-mono text-[10.5px] text-muted-foreground">
          {origin}/s/
        </span>
        <input
          id="publish-slug"
          value={value}
          onChange={(event) => onChange(event.target.value.trim())}
          disabled={disabled}
          maxLength={48}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          placeholder="my-app-x7k2n9"
          className="min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground/45 focus-visible:outline-none disabled:opacity-60"
        />
        <span className="flex w-7 shrink-0 items-center justify-center">
          {status.state === 'checking' && (
            <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
          )}
          {status.state === 'ok' && <Check className="h-3.5 w-3.5 text-emerald-500" />}
          {invalid && <CircleAlert className="h-3.5 w-3.5 text-destructive" />}
        </span>
      </div>
      <p
        aria-live="polite"
        className={cn(
          'mt-1 text-[10.5px] leading-relaxed',
          invalid ? 'text-destructive' : 'text-muted-foreground/70',
        )}
      >
        {status.state === 'checking' && '正在检查可用性…'}
        {status.state === 'ok' && '路径可用'}
        {invalid && (status.reason ?? '访问路径不合法')}
        {status.state === 'idle' &&
          '小写字母、数字与中划线，3 ~ 48 位；发布后修改路径，旧链接会立即失效。'}
      </p>
    </div>
  );
}

const VISIBILITY_OPTIONS: {
  id: PublishVisibility;
  label: string;
  desc: string;
  icon: typeof Link2;
}[] = [
  {
    id: 'unlisted',
    label: '仅链接可见',
    desc: '知道链接的人都能访问，不会被搜索引擎收录。',
    icon: Link2,
  },
  {
    id: 'public',
    label: '公开',
    desc: '任何人都能搜到并访问，适合对外分享。',
    icon: Globe2,
  },
];

export function VisibilityPicker({
  value,
  onChange,
  disabled,
}: {
  value: PublishVisibility;
  onChange: (value: PublishVisibility) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <span className="mb-1.5 block text-[12px] font-medium">可见性</span>
      <div role="radiogroup" aria-label="可见性" className="grid gap-2 sm:grid-cols-2">
        {VISIBILITY_OPTIONS.map((option) => {
          const selected = value === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(option.id)}
              className={cn(
                'rounded-[10px] border p-3 text-left transition-colors disabled:opacity-60',
                selected
                  ? 'border-primary/45 bg-primary/[0.07]'
                  : 'border-border bg-card/50 hover:border-border-strong hover:bg-card',
              )}
            >
              <span className="flex items-center gap-1.5 text-[12px] font-medium">
                <option.icon
                  className={cn('h-3.5 w-3.5', selected ? 'text-primary' : 'text-muted-foreground')}
                  strokeWidth={1.8}
                />
                {option.label}
                {option.id === 'unlisted' && (
                  <span className="rounded border border-border px-1 py-px font-mono text-[8.5px] uppercase tracking-wider text-muted-foreground/70">
                    默认
                  </span>
                )}
              </span>
              <span className="mt-1 block text-[10.5px] leading-relaxed text-muted-foreground">
                {option.desc}
              </span>
            </button>
          );
        })}
      </div>
      {value === 'public' && (
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-primary">
          选择公开后任何人都能搜到并访问，请确认内容适合对外展示。
        </p>
      )}
    </div>
  );
}
