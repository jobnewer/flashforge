import { Eye, X } from 'lucide-react';
import { VERSION_COPY } from '@/lib/projectVersions';

/**
 * 只读预览提示条（方案 §7.4.2）：
 * 预览期间常驻预览区顶部；关闭侧栏后仍显示，点「返回当前」才退出预览。
 */
export default function PreviewBanner({
  version,
  onExit,
}: {
  version: number;
  onExit: () => void;
}) {
  return (
    <div
      aria-live="polite"
      className="flex shrink-0 items-center gap-2 border-b border-sky-400/20 bg-sky-400/[0.07] px-3 py-1.5 text-sky-700 dark:text-sky-300"
    >
      <Eye className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
      <p className="min-w-0 flex-1 truncate text-[11px]">{VERSION_COPY.previewNotice(version)}</p>
      <button
        type="button"
        onClick={onExit}
        className="shrink-0 rounded border border-sky-400/30 px-2 py-0.5 text-[10.5px] font-medium transition-colors hover:bg-sky-400/10"
      >
        返回当前
      </button>
      <button
        type="button"
        onClick={onExit}
        aria-label="退出只读预览"
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-sky-700/70 transition-colors hover:bg-sky-400/10 hover:text-sky-700 dark:text-sky-300/70 dark:hover:text-sky-200"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
