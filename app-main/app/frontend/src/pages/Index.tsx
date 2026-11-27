import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, GitBranch, Loader2, Sparkles } from 'lucide-react';
import Logo from '@/components/brand/Logo';
import { useSession } from '@/contexts/SessionContext';
import { PENDING_PROMPT_KEY } from '@/lib/store';
import Landing from './Landing';
import AppShell from '@/components/layout/AppShell';
import Composer from '@/components/workbench/Composer';
import ProjectCard from '@/components/workbench/ProjectCard';
import TemplateCard from '@/components/workbench/TemplateCard';
import { useProjectStore } from '@/hooks/useProjectStore';
import { TEMPLATES, type ModelId, type Project } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Signed-out visitors see the product landing page; signed-in users get the workbench. */
export default function Index() {
  const { user, loading } = useSession();

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background">
        <Logo />
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="加载中" />
      </div>
    );
  }

  return user ? <Workbench /> : <Landing />;
}

function Workbench() {
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState<ModelId>('atom-pro');
  const [projects, setProjects] = useState<Project[]>([]);
  /** 下方区块的 tab：最近项目 / 模板 */
  const [panel, setPanel] = useState<'projects' | 'templates'>('projects');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { store, ready, scopeKey } = useProjectStore();
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoaded(false);
    store
      .list()
      .then((list) => {
        if (cancelled) return;
        setProjects(list);
        setLoadError('');
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [store, ready, scopeKey]);

  useEffect(() => {
    const preset = searchParams.get('prompt');
    if (preset) {
      setPrompt(preset);
      return;
    }
    try {
      const pending = window.localStorage.getItem(PENDING_PROMPT_KEY);
      if (pending) {
        setPrompt(pending);
        window.localStorage.removeItem(PENDING_PROMPT_KEY);
      }
    } catch {
      // storage unavailable: nothing to restore
    }
  }, [searchParams]);

  function startBuild(text: string, nextModel: ModelId = model) {
    const templateId = searchParams.get('template');
    const templateQuery = templateId ? `&template=${encodeURIComponent(templateId)}` : '';
    navigate(`/build?prompt=${encodeURIComponent(text)}&model=${nextModel}${templateQuery}`);
  }

  const totalTokens = projects.reduce((sum, project) => sum + project.tokens, 0);

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[1240px] px-5 pb-16 pt-5 sm:px-8 lg:px-10 lg:pt-7">
        <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span className="text-[16px]">工作区</span>
          <ChevronRight className="h-3 w-3 text-muted-foreground/40" />
          <span className="text-[16px] text-foreground/85">新建项目</span>
          <div className="ml-auto hidden items-center gap-3 sm:flex">
            <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground/70">
              <GitBranch className="h-3 w-3" strokeWidth={1.8} />
              main
            </span>
            <span className="h-3 w-px bg-border" />
            <span className="font-mono text-[10.5px] text-muted-foreground/70">
              {totalTokens.toLocaleString()} tokens
            </span>
          </div>
        </div>

        <section className="pt-8 lg:pt-12">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-primary" strokeWidth={2} />
            <span className="label-xs">AI 应用生成工作台</span>
          </div>
          <h1 className="mt-3 max-w-none font-display text-[44px] font-semibold leading-[1.12] tracking-[-0.02em]">
            今天想构建<span className="text-primary">什么应用</span>？
          </h1>
          <p className="mt-2.5 max-w-[620px] text-[13px] leading-[1.7] text-muted-foreground">
            用一段话描述需求，三个智能体会同步完成产品拆解、架构设计与界面编码，几秒后你就能看到一个可直接交互的版本。
          </p>

          <div className="mt-5 lg:mt-7 lg:max-w-[860px]">
            <Composer
              value={prompt}
              onChange={setPrompt}
              onSubmit={startBuild}
              model={model}
              onModelChange={setModel}
              autoFocus
            />
          </div>
        </section>

        <section className="mt-10 lg:mt-14">
          <div className="flex items-baseline justify-between gap-3">
            <div role="tablist" aria-label="最近项目与模板" className="flex items-baseline gap-5">
              <button
                type="button"
                role="tab"
                aria-selected={panel === 'projects'}
                onClick={() => setPanel('projects')}
                className={cn(
                  'flex items-baseline gap-1.5 border-b-2 pb-1.5 font-display text-[15px] font-semibold tracking-tight transition-colors',
                  panel === 'projects'
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                最近项目
                <span className="font-mono text-[10.5px] font-normal text-muted-foreground/60">
                  {projects.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={panel === 'templates'}
                onClick={() => setPanel('templates')}
                className={cn(
                  'flex items-baseline gap-1.5 border-b-2 pb-1.5 font-display text-[15px] font-semibold tracking-tight transition-colors',
                  panel === 'templates'
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                从这里开始
                <span className="label-xs">模板</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => navigate('/templates')}
              className="flex items-center gap-1 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
            >
              浏览全部模板
              <ChevronRight className="h-3 w-3" />
            </button>
          </div>

          {panel === 'projects' ? (
            projects.length === 0 ? (
              <div className="mt-4 rounded-[14px] border border-dashed border-border px-6 py-12 text-center">
                <p className={loadError ? 'text-[13px] text-destructive' : 'text-[13px] text-muted-foreground'}>
                  {loadError
                    ? `加载失败：${loadError}`
                    : !loaded
                      ? '正在加载项目…'
                      : '还没有项目。在上方输入描述，或从模板开始。'}
                </p>
                {loaded && !loadError && (
                  <button
                    type="button"
                    onClick={() => setPanel('templates')}
                    className="mt-3 inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-[12px] transition-colors hover:bg-secondary"
                  >
                    浏览模板
                    <ChevronRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-4 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                {projects.slice(0, 6).map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    onRenamed={(next) =>
                      setProjects((prev) => prev.map((item) => (item.id === next.id ? next : item)))
                    }
                  />
                ))}
              </div>
            )
          ) : (
            <div className="mt-4 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
              {TEMPLATES.map((template) => (
                <TemplateCard key={template.id} template={template} />
              ))}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}