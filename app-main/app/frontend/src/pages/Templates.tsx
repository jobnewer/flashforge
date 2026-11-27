import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import TemplateCard from '@/components/workbench/TemplateCard';
import { TEMPLATES } from '@/lib/types';
import { cn } from '@/lib/utils';

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'dashboard', label: '数据看板' },
  { id: 'storefront', label: '电商店铺' },
  { id: 'landing', label: '落地页' },
  { id: 'game', label: '小游戏' },
  { id: 'tracker', label: '追踪工具' },
] as const;

export default function Templates() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const navigate = useNavigate();

  const visible = TEMPLATES.filter((template) => filter === 'all' || template.kind === filter);

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[1240px] px-5 pb-16 pt-5 sm:px-8 lg:px-10 lg:pt-7">
        <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span>工作区</span>
          <ChevronRight className="h-3 w-3 text-muted-foreground/40" />
          <span className="text-foreground/85">模板</span>
        </div>

        <div className="mt-7 max-w-[640px]">
          <h1 className="font-display text-[26px] font-semibold leading-tight tracking-[-0.02em] lg:text-[32px]">
            从一个可运行的结构开始
          </h1>
          <p className="mt-2 text-[13px] leading-[1.7] text-muted-foreground">
            每个模板都已经是可交互的真实应用，选择后会带着新的需求重新构建到你自己的工作区。
          </p>
        </div>

        <div className="mt-5 flex flex-wrap gap-1.5">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={cn(
                'rounded-full border px-3 py-1 text-[11.5px] transition-colors',
                filter === item.id
                  ? 'border-primary/35 bg-primary/[0.1] text-primary'
                  : 'border-border bg-secondary/40 text-muted-foreground hover:border-border-strong hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-5 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((template) => (
            <TemplateCard key={template.id} template={template} />
          ))}
        </div>

        <div className="mt-8 rounded-[14px] border border-dashed border-border px-5 py-4">
          <p className="text-[12.5px] text-muted-foreground">
            没有合适的模板？
            <button
              type="button"
              onClick={() => navigate('/')}
              className="ml-1 text-foreground underline decoration-primary/50 underline-offset-4 transition-colors hover:text-primary"
            >
              从一句描述开始
            </button>
          </p>
        </div>
      </div>
    </AppShell>
  );
}