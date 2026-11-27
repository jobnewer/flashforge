import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  LogIn,
  Rocket,
  Save,
  ShieldAlert,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import StatusPill from '@/components/workbench/StatusPill';
import { useProjectStore } from '@/hooks/useProjectStore';
import { copyText } from '@/lib/clipboard';
import {
  PublishApiError,
  canPublish,
  createDemoPublishedFiles,
  hasRootIndex,
  isPublishedProjectId,
  publishApi,
  suggestSlug,
  validateSlug,
} from '@/lib/publish';
import { formatDateTime } from '@/lib/store';
import type { Project, PublishedSite, PublishedVersion, PublishVisibility } from '@/lib/types';
import ConfirmSheet from './ConfirmSheet';
import {
  PUBLISH_INPUT_CLASS,
  SlugField,
  VisibilityPicker,
  type SlugStatus,
} from './PublishFields';
import VersionHistory from './VersionHistory';

type PublishView = 'loading' | 'guest' | 'needsSave' | 'ineligible' | 'form' | 'published' | 'failed';

type BusyKind =
  | null
  | 'publishing'
  | 'republishing'
  | 'rollback'
  | 'restore'
  | 'unpublish'
  | 'saving';

type ConfirmKind =
  | null
  | { kind: 'rollback'; version: number }
  | { kind: 'restore'; version: number }
  | { kind: 'unpublish' };

const PUBLISH_HOST =
  typeof window === 'undefined' ? 'localhost:3000' : window.location.host;

function errorText(error: unknown): string {
  if (error instanceof PublishApiError) return error.message;
  const message = (error as Error)?.message;
  return message && message !== 'Failed to fetch' ? message : '操作失败，请稍后重试';
}

export default function PublishDialog({
  project,
  open,
  onClose,
  onProjectUpdated,
}: {
  project: Project;
  open: boolean;
  onClose: () => void;
  onProjectUpdated: (project: Project) => void;
}) {
  const { store, signedIn } = useProjectStore();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [site, setSite] = useState<PublishedSite | null>(null);
  const [versions, setVersions] = useState<PublishedVersion[]>([]);
  const [form, setForm] = useState<{ title: string; slug: string; visibility: PublishVisibility }>(
    () => ({ title: project.name, slug: suggestSlug(project.name), visibility: 'unlisted' }),
  );
  const [slugStatus, setSlugStatus] = useState<SlugStatus>({ state: 'idle' });
  const [busy, setBusy] = useState<BusyKind>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<ConfirmKind>(null);
  const [copied, setCopied] = useState(false);
  const retryRef = useRef<(() => void) | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const view: PublishView = (() => {
    if (loading) return 'loading';
    if (site) return 'published';
    if (error) return 'failed';
    if (!signedIn) return 'guest';
    if (!isPublishedProjectId(project.id)) return 'needsSave';
    if (!canPublish(project, true).ok) return 'ineligible';
    return 'form';
  })();

  /* ------------------------------- 数据加载 ------------------------------- */

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setBusy(null);
    setConfirm(null);
    setCopied(false);
    setSlugStatus({ state: 'idle' });
    // 访客 / 未保存到账号的项目没有站点，按「未发布」处理，不发起请求
    const loadable = signedIn && isPublishedProjectId(project.id);
    const task = loadable ? publishApi.get(project.id) : Promise.resolve(null);
    task
      .then((detail) => {
        if (cancelled) return;
        setSite(detail?.site ?? null);
        setVersions(detail?.versions ?? []);
        setForm({
          title: detail?.site.title ?? project.name,
          slug: detail?.site.slug ?? suggestSlug(project.name),
          visibility: detail?.site.visibility ?? 'unlisted',
        });
      })
      .catch((loadError) => {
        if (cancelled) return;
        setSite(null);
        setVersions([]);
        setError(errorText(loadError));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // 仅在打开 / 项目切换时重新初始化；对话产生的文件变化不重置表单
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project.id, signedIn]);

  useEffect(() => {
    if (!open) return;
    // 只有首次发布表单会编辑 slug；已发布态不再提供路径修改入口。
    if (view !== 'form') return;
    const format = validateSlug(form.slug);
    if (!format.ok) {
      setSlugStatus({ state: 'invalid', reason: format.reason });
      return;
    }
    setSlugStatus({ state: 'checking' });
    let cancelled = false;
    const timer = window.setTimeout(() => {
      publishApi
        .slugAvailable(form.slug, site?.projectId)
        .then((result) => {
          if (cancelled) return;
          setSlugStatus(
            result.available ? { state: 'ok' } : { state: 'taken', reason: result.reason },
          );
        })
        .catch(() => {
          if (!cancelled) setSlugStatus({ state: 'idle' });
        });
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, view, form.slug, site?.projectId]);

  /* ------------------------------ 可访问性 -------------------------------- */

  // Esc 关闭：有二次确认层时先关确认层，避免误关整个对话框；发布进行中忽略。
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (confirm) {
        setConfirm(null);
        return;
      }
      if (busy !== null) return;
      onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, confirm, busy, onClose]);

  // 表单态打开后把初始焦点落到第一个输入框（7.7）。
  useEffect(() => {
    if (open && view === 'form') titleInputRef.current?.focus();
  }, [open, view]);

  /* -------------------------------- 操作 --------------------------------- */

  async function refresh(nextProject?: Project) {
    const target = nextProject ?? project;
    const detail = isPublishedProjectId(target.id) ? await publishApi.get(target.id) : null;
    setSite(detail?.site ?? null);
    setVersions(detail?.versions ?? []);
    if (detail) {
      setForm({
        title: detail.site.title,
        slug: detail.site.slug,
        visibility: detail.site.visibility,
      });
    }
  }

  async function handlePublish() {
    setError('');
    const format = validateSlug(form.slug);
    if (!format.ok) {
      setSlugStatus({ state: 'invalid', reason: format.reason });
      return;
    }
    const isFirst = !site;
    setBusy(isFirst ? 'publishing' : 'republishing');
    try {
      if (slugStatus.state !== 'ok') {
        const check = await publishApi.slugAvailable(form.slug, site?.projectId);
        if (!check.available) {
          setSlugStatus({ state: 'taken', reason: check.reason });
          setBusy(null);
          return;
        }
        setSlugStatus({ state: 'ok' });
      }
      const result = await publishApi.publish(project.id, {
        title: form.title.trim() || project.name,
        slug: form.slug.trim(),
        visibility: form.visibility,
      });
      setSite(result.site);
      await refresh();
      if (result.cancelledRollback) {
        toast.success(`已撤销回滚，恢复至 v${result.version.version}`);
      } else if (result.unchanged) {
        toast.info('内容无变化，已是最新发布版本');
      } else if (result.created) {
        toast.success('发布成功，链接已生效');
      } else {
        toast.success(`已发布 v${result.version.version}`);
      }
    } catch (publishError) {
      setError(errorText(publishError));
      retryRef.current = () => {
        void handlePublish();
      };
    } finally {
      setBusy(null);
    }
  }

  async function handleRollback(version: number) {
    setBusy('rollback');
    try {
      await publishApi.rollback(project.id, version);
      await refresh();
      setConfirm(null);
      toast.success(
        `已回滚到 v${version}；你的草稿仍是较新的内容，如需从这一版继续编辑，可在版本历史里「恢复为草稿」。`,
        { duration: 7000 },
      );
    } catch (rollbackError) {
      toast.error(errorText(rollbackError));
    } finally {
      setBusy(null);
    }
  }

  async function handleRestore(version: number) {
    setBusy('restore');
    try {
      // 服务端直接把该版本快照写回项目草稿，用返回的项目覆盖本地状态
      const restored = await publishApi.restore(project.id, version);
      onProjectUpdated(restored.project);
      await refresh(restored.project);
      setConfirm(null);
      toast.success(`已将 v${version} 的内容恢复为草稿`);
    } catch (restoreError) {
      toast.error(errorText(restoreError));
    } finally {
      setBusy(null);
    }
  }

  async function handleUnpublish() {
    setBusy('unpublish');
    try {
      await publishApi.unpublish(project.id);
      await refresh();
      setConfirm(null);
      toast.success('站点已下线，链接立即失效');
    } catch (unpublishError) {
      toast.error(errorText(unpublishError));
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveToAccount() {
    setBusy('saving');
    try {
      const saved = await store.save(project);
      onProjectUpdated(saved);
      toast.success('已保存到账号，继续发布');
      onClose();
      navigate(`/project/${saved.id}?publish=1`, { replace: true });
    } catch (saveError) {
      toast.error(errorText(saveError));
    } finally {
      setBusy(null);
    }
  }

  async function handleFillDemoFiles() {
    setBusy('saving');
    try {
      const saved = await store.save({ ...project, files: createDemoPublishedFiles(project) });
      onProjectUpdated(saved);
      toast.success('已填入可发布的演示产物（原型工具）');
    } catch (fillError) {
      toast.error(errorText(fillError));
    } finally {
      setBusy(null);
    }
  }

  async function handleCopy(url: string) {
    const ok = await copyText(url);
    if (!ok) {
      toast.error('复制失败，请手动选择链接复制');
      return;
    }
    setCopied(true);
    toast.success('链接已复制');
    window.setTimeout(() => setCopied(false), 1600);
  }

  function handleOpen(url: string) {
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function goLogin() {
    onClose();
    navigate(`/login?next=${encodeURIComponent(`/project/${project.id}?publish=1`)}`);
  }

  if (!open) return null;

  const canPublishResult = canPublish(project, signedIn);
  const ineligibleReason = canPublishResult.ok
    ? '当前产物还不能作为静态站点发布。'
    : canPublishResult.reason;

  const ghostBtn =
    'rounded-md border border-border px-3 py-1.5 text-[12px] text-foreground transition-colors hover:bg-secondary disabled:opacity-50';
  const primaryBtn =
    'flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-1.5 text-[12px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="关闭发布对话框"
        onClick={onClose}
        className="absolute inset-0 bg-black/70"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="publish-dialog-title"
        className="relative flex max-h-[88vh] w-full max-w-[580px] flex-col overflow-hidden rounded-[14px] border border-border bg-surface-2 shadow-overlay"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 id="publish-dialog-title" className="text-[15px] font-semibold">
              {view === 'published' ? '管理发布' : '发布应用'}
            </h2>
            <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
              {project.name} · 把当前产物变成一条可分享的链接
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {view === 'loading' && (
            <div className="space-y-3 py-2">
              <div className="h-9 w-2/3 animate-pulse rounded-md bg-secondary" />
              <div className="h-8 w-full animate-pulse rounded-md bg-secondary/70" />
              <div className="h-20 w-full animate-pulse rounded-md bg-secondary/50" />
              <p className="font-mono text-[10px] text-muted-foreground/60">正在加载发布信息…</p>
            </div>
          )}

          {view === 'guest' && (
            <div className="flex items-start gap-3 py-1">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-primary/25 bg-primary/10 text-primary">
                <LogIn className="h-4 w-4" strokeWidth={1.8} />
              </span>
              <div>
                <h3 className="text-[13.5px] font-semibold">登录后才能发布</h3>
                <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
                  当前访客项目只保存在本浏览器。登录后项目会保存到账号，发布管理与版本记录也才能跟着账号走。
                </p>
              </div>
            </div>
          )}

          {view === 'needsSave' && (
            <div className="flex items-start gap-3 py-1">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-primary/25 bg-primary/10 text-primary">
                <Save className="h-4 w-4" strokeWidth={1.8} />
              </span>
              <div>
                <h3 className="text-[13.5px] font-semibold">这个应用还没保存到账号</h3>
                <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
                  保存后才能发布。不会自动迁移访客草稿，需要你确认后把当前内容写入账号。
                </p>
              </div>
            </div>
          )}

          {view === 'ineligible' && (
            <div className="flex items-start gap-3 py-1">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-primary/25 bg-primary/10 text-primary">
                <AlertTriangle className="h-4 w-4" strokeWidth={1.8} />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-[13.5px] font-semibold">当前产物还不能发布</h3>
                <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
                  {ineligibleReason}
                </p>
                <div className="mt-3 rounded-[10px] border border-border bg-card/60 p-3">
                  <p className="label-xs">当前文件{hasRootIndex(project.files) ? '' : '（缺少根 index.html）'}</p>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {project.files.slice(0, 6).map((file) => (
                      <li
                        key={file.path}
                        className="max-w-full truncate rounded border border-border bg-secondary/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                      >
                        {file.path}
                      </li>
                    ))}
                    {project.files.length === 0 && (
                      <li className="text-[11px] text-muted-foreground/70">暂无文件</li>
                    )}
                  </ul>
                  {project.files.length > 6 && (
                    <p className="mt-1.5 font-mono text-[10px] text-muted-foreground/60">
                      还有 {project.files.length - 6} 个文件未展示
                    </p>
                  )}
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground/80">
                  请先在对话中让 Agent 生成页面（需要根路径的 index.html），再回来发布。
                </p>
                {import.meta.env.DEV && (
                  <button
                    type="button"
                    onClick={handleFillDemoFiles}
                    disabled={busy === 'saving'}
                    className="mt-3 rounded-md border border-dashed border-primary/40 px-2.5 py-1.5 text-[11px] text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
                  >
                    {busy === 'saving' ? '正在写入…' : '填入可发布的演示产物（原型工具）'}
                  </button>
                )}
              </div>
            </div>
          )}

          {view === 'form' && (
            <div className="space-y-4">
              <div>
                <label htmlFor="publish-title" className="mb-1.5 block text-[12px] font-medium">
                  站点名称
                </label>
                <input
                  id="publish-title"
                  ref={titleInputRef}
                  value={form.title}
                  onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                  maxLength={120}
                  placeholder="展示在管理页与浏览器标签上的名称"
                  className={PUBLISH_INPUT_CLASS}
                  disabled={busy === 'publishing'}
                />
              </div>
              <SlugField
                value={form.slug}
                onChange={(slug) => setForm((prev) => ({ ...prev, slug }))}
                origin={PUBLISH_HOST}
                status={slugStatus}
                disabled={busy === 'publishing'}
              />
              <VisibilityPicker
                value={form.visibility}
                onChange={(visibility) => setForm((prev) => ({ ...prev, visibility }))}
                disabled={busy === 'publishing'}
              />
              <p className="rounded-[10px] border border-border bg-card/50 px-3 py-2 text-[10.5px] leading-relaxed text-muted-foreground">
                发布时会为当前文件打一个不可变快照。之后继续在对话里修改草稿，不会影响已上线内容；需要更新时再点「重新发布」。
              </p>
            </div>
          )}

          {view === 'published' && site && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-500 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold">{site.title}</p>
                    <p className="truncate font-mono text-[10px] text-muted-foreground/70">
                      {site.slug}
                    </p>
                  </div>
                </div>
                <StatusPill
                  tone={
                    site.status !== 'active'
                      ? 'idle'
                      : site.hasUnpublishedChanges
                        ? 'running'
                        : 'success'
                  }
                  label={
                    site.status !== 'active'
                      ? '已下线'
                      : `已发布 v${site.currentVersion}${site.hasUnpublishedChanges ? ' · 有更新' : ''}`
                  }
                />
              </div>

              <div>
                <span className="label-xs">公开链接</span>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <input
                    readOnly
                    value={site.url}
                    aria-label="公开链接"
                    className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[11px] text-muted-foreground"
                  />
                  <button
                    type="button"
                    aria-label="复制发布链接"
                    onClick={() => void handleCopy(site.url)}
                    className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-border px-2 text-[11px] transition-colors hover:bg-secondary"
                  >
                    {copied ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span className="hidden sm:inline">{copied ? '已复制' : '复制'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpen(site.url)}
                    className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-border px-2 text-[11px] transition-colors hover:bg-secondary"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span className="hidden sm:inline">打开</span>
                  </button>
                </div>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] text-muted-foreground/65">
                  <span>{site.visibility === 'public' ? '公开' : '仅链接可见'}</span>
                  <span>·</span>
                  <span>共 {site.versionCount} 个发布版本</span>
                  {site.publishedAt && (
                    <>
                      <span>·</span>
                      <span>最近发布 {formatDateTime(site.publishedAt)}</span>
                    </>
                  )}
                </p>
              </div>

              {site.status !== 'active' && (
                <div className="rounded-[10px] border border-primary/25 bg-primary/[0.06] px-3 py-2 text-[11px] leading-relaxed text-primary">
                  站点已下线，链接当前返回 404。点击「重新发布」即可恢复访问，版本记录仍保留。
                </div>
              )}

              {site.status === 'active' && site.hasUnpublishedChanges && (
                <div className="flex items-start gap-2 rounded-[10px] border border-primary/25 bg-primary/[0.06] px-3 py-2 text-[11px] leading-relaxed text-primary">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                  草稿有新的改动，线上仍是 v{site.currentVersion}，重新发布后才会生效。
                </div>
              )}

              {error && (
                <div className="rounded-[10px] border border-destructive/30 bg-destructive/[0.07] px-3 py-2 text-[11px] leading-relaxed text-destructive">
                  {error}
                </div>
              )}

              <VersionHistory
                versions={versions}
                busy={busy !== null}
                hasUnpublishedChanges={site.hasUnpublishedChanges}
                onRollback={(version) => setConfirm({ kind: 'rollback', version })}
                onRestore={(version) => setConfirm({ kind: 'restore', version })}
              />
            </div>
          )}

          {view === 'failed' && (
            <div className="flex items-start gap-3 py-1">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-rose-400/30 bg-rose-400/[0.08] text-rose-500 dark:text-rose-400">
                <ShieldAlert className="h-4 w-4" strokeWidth={1.8} />
              </span>
              <div>
                <h3 className="text-[13.5px] font-semibold">发布失败</h3>
                <p className="mt-1.5 rounded-md border border-destructive/30 bg-destructive/[0.07] px-3 py-2 text-[11.5px] leading-relaxed text-destructive">
                  {error || '操作失败，请稍后重试。'}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground/80">
                  可以重试，或关闭对话框稍后再试。已发布的内容不受影响。
                </p>
              </div>
            </div>
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-5 py-3">
          <div>
            {view === 'published' && site?.status === 'active' && (
              <button
                type="button"
                onClick={() => setConfirm({ kind: 'unpublish' })}
                disabled={busy !== null}
                className="rounded-md border border-destructive/30 px-2.5 py-1.5 text-[11.5px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
              >
                下线站点
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {view === 'loading' && (
              <button type="button" onClick={onClose} className={ghostBtn}>
                取消
              </button>
            )}

            {view === 'guest' && (
              <>
                <button type="button" onClick={onClose} className={ghostBtn}>
                  取消
                </button>
                <button type="button" onClick={goLogin} className={primaryBtn}>
                  <LogIn className="h-3.5 w-3.5" strokeWidth={1.8} />
                  去登录
                </button>
              </>
            )}

            {view === 'needsSave' && (
              <>
                <button type="button" onClick={onClose} className={ghostBtn}>
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveToAccount()}
                  disabled={busy === 'saving'}
                  className={primaryBtn}
                >
                  {busy === 'saving' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" strokeWidth={1.8} />
                  )}
                  保存到账号并继续发布
                </button>
              </>
            )}

            {view === 'ineligible' && (
              <button type="button" onClick={onClose} className={ghostBtn}>
                关闭
              </button>
            )}

            {view === 'form' && (
              <>
                <button type="button" onClick={onClose} className={ghostBtn}>
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handlePublish()}
                  disabled={
                    busy === 'publishing' ||
                    slugStatus.state === 'checking' ||
                    slugStatus.state === 'taken' ||
                    slugStatus.state === 'invalid'
                  }
                  className={primaryBtn}
                >
                  {busy === 'publishing' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      正在生成发布快照…
                    </>
                  ) : (
                    <>
                      <Rocket className="h-3.5 w-3.5" strokeWidth={1.8} />
                      发布
                    </>
                  )}
                </button>
              </>
            )}

            {view === 'published' && (
              <>
                <button type="button" onClick={onClose} className={ghostBtn}>
                  关闭
                </button>
                <button
                  type="button"
                  onClick={() => void handlePublish()}
                  disabled={busy !== null}
                  className={primaryBtn}
                >
                  {busy === 'republishing' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      正在发布…
                    </>
                  ) : (
                    <>
                      <Rocket className="h-3.5 w-3.5" strokeWidth={1.8} />
                      重新发布
                    </>
                  )}
                </button>
              </>
            )}

            {view === 'failed' && (
              <>
                <button type="button" onClick={onClose} className={ghostBtn}>
                  关闭
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    retryRef.current?.();
                  }}
                  className={primaryBtn}
                >
                  重试
                </button>
              </>
            )}
          </div>
        </footer>

        {confirm && (
          <ConfirmSheet
            title={
              confirm.kind === 'rollback'
                ? `回滚到 v${confirm.version}？`
                : confirm.kind === 'restore'
                  ? `用 v${confirm.version} 覆盖当前草稿？`
                  : '下线这个站点？'
            }
            description={
              confirm.kind === 'rollback'
                ? '回滚只切换线上指向的版本，你的草稿和当前对话不受影响；如需用这一版继续编辑，请在版本历史里「恢复为草稿」。'
                : confirm.kind === 'restore'
                  ? `会用 v${confirm.version} 的内容覆盖当前草稿，未发布的改动会丢失；覆盖后可以继续对话修改。`
                  : '下线后链接立即失效，版本记录会保留。之后可以再次发布恢复访问。'
            }
            confirmLabel={
              confirm.kind === 'rollback'
                ? '回滚'
                : confirm.kind === 'restore'
                  ? '覆盖草稿'
                  : '下线'
            }
            tone={confirm.kind === 'unpublish' ? 'danger' : 'default'}
            busy={busy === 'rollback' || busy === 'restore' || busy === 'unpublish'}
            onCancel={() => setConfirm(null)}
            onConfirm={() => {
              if (confirm.kind === 'rollback') void handleRollback(confirm.version);
              else if (confirm.kind === 'restore') void handleRestore(confirm.version);
              else void handleUnpublish();
            }}
          />
        )}
      </div>
    </div>
  );
}
