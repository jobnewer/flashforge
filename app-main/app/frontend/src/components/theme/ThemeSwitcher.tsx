import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemeChoice } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

const OPTIONS: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
];

interface Props {
  /** Icon-only buttons for tight spaces such as headers and the sidebar. */
  compact?: boolean;
  className?: string;
}

export default function ThemeSwitcher({ compact = false, className }: Props) {
  const { theme, setTheme } = useTheme();

  return (
    <div
      role="radiogroup"
      aria-label="配色主题"
      className={cn('inline-flex items-center gap-0.5 rounded-lg border border-border bg-secondary/50 p-0.5', className)}
    >
      {OPTIONS.map((option) => {
        const active = theme === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.label}
            title={option.label}
            onClick={() => setTheme(option.value)}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-md text-[12px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
              compact ? 'h-7 w-7' : 'h-8 px-3',
              active
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <option.icon className="h-3.5 w-3.5" strokeWidth={1.9} />
            {!compact && <span>{option.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
