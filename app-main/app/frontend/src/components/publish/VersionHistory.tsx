import StatusPill from '@/components/workbench/StatusPill';
import { formatBytes } from '@/lib/publish';
import { formatDateTime } from '@/lib/store';
import type { PublishedVersion } from '@/lib/types';

export default function VersionHistory({
  versions,
  busy,
  hasUnpublishedChanges,
  onRollback,
  onRestore,
}: {
  versions: PublishedVersion[];
  busy: boolean;
  hasUnpublishedChanges: boolean;
  onRollback: (version: number) => void;
  onRestore: (version: number) => void;
}) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="label-xs">版本历史</h3>
        <span className="font-mono text-[10px] text-muted-foreground/60">
          共 {versions.length} 个发布版本
        </span>
      </div>

      <ul className="mt-2 max-h-[196px] overflow-y-auto rounded-[10px] border border-border bg-card/40">
        {versions.map((version) => (
          <li
            key={version.version}
            className="flex items-center gap-2 border-b border-border/60 px-3 py-2 last:border-0"
          >
            <span className="shrink-0 font-mono text-[11.5px] font-medium">v{version.version}</span>
            {version.current && <StatusPill tone="success" label="当前" />}
            <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground/70">
              {version.fileCount} 个文件 · {formatBytes(version.totalBytes)} ·{' '}
              {formatDateTime(version.createdAt)}
            </span>
            <span className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                disabled={busy || version.current}
                onClick={() => onRollback(version.version)}
                className="rounded px-1.5 py-[3px] text-[10.5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
              >
                回滚
              </button>
              <button
                type="button"
                disabled={busy || (version.current && !hasUnpublishedChanges)}
                onClick={() => onRestore(version.version)}
                className="rounded px-1.5 py-[3px] text-[10.5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
              >
                恢复为草稿
              </button>
            </span>
          </li>
        ))}
      </ul>

      <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground/55">
        仅保留最近 10 个发布版本，更早的会自动清理；只有「发布」才会新增版本，草稿迭代请到项目页「历史版本」查看。
      </p>
    </section>
  );
}
