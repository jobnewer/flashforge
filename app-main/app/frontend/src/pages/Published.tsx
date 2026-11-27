import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  Copy,
  ExternalLink,
  RefreshCw,
  Rocket,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import AppShell from '@/components/layout/AppShell';
import StatusPill from '@/components/workbench/StatusPill';
import ConfirmSheet from '@/components/publish/ConfirmSheet';
import { useProjectStore } from '@/hooks/useProjectStore';
import { copyText } from '@/lib/clipboard';
import { PUBLISH_EVENT, publishApi } from '@/lib/publish';
import { formatDateTime } from '@/lib/store';
import type { Project, PublishedSite } from '@/lib/types';

function statusPill(site: PublishedSite) {
  if (site.status === 'active') {
    return site.hasUnpublishedChanges
      ? ({ tone: 'running', label: `已发布 v${site.currentVersion} · 有更新` } as const)
      : ({ tone: 'success', label: `已发布 v${site.currentVersion}` } as const);
  }
  if (site.status === 'offline') return { tone: 'idle', label: '已下线' } as const;
  return { tone: 'error', label: '已停用' } as const;
}

export default function Published() {
  const navigate = useNavigate();
  const { store, ready } = useProjectStore();
  const [projects, setProjects] = useState<Project[]>([]);
  const [sites, setSites] = useState<PublishedSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<PublishedSite | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    if (!ready) return;
    setLoading(true);
    try {
      const list = await store.list();
      setProjects(list);
      setSites(await publishApi.list());
      setError('');
    } catch (loadError) {
      setError((loadError as Error).message || '无法加载发布列表');
    } finally {
      setLoading(false);
    }
  }, [ready, store]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const handler = () => {
      void load();
    };
    window.addEventListener(PUBLISH_EVENT, handler);
    return () => window.removeEventListener(PUBLISH_EVENT, handler);
  }, [load]);

  async function handleCopy(url: string) {
    const ok = await copyText(url);
    if (!ok) {
      toast.error('复制失败，请手动选择链接复制');
      return;
    }
    toast.success('链接已复制');
  }

  async function handleDeleteSite() {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await publishApi.deleteSite(confirmDelete.projectId);
      toast.success('站点与全部版本记录已删除');
      setConfirmDelete(null);
      await load();
    } catch (deleteError) {
      toast.error((deleteError as Error).message || '删除失败，请稍后重试');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[1240px] px-5 pb-16 pt-5 sm:px-8 lg:px-10 lg:pt-7">
        <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span>工作区</span>
          <ChevronRight className="h-3 w-3 text-muted-foreground/40" />
          <span className="text-foreground/85">发布</span>
        </div>

        <div className="mt-7 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] lg:text-[30px]">
              我的发布
            </h1>
            <p className="mt-1.5 text-[12.5px] text-muted-foreground">
              这些应用可以通过链接被任何人访问；更新内容后需要重新发布才会生效。
            </p>
          </div>
        </div>

        {loading && (
          <div className="mt-5 space-y-2">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="h-[68px] animate-pulse rounded-[14px] border border-border bg-card/60"
              />
            ))}
          </div>
        )}

        {!loading && error && (
          <div className="mt-5 rounded-[14px] border border-destructive/30 bg-destructive/[0.05] px-6 py-12 text-center">
            <p className="text-[13px] text-destructive">加载失败：{error}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-[12px] transition-colors hover:bg-secondary"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </button>
          </div>
        )}

        {!loading && !error && sites.length === 0 && (
          <div className="mt-5 flex flex-col items-center rounded-[14px] border border-dashed border-border px-6 py-14 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-secondary/50 text-muted-foreground">
              <Rocket className="h-4 w-4" strokeWidth={1.8} />
            </span>
            <p className="mt-3 text-[13px] font-medium">还没有发布任何应用</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
              在项目页点击「发布」，把产物变成一条可分享的链接。
            </p>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="mt-4 rounded-md bg-primary px-3.5 py-2 text-[12px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              回到工作台
            </button>
          </div>
        )}

        {!loading && !error && sites.length > 0 && (
          <div className="mt-5 overflow-hidden rounded-[14px] border border-border bg-card">
            {sites.map((site) => {
              const accent =
                projects.find((project) => project.id === site.projectId)?.accent ?? '#8A8A94';
              const pill = statusPill(site);
              const active = site.status === 'active';
              return (
                <div
                  key={site.projectId}
                  className="flex flex-col gap-3 border-b border-border/60 px-4 py-3.5 last:border-0 sm:flex-row sm:items-center"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border font-mono text-[12px] font-semibold"
                      style={{
                        background: `${accent}18`,
                        borderColor: `${accent}33`,
                        color: accent,
                      }}
                    >
                      {site.projectName.slice(0, 1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="max-w-[240px] truncate text-[13px] font-semibold">
                          {site.title}
                        </h3>
                        <span className="max-w-[220px] truncate font-mono text-[10px] text-muted-foreground/60">
                          {site.slug}
                        </span>
                        <StatusPill tone={pill.tone} label={pill.label} />
                        {site.publishedAt && (
                          <span className="font-mono text-[10px] text-muted-foreground/50">
                            {formatDateTime(site.publishedAt)}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        {site.projectExists ? (
                          <span className="max-w-full truncate font-mono text-[10.5px] text-muted-foreground/75">
                            {site.url}
                          </span>
                        ) : (
                          <span className="font-mono text-[10.5px] text-destructive/80">
                            源项目已删除，链接不再可访问
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-muted-foreground/50">
                          · 共 {site.versionCount} 个发布版本
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 pl-12 sm:pl-0">
                    {site.projectExists ? (
                      <>
                        <button
                          type="button"
                          disabled={!active}
                          onClick={() => window.open(site.url, '_blank', 'noopener,noreferrer')}
                          className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] transition-colors hover:bg-secondary disabled:pointer-events-none disabled:opacity-40"
                        >
                          <ExternalLink className="h-3 w-3" />
                          打开
                        </button>
                        <button
                          type="button"
                          aria-label="复制发布链接"
                          onClick={() => void handleCopy(site.url)}
                          className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] transition-colors hover:bg-secondary"
                        >
                          <Copy className="h-3 w-3" />
                          复制链接
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/project/${site.projectId}?publish=1`)}
                          className="flex items-center gap-1 rounded-md border border-border bg-secondary/50 px-2 py-1 text-[11px] font-medium transition-colors hover:bg-accent"
                        >
                          管理
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(site)}
                        className="flex items-center gap-1 rounded-md border border-destructive/30 px-2 py-1 text-[11px] text-destructive transition-colors hover:bg-destructive/10"
                      >
                        <Trash2 className="h-3 w-3" />
                        删除站点
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <p className="mt-3 font-mono text-[10px] text-muted-foreground/50">
          发布记录与项目草稿相互独立：修改草稿不会影响已上线内容。
        </p>
      </div>

      {confirmDelete && (
        <div className="fixed inset-0 z-50">
          <ConfirmSheet
            title={`删除「${confirmDelete.title}」站点？`}
            description="删除后站点与全部版本记录将被清除，链接永久失效且无法恢复，同时释放该访问路径。"
            confirmLabel="删除站点"
            tone="danger"
            busy={deleting}
            onCancel={() => setConfirmDelete(null)}
            onConfirm={() => void handleDeleteSite()}
          />
        </div>
      )}
    </AppShell>
  );
}
