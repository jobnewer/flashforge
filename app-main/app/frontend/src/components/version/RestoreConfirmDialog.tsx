import { Info, Loader2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { CHANGE_SOURCE_ORIGIN, VERSION_COPY } from '@/lib/projectVersions';
import { relativeTime } from '@/lib/store';
import type { ProjectVersion } from '@/lib/types';

/**
 * 恢复二次确认（方案 §7.4.3）：
 * 用 AlertDialog 而非普通 Dialog——这是有后果的操作；
 * 两条边界说明必须显式展示，不能折叠（§7.6 强制文案）。
 */
export default function RestoreConfirmDialog({
  target,
  busy,
  onCancel,
  onConfirm,
}: {
  /** 为 null 时不展示 */
  target: ProjectVersion | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      {target && (
        <AlertDialogContent
          onEscapeKeyDown={(event) => {
            if (busy) {
              event.preventDefault();
              return;
            }
            onCancel();
          }}
          className="max-w-[420px] gap-0 border-border bg-surface-2 p-5 shadow-overlay max-sm:bottom-0 max-sm:left-0 max-sm:top-auto max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:rounded-t-[16px]"
        >
          <AlertDialogTitle className="min-w-0 text-[14px] font-semibold">
            恢复至 v{target.version}？
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="mt-2.5 min-w-0 rounded-[10px] border border-border bg-card/60 px-3 py-2">
              <p className="truncate text-[12px] text-foreground/90">
                v{target.version} · {target.changeSummary}
              </p>
              <p className="mt-1 font-mono text-[10px] text-muted-foreground/70">
                {relativeTime(target.createdAt)} · 由{CHANGE_SOURCE_ORIGIN[target.changeSource]} · 提交人{' '}
                {target.createdBy}
              </p>
            </div>
          </AlertDialogDescription>

          <ul className="mt-3 min-w-0 space-y-2">
            <li className="flex items-start gap-1.5 rounded-[10px] border border-sky-400/20 bg-sky-400/[0.06] px-2.5 py-2 text-[11px] leading-relaxed text-sky-700 dark:text-sky-300">
              <Info className="mt-0.5 h-3 w-3 shrink-0" strokeWidth={1.8} />
              {VERSION_COPY.restoreKeepsHistory}
            </li>
            <li className="flex items-start gap-1.5 rounded-[10px] border border-sky-400/20 bg-sky-400/[0.06] px-2.5 py-2 text-[11px] leading-relaxed text-sky-700 dark:text-sky-300">
              <Info className="mt-0.5 h-3 w-3 shrink-0" strokeWidth={1.8} />
              {VERSION_COPY.restorePublishUnaffected}
            </li>
          </ul>

          <div className="mt-4 flex min-w-0 justify-end gap-2">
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
              className="flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-1.5 text-[12px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
            >
              {busy && <Loader2 className="h-3 w-3 animate-spin" />}
              {busy ? '正在恢复…' : '确认恢复'}
            </button>
          </div>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
