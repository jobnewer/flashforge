import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import AppPreview from '@/components/previews/AppPreview';
import Logo from '@/components/brand/Logo';
import { useProjectStore } from '@/hooks/useProjectStore';
import { buildSrcDoc } from '@/lib/agent';
import { KIND_LABEL, type Project } from '@/lib/types';

export default function FullPreview() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [project, setProject] = useState<Project | null>(null);
  const [loaded, setLoaded] = useState(false);

  const { store, ready, scopeKey } = useProjectStore();
  const srcDoc = useMemo(() => buildSrcDoc(project?.files ?? []), [project?.files]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoaded(false);
    store
      .get(id)
      .then((found) => {
        if (!cancelled) setProject(found ?? null);
      })
      .catch(() => {
        if (!cancelled) setProject(null);
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, store, ready, scopeKey]);

  if (!loaded) {
    return <div className="min-h-screen bg-canvas-deep" />;
  }

  if (!project) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas-deep px-6 text-center">
        <Logo />
        <p className="text-[13px] text-muted-foreground">找不到该项目，可能已被删除。</p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-[12.5px] font-semibold text-primary-foreground hover:bg-primary-hover"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> 返回工作台
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-canvas-deep">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-3">
        <button
          type="button"
          onClick={() => navigate(`/project/${project.id}`)}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
          返回工作区
        </button>
        <span className="h-3 w-px bg-border" />
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[12px] font-medium">{project.name}</span>
          <span className="shrink-0 font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground/60">
            {KIND_LABEL[project.kind]}
          </span>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <div className="hidden max-w-[260px] items-center gap-1.5 rounded border border-border bg-secondary/30 px-2 py-0.5 sm:flex">
            <ExternalLink className="h-2.5 w-2.5 shrink-0 text-muted-foreground/50" />
            <span className="truncate font-mono text-[9.5px] text-muted-foreground/70">
              {project.name.toLowerCase().replace(/\s+/g, '-')}.atomforge.app
            </span>
          </div>
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 overflow-hidden">
          {srcDoc ? (
            <iframe
              title={project.name}
              srcDoc={srcDoc}
              sandbox="allow-scripts"
              className="h-full w-full border-0 bg-white"
            />
          ) : (
            <AppPreview kind={project.kind} name={project.name} accent={project.accent} />
          )}
        </div>
      </div>
    </div>
  );
}