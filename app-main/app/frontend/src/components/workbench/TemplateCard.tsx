import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Plus } from 'lucide-react';
import AppPreview from '@/components/previews/AppPreview';
import { KIND_LABEL, type Template } from '@/lib/types';

/**
 * 模板卡片：工作台「从这里开始」与模板页共用。
 * 点击「使用模板」携带 template id 进入构建页——模板自带文件，直接落库，不调用 Agent。
 */
export default function TemplateCard({ template }: { template: Template }) {
  const navigate = useNavigate();

  return (
    <article className="group overflow-hidden rounded-[14px] border border-border bg-card transition-colors duration-150 hover:border-border-strong">
      <div className="relative h-[160px] overflow-hidden border-b border-border bg-canvas">
        <div className="pointer-events-none absolute left-1/2 top-1/2 h-[320px] w-[520px] -translate-x-1/2 -translate-y-1/2 scale-[0.46]">
          <div className="h-[320px] w-[520px] overflow-hidden rounded-lg border border-white/10">
            <AppPreview kind={template.kind} name={template.name} accent={template.accent} compact />
          </div>
        </div>
      </div>

      <div className="p-3.5">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold tracking-tight">{template.name}</h2>
          <span className="mt-0.5 shrink-0 rounded border border-border bg-secondary/50 px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
            {KIND_LABEL[template.kind]}
          </span>
        </div>
        <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
          {template.tagline}
        </p>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() =>
              navigate(
                `/build?template=${encodeURIComponent(template.id)}&prompt=${encodeURIComponent(template.prompt)}&model=atom-pro`,
              )
            }
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-[11.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <Plus className="h-3 w-3" strokeWidth={2.4} />
            使用模板
          </button>
          <button
            type="button"
            onClick={() =>
              navigate(
                `/?prompt=${encodeURIComponent(template.prompt)}&template=${encodeURIComponent(template.id)}`,
              )
            }
            aria-label={`在编辑器中打开 ${template.name}`}
            className="flex h-[30px] w-[30px] items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </article>
  );
}
