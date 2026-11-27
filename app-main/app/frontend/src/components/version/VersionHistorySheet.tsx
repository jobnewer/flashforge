import { Eye, History, Loader2, ShieldAlert } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { VERSION_COPY, VERSION_KEEP_LIMIT } from '@/lib/projectVersions';
import type { ProjectVersion } from '@/lib/types';
import VersionRow from './VersionRow';

/**
 * 版本历史侧栏（方案 §7.2 / §7.3 / §7.4.1）：
 * - 右侧滑出，桌面宽 420px，移动端最大 95vw；
 * - 状态覆盖：加载中 / 空态 / 错误态 / 列表中 / 预览中 / 任务运行中 / 恢复中；
 * - 关闭侧栏不退出预览：预览状态由页面持有，预览区顶部提示条可「返回当前」。
 */
export default function VersionHistorySheet({
  open,
  onClose,
  versions,
  loading,
  error,
  onRetry,
  previewingVersion,
  previewLoadingVersion,
  onPreview,
  onExitPreview,
  onRestore,
  agentRunning,
  restoring,
}: {
  open: boolean;
  onClose: () => void;
  versions: ProjectVersion[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  previewingVersion: number | null;
  previewLoadingVersion: number | null;
  onPreview: (version: number) => void;
  onExitPreview: () => void;
  onRestore: (version: ProjectVersion) => void;
  /** Agent 正在迭代：所有「恢复」禁用并显示原因（§7.6） */
  agentRunning: boolean;
  /** 恢复请求进行中：整栏操作禁用 */
  restoring: boolean;
}) {
  const restoreBlocked = agentRunning || restoring;
  const restoreBlockedReason = agentRunning
    ? VERSION_COPY.restoreBlockedByTask
    : restoring
      ? '正在恢复，请稍候。'
      : undefined;

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        side="right"
        overlayClassName="bg-black/55 lg:bg-black/25"
        className="flex w-full max-w-full flex-col gap-0 border-border bg-surface-2 p-0 sm:max-w-full md:w-[90vw] md:max-w-[90vw] lg:w-[420px] lg:max-w-[420px]"
      >
        <SheetHeader className="shrink-0 space-y-0 border-b border-border px-4 py-3 pr-12 text-left">
          <SheetTitle className="flex items-center gap-2 text-[14px] font-semibold">
            <History className="h-4 w-4 text-primary" strokeWidth={1.8} />
            版本历史
          </SheetTitle>
          <SheetDescription className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            每轮迭代自动保存草稿快照，可预览任意历史状态并恢复。
          </SheetDescription>
        </SheetHeader>

        {agentRunning && (
          <div
            aria-live="polite"
            className="flex shrink-0 items-start gap-2 border-b border-primary/25 bg-primary/[0.06] px-4 py-2 text-[10.5px] leading-relaxed text-primary"
          >
            <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin" />
            <span>任务运行中，暂不可恢复；本轮完成后会自动生成新版本，预览仍可用。</span>
          </div>
        )}

        {previewingVersion !== null && (
          <div
            aria-live="polite"
            className="flex shrink-0 items-center gap-2 border-b border-sky-400/20 bg-sky-400/[0.07] px-4 py-1.5 text-sky-700 dark:text-sky-300"
          >
            <Eye className="h-3 w-3 shrink-0" strokeWidth={1.8} />
            <p className="min-w-0 flex-1 truncate text-[10.5px]">
              {VERSION_COPY.previewNotice(previewingVersion)}
            </p>
            <button
              type="button"
              onClick={onExitPreview}
              className="shrink-0 rounded border border-sky-400/30 px-1.5 py-0.5 text-[10px] font-medium transition-colors hover:bg-sky-400/10"
            >
              返回当前
            </button>
          </div>
        )}

        <div className="flex shrink-0 items-baseline justify-between gap-2 px-4 pb-2 pt-3">
          <h3 className="label-xs">草稿快照</h3>
          <span className="font-mono text-[9.5px] text-muted-foreground/60">
            共 {versions.length} 个 · 仅显示最近 {VERSION_KEEP_LIMIT} 个
          </span>
        </div>

        {error && versions.length > 0 && (
          <div className="mx-4 mb-2 rounded-md border border-destructive/30 bg-destructive/[0.07] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-destructive">
            {error}
          </div>
        )}

        {loading && versions.length === 0 ? (
          <div className="space-y-2 px-4 pb-3" aria-busy="true" aria-label="正在加载版本列表">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-[66px] animate-pulse rounded-md bg-secondary/60" />
            ))}
            <p className="font-mono text-[10px] text-muted-foreground/60">正在加载版本历史…</p>
          </div>
        ) : error && versions.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-rose-400/25 bg-rose-400/[0.08] text-rose-500 dark:text-rose-400">
              <ShieldAlert className="h-5 w-5" strokeWidth={1.6} />
            </span>
            <div>
              <p className="text-[12.5px] font-medium">版本历史加载失败</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{error}</p>
            </div>
            <button
              type="button"
              onClick={onRetry}
              className="rounded-md border border-border px-3 py-1.5 text-[11.5px] transition-colors hover:bg-secondary"
            >
              重试
            </button>
          </div>
        ) : versions.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-secondary/50 text-muted-foreground/70">
              <History className="h-5 w-5" strokeWidth={1.6} />
            </span>
            <div>
              <p className="text-[12.5px] font-medium">还没有历史版本</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                完成第一次构建后，会自动生成第一条版本记录。
              </p>
            </div>
          </div>
        ) : (
          <ul aria-label="版本列表" className="min-h-0 flex-1 overflow-y-auto">
            {versions.map((version) => (
              <VersionRow
                key={version.version}
                version={version}
                previewing={previewingVersion === version.version}
                previewLoading={previewLoadingVersion === version.version}
                restoreDisabled={restoreBlocked}
                restoreDisabledReason={restoreBlockedReason}
                busy={restoring}
                onPreview={() => onPreview(version.version)}
                onRestore={() => onRestore(version)}
              />
            ))}
          </ul>
        )}

        <footer className="shrink-0 space-y-1 border-t border-border px-4 py-3">
          <p className="text-[10px] leading-relaxed text-muted-foreground/60">
            {VERSION_COPY.listFootnote}
          </p>
          <p className="text-[10px] leading-relaxed text-muted-foreground/60">
            恢复只影响当前草稿；线上已发布版本不受影响，需重新发布才会更新。
          </p>
        </footer>

        {restoring && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/60 backdrop-blur-[1px]">
            <div
              aria-live="assertive"
              className="flex items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-[11.5px] shadow-overlay"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              正在恢复，请勿关闭页面…
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
