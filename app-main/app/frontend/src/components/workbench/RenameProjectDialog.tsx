import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useProjectStore } from '@/hooks/useProjectStore';
import type { Project } from '@/lib/types';

/** 名称上限：面包屑 / 侧边栏 / 卡片都是单行展示，再长只会被截断 */
export const MAX_PROJECT_NAME_LENGTH = 40;

/**
 * 项目重命名弹层（详情页标题、工作台卡片共用）。
 * 只提交 name 一个字段走局部更新，避免拿旧快照整条回写覆盖最新产物。
 */
export default function RenameProjectDialog({
  project,
  onCancel,
  onRenamed,
}: {
  /** 为 null 时不展示 */
  project: Pick<Project, 'id' | 'name'> | null;
  onCancel: () => void;
  onRenamed: (project: Project) => void;
}) {
  const { store } = useProjectStore();
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!project) return;
    setValue(project.name);
    setSaving(false);
    setError('');
  }, [project]);

  async function submit() {
    if (!project || saving) return;
    const name = value.trim();
    if (!name) {
      setError('项目名不能为空');
      return;
    }
    if (name === project.name) {
      onCancel();
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await store.rename(project.id, name);
      onRenamed(saved);
      onCancel();
    } catch (err) {
      setError((err as Error).message || '重命名失败，请稍后重试');
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={Boolean(project)}
      onOpenChange={(next) => {
        if (!next && !saving) onCancel();
      }}
    >
      {project && (
        <DialogContent
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            // 打开即全选旧名字，直接输入就是替换
            event.preventDefault();
            inputRef.current?.focus();
            inputRef.current?.select();
          }}
          className="max-w-[380px] gap-0 border-border bg-surface-2 p-5 shadow-overlay max-sm:bottom-0 max-sm:left-0 max-sm:top-auto max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:rounded-t-[16px]"
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <DialogTitle className="text-[14px] font-semibold">重命名项目</DialogTitle>

            <label
              htmlFor="project-name"
              className="mt-3 block text-[11.5px] text-muted-foreground"
            >
              项目名
            </label>
            <input
              id="project-name"
              ref={inputRef}
              value={value}
              maxLength={MAX_PROJECT_NAME_LENGTH}
              onChange={(event) => {
                setValue(event.target.value);
                setError('');
              }}
              disabled={saving}
              autoComplete="off"
              placeholder="给项目起个名字"
              className="mt-1.5 h-9 w-full rounded-md border border-border bg-card px-2.5 text-[13px] outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-primary/60 focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
            />

            <div className="mt-1.5 flex items-start justify-between gap-2 text-[10.5px]">
              <span className={error ? 'text-destructive' : 'text-muted-foreground/70'}>
                {error || '只修改名称，不影响已生成的代码与版本历史。'}
              </span>
              <span className="shrink-0 font-mono text-muted-foreground/50">
                {value.trim().length}/{MAX_PROJECT_NAME_LENGTH}
              </span>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={onCancel}
                disabled={saving}
                className="rounded-md border border-border px-3 py-1.5 text-[12px] transition-colors hover:bg-secondary disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving || !value.trim()}
                className="flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-1.5 text-[12px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3 w-3 animate-spin" />}
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
