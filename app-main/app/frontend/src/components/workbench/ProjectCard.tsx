import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Pencil } from 'lucide-react';
import AppPreview from '@/components/previews/AppPreview';
import RenameProjectDialog from './RenameProjectDialog';
import StatusPill from './StatusPill';
import { buildSrcDoc } from '@/lib/agent';
import { relativeTime } from '@/lib/store';
import { KIND_LABEL, type Project } from '@/lib/types';

export default function ProjectCard({
  project,
  onRenamed,
}: {
  project: Project;
  /** 重命名成功后回写列表，无需整页重新加载 */
  onRenamed?: (project: Project) => void;
}) {
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);
  const srcDoc = buildSrcDoc(project.files);

  return (
    <article className="group relative">
      <button
        type="button"
        onClick={() => navigate(`/project/${project.id}`)}
        aria-label={`打开项目 ${project.name}`}
        className="block w-full overflow-hidden rounded-[14px] border border-border bg-card text-left transition-all duration-200 ease-workbench hover:border-border-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <div className="relative h-[150px] overflow-hidden border-b border-border bg-canvas">
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-[320px] w-[520px] -translate-x-1/2 -translate-y-1/2 origin-center scale-[0.44] transition-transform duration-300 ease-workbench group-hover:scale-[0.46]">
            <div className="h-[320px] w-[520px] overflow-hidden rounded-lg border border-white/10">
              {srcDoc ? (
                <iframe
                  title={project.name}
                  srcDoc={srcDoc}
                  sandbox="allow-scripts"
                  className="h-full w-full border-0 bg-white"
                />
              ) : (
                <AppPreview
                  kind={project.kind}
                  name={project.name}
                  accent={project.accent}
                  compact
                />
              )}
            </div>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-canvas to-transparent" />
        </div>

        <div className="p-3.5">
          <div className="flex items-start justify-between gap-2">
            <h3 className="truncate text-[14px] font-semibold tracking-tight">{project.name}</h3>
            <StatusPill tone="success" label="已构建" />
          </div>
          <p className="mt-1.5 line-clamp-2 text-[12px] leading-[1.6] text-muted-foreground">
            {project.prompt}
          </p>
          <div className="mt-3 flex items-center justify-between border-t border-border/70 pt-2.5">
            <span className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: project.accent }} />
              {KIND_LABEL[project.kind]}
            </span>
            <span className="font-mono text-[10px] text-muted-foreground/60">
              {relativeTime(project.updatedAt)}
            </span>
          </div>
        </div>
      </button>

      {/* hover / 聚焦时出现在卡片右上：不能嵌在卡片按钮里，所以放在 button 之外的浮层 */}
      <div className="pointer-events-none absolute right-2 top-2 z-10 flex items-center gap-1 opacity-0 transition-opacity duration-200 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
        <button
          type="button"
          onClick={() => setRenaming(true)}
          aria-label={`重命名项目 ${project.name}`}
          title="重命名"
          className="flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-black/60 text-white/80 transition-colors hover:bg-black/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
        >
          <Pencil className="h-3 w-3" strokeWidth={2} />
        </button>
        <span className="flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-black/60 text-white/80">
          <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
        </span>
      </div>

      <RenameProjectDialog
        project={renaming ? project : null}
        onCancel={() => setRenaming(false)}
        onRenamed={(next) => onRenamed?.(next)}
      />
    </article>
  );
}
