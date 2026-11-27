import { Eye, Loader2, RotateCcw } from 'lucide-react';
import StatusPill from '@/components/workbench/StatusPill';
import { CHANGE_SOURCE_LABEL } from '@/lib/projectVersions';
import { formatBytes } from '@/lib/publish';
import { relativeTime } from '@/lib/store';
import type { ProjectVersion, VersionChangeSource } from '@/lib/types';
import { cn } from '@/lib/utils';

const SOURCE_TONE: Record<VersionChangeSource, 'idle' | 'info' | 'running'> = {
  create: 'idle',
  agent: 'info',
  manual: 'idle',
  rollback: 'running',
};

/**
 * 版本列表单行（方案 §7.4.1）：
 * vN + 当前/预览标记 + 来源徽标 + 相对时间 / 变更摘要 / 文件与体积 / 预览与恢复按钮。
 */
export default function VersionRow({
  version,
  previewing,
  previewLoading,
  restoreDisabled,
  restoreDisabledReason,
  busy,
  onPreview,
  onRestore,
}: {
  version: ProjectVersion;
  previewing: boolean;
  previewLoading: boolean;
  /** 任务运行中或恢复中：恢复按钮禁用 */
  restoreDisabled: boolean;
  restoreDisabledReason?: string;
  /** 恢复进行中：整行操作全部禁用 */
  busy: boolean;
  onPreview: () => void;
  onRestore: () => void;
}) {
  const restoreLocked = busy || restoreDisabled;

  return (
    <li
      aria-current={version.current ? 'true' : undefined}
      className={cn(
        'border-b border-border/60 px-3.5 py-2.5 transition-colors last:border-0',
        version.current && 'bg-secondary/60',
        previewing && 'border-l-2 border-l-primary bg-primary/[0.06]',
      )}
    >
      <div className="flex items-center gap-1.5">
        <span className="font-mono text-[11.5px] font-medium">v{version.version}</span>
        {version.current && <StatusPill tone="success" label="当前" />}
        {previewing && <StatusPill tone="info" label="预览中" />}
        <StatusPill tone={SOURCE_TONE[version.changeSource]} label={CHANGE_SOURCE_LABEL[version.changeSource]} />
        <span className="ml-auto shrink-0 font-mono text-[9.5px] text-muted-foreground/60">
          {relativeTime(version.createdAt)}
        </span>
      </div>

      <p
        className="mt-1 truncate text-[11.5px] leading-relaxed text-foreground/85"
        title={version.changeSummary}
      >
        {version.changeSummary}
      </p>

      <div className="mt-1.5 flex items-center justify-between gap-2">
        <span className="truncate font-mono text-[9.5px] text-muted-foreground/55">
          {version.createdBy} 提交 · {version.fileCount} 个文件 · {formatBytes(version.totalBytes)}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onPreview}
            disabled={busy}
            aria-pressed={previewing}
            className={cn(
              'flex h-[24px] items-center gap-1 rounded border border-border bg-secondary/40 px-2 text-[10.5px] transition-colors',
              previewing
                ? 'border-primary/35 text-primary hover:bg-primary/10'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              'disabled:pointer-events-none disabled:opacity-40',
            )}
          >
            {previewLoading ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
            ) : (
              <Eye className="h-2.5 w-2.5" strokeWidth={1.8} />
            )}
            {previewing ? '退出预览' : '预览'}
          </button>

          {!version.current && (
            <span title={restoreLocked ? restoreDisabledReason : undefined}>
              <button
                type="button"
                onClick={onRestore}
                disabled={restoreLocked}
                aria-disabled={restoreLocked}
                className="flex h-[24px] items-center gap-1 rounded bg-primary px-2 text-[10.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-35"
              >
                <RotateCcw className="h-2.5 w-2.5" strokeWidth={2} />
                恢复
              </button>
            </span>
          )}
        </div>
      </div>
    </li>
  );
}
