import { useNavigate } from 'react-router-dom';
import { ChevronRight, MessageSquare, Sparkles, Users2 } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import StatusPill from '@/components/workbench/StatusPill';

export default function Community() {
  const navigate = useNavigate();

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[1240px] px-5 pb-16 pt-5 sm:px-8 lg:px-10 lg:pt-7">
        <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span>工作区</span>
          <ChevronRight className="h-3 w-3 text-muted-foreground/40" />
          <span className="text-foreground/85">社区</span>
        </div>

        <div className="mt-7 max-w-[620px]">
          <div className="flex items-center gap-2">
            <Users2 className="h-3.5 w-3.5 text-primary" strokeWidth={2} />
            <span className="label-xs">社区</span>
            <StatusPill tone="idle" label="即将开放" />
          </div>
          <h1 className="mt-3 font-display text-[26px] font-semibold leading-tight tracking-[-0.02em] lg:text-[30px]">
            该模块尚未开放
          </h1>
          <p className="mt-2 text-[13px] leading-[1.7] text-muted-foreground">
            社区会用于发布你构建的应用、复用他人的提示词配方，以及查看公开的构建记录。当前版本先把工作区的生成与预览流程打磨完整。
          </p>
        </div>

        <div className="mt-6 grid gap-3 md:grid-cols-3">
          {[
            {
              icon: Sparkles,
              title: '公开配方',
              body: '浏览其他人验证过的提示词结构，一键复制到自己的工作区重新生成。',
            },
            {
              icon: MessageSquare,
              title: '构建讨论',
              body: '在每个公开项目下讨论实现方式，保留决策上下文而不是散落的聊天记录。',
            },
            {
              icon: Users2,
              title: '创作者页面',
              body: '聚合某人发布的项目与模板，方便关注同一方向的构建者。',
            },
          ].map((item) => (
            <div key={item.title} className="rounded-[14px] border border-border bg-card p-4">
              <item.icon className="h-3.5 w-3.5 text-muted-foreground/50" strokeWidth={1.8} />
              <p className="mt-2.5 text-[13px] font-semibold tracking-tight">{item.title}</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 rounded-[14px] border border-dashed border-border px-5 py-4">
          <p className="text-[12.5px] text-muted-foreground">
            在开放前，
            <button
              type="button"
              onClick={() => navigate('/templates')}
              className="mx-1 text-foreground underline decoration-primary/50 underline-offset-4 transition-colors hover:text-primary"
            >
              模板库
            </button>
            已经包含可直接运行的示例项目。
          </p>
        </div>
      </div>
    </AppShell>
  );
}