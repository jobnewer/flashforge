import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Cpu, FolderOpen, ArrowUpRight } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import StatusPill from '@/components/workbench/StatusPill';
import ThemeSwitcher from '@/components/theme/ThemeSwitcher';
import { useProjectStore } from '@/hooks/useProjectStore';
import { formatDateTime } from '@/lib/store';
import { KIND_LABEL, MODELS, type Project } from '@/lib/types';
import { cn } from '@/lib/utils';

export default function Usage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const navigate = useNavigate();

  const { store, ready, signedIn, scopeKey } = useProjectStore();

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    store
      .list()
      .then((list) => {
        if (!cancelled) setProjects(list);
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, [store, ready, scopeKey]);

  const stats = useMemo(() => {
    const tokens = projects.reduce((sum, project) => sum + project.tokens, 0);
    const files = projects.reduce((sum, project) => sum + project.files.length, 0);
    const models = projects.reduce<Record<string, number>>((acc, project) => {
      const label = MODELS.find((item) => item.id === project.model)?.name ?? project.model;
      acc[label] = (acc[label] ?? 0) + 1;
      return acc;
    }, {});
    return { tokens, files, models };
  }, [projects]);

  const maxTokens = Math.max(1, ...projects.map((project) => project.tokens));

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[1240px] px-5 pb-16 pt-5 sm:px-8 lg:px-10 lg:pt-7">
        <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span>工作区</span>
          <ChevronRight className="h-3 w-3 text-muted-foreground/40" />
          <span className="text-foreground/85">设置与用量</span>
        </div>

        <h1 className="mt-7 font-display text-[26px] font-semibold tracking-[-0.02em] lg:text-[30px]">
          用量概览
        </h1>
        <p className="mt-1.5 text-[12.5px] text-muted-foreground">
          基于{signedIn ? '你账号下' : '本地访客工作区中'}的 {projects.length} 个项目统计，不包含平台账户级计费信息。
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {[
            { label: '累计 tokens', value: stats.tokens.toLocaleString(), icon: Cpu },
            { label: '项目数量', value: String(projects.length), icon: FolderOpen },
            { label: '生成文件', value: String(stats.files), icon: FolderOpen },
          ].map((item) => (
            <div key={item.label} className="rounded-[14px] border border-border bg-card p-4">
              <div className="flex items-center justify-between">
                <span className="label-xs">{item.label}</span>
                <item.icon className="h-3.5 w-3.5 text-muted-foreground/40" strokeWidth={1.8} />
              </div>
              <p className="mt-2 font-mono text-[22px] font-medium tracking-tight">{item.value}</p>
            </div>
          ))}
        </div>

        <section className="mt-7">
          <h2 className="font-display text-[15px] font-semibold tracking-tight">按项目查看</h2>
          {projects.length === 0 ? (
            <div className="mt-3 rounded-[14px] border border-dashed border-border px-6 py-12 text-center text-[12.5px] text-muted-foreground">
              还没有项目记录。
            </div>
          ) : (
            <div className="mt-3 overflow-hidden rounded-[14px] border border-border bg-card">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border">
                    {['项目', '类型', '模型', 'Tokens', '更新时间', ''].map((header) => (
                      <th
                        key={header}
                        className="px-4 py-2 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground/70"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {projects.map((project) => (
                    <tr key={project.id} className="border-b border-border/60 last:border-0">
                      <td className="max-w-[220px] px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => navigate(`/project/${project.id}`)}
                          className="flex items-center gap-2 text-[12.5px] transition-colors hover:text-primary"
                        >
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ background: project.accent }}
                          />
                          <span className="truncate">{project.name}</span>
                        </button>
                      </td>
                      <td className="px-4 py-2.5 text-[11.5px] text-muted-foreground">
                        {KIND_LABEL[project.kind]}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                        {MODELS.find((item) => item.id === project.model)?.name}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px]">
                            {project.tokens.toLocaleString()}
                          </span>
                          <span className="hidden h-1 w-14 overflow-hidden rounded-full bg-secondary sm:block">
                            <span
                              className="block h-full rounded-full"
                              style={{
                                width: `${Math.max(8, Math.round((project.tokens / maxTokens) * 100))}%`,
                                background: project.accent,
                              }}
                            />
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[10.5px] text-muted-foreground/70">
                        {formatDateTime(project.updatedAt)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => navigate(`/project/${project.id}`)}
                          aria-label={`打开 ${project.name}`}
                          className="text-muted-foreground/50 transition-colors hover:text-foreground"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border bg-card p-4">
          <div>
            <h2 className="font-display text-[14px] font-semibold tracking-tight">配色主题</h2>
            <p className="mt-1 text-[12px] text-muted-foreground">选择浅色（白色）、深色，或跟随系统设置，选择会保存在当前浏览器。</p>
          </div>
          <ThemeSwitcher />
        </section>

        <section className="mt-6 rounded-[14px] border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[14px] font-semibold tracking-tight">模型分布</h2>
            <StatusPill tone="idle" label="本地" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {Object.keys(stats.models).length === 0 ? (
              <span className="text-[11.5px] text-muted-foreground">暂无数据</span>
            ) : (
              Object.entries(stats.models).map(([name, count]) => (
                <span
                  key={name}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full border border-border bg-secondary/50 px-2.5 py-1',
                    'font-mono text-[10.5px] text-muted-foreground',
                  )}
                >
                  {name}
                  <span className="text-foreground/80">{count}</span>
                </span>
              ))
            )}
          </div>
        </section>
      </div>
    </AppShell>
  );
}