import { cn } from '@/lib/utils';

interface ConfirmSheetProps {
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'default' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 发布对话框内的二次确认层（技术方案 §3.6：下线 / 恢复为草稿 / 删除站点 / 改 slug 均需确认）。
 * 视觉沿用项目页删除确认弹层：遮罩 + 边框 + 圆角。
 */
export default function ConfirmSheet({
  title,
  description,
  confirmLabel,
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmSheetProps) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center rounded-[14px] bg-black/65 p-5">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-[360px] rounded-[12px] border border-border bg-surface-2 p-4 shadow-overlay"
      >
        <h3 className="text-[13.5px] font-semibold leading-snug">{title}</h3>
        <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">{description}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md border border-border px-3 py-1.5 text-[12px] transition-colors hover:bg-secondary disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={cn(
              'rounded-md px-3 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50',
              tone === 'danger'
                ? 'bg-destructive text-destructive-foreground'
                : 'bg-primary text-primary-foreground',
            )}
          >
            {busy ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
