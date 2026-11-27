import { cn } from '@/lib/utils';

interface Props {
  className?: string;
  size?: number;
  muted?: boolean;
  /** Show only the mark, e.g. inside a collapsed icon rail. */
  iconOnly?: boolean;
}

export default function Logo({ className, size = 26, muted = false, iconOnly = false }: Props) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="30"
          height="30"
          rx="8"
          stroke={muted ? 'currentColor' : 'hsl(var(--primary))'}
          strokeOpacity={muted ? 0.35 : 0.9}
          strokeWidth="1.4"
        />
        <path
          d="M18.3 5.6 9.9 17.9h5.3l-1.6 8.5 8.5-12.3h-5.3l1.5-8.5Z"
          fill={muted ? 'currentColor' : 'hsl(var(--primary))'}
          fillOpacity={muted ? 0.7 : 1}
        />
      </svg>
      {!iconOnly && (
        <span className="font-display text-[15px] font-semibold tracking-tight">
          闪搭
        </span>
      )}
    </div>
  );
}