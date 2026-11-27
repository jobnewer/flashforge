import { cn } from '@/lib/utils';

type Tone = 'success' | 'running' | 'error' | 'idle' | 'info';

const TONE: Record<Tone, { dot: string; text: string; bg: string; border: string }> = {
  success: {
    dot: 'bg-emerald-400',
    text: 'text-emerald-600 dark:text-emerald-400/90',
    bg: 'bg-emerald-400/[0.08]',
    border: 'border-emerald-400/20',
  },
  running: {
    dot: 'bg-primary animate-pulse',
    text: 'text-primary',
    bg: 'bg-primary/[0.09]',
    border: 'border-primary/25',
  },
  error: {
    dot: 'bg-rose-400',
    text: 'text-rose-600 dark:text-rose-400',
    bg: 'bg-rose-400/[0.08]',
    border: 'border-rose-400/20',
  },
  info: {
    dot: 'bg-sky-400',
    text: 'text-sky-600 dark:text-sky-400',
    bg: 'bg-sky-400/[0.08]',
    border: 'border-sky-400/20',
  },
  idle: {
    dot: 'bg-muted-foreground/50',
    text: 'text-muted-foreground',
    bg: 'bg-secondary/60',
    border: 'border-border',
  },
};

export default function StatusPill({
  tone,
  label,
  className,
}: {
  tone: Tone;
  label: string;
  className?: string;
}) {
  const style = TONE[tone];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-1.5 py-[2px] font-mono text-[9px] uppercase tracking-[0.08em]',
        style.bg,
        style.border,
        style.text,
        className,
      )}
    >
      <span className={cn('h-1 w-1 rounded-full', style.dot)} />
      {label}
    </span>
  );
}