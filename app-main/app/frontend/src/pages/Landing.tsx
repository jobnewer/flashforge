import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Code2,
  LogIn,
  MessageSquare,
  Monitor,
  ShieldCheck,
} from 'lucide-react';
import Logo from '@/components/brand/Logo';
import Composer from '@/components/workbench/Composer';
import AppPreview from '@/components/previews/AppPreview';
import StatusPill from '@/components/workbench/StatusPill';
import ThemeSwitcher from '@/components/theme/ThemeSwitcher';
import { useSession } from '@/contexts/SessionContext';
import { PENDING_PROMPT_KEY } from '@/lib/store';
import { KIND_LABEL, TEMPLATES, type ModelId } from '@/lib/types';
import { cn } from '@/lib/utils';

const FLOW = [
  { no: '01', agent: '产品', title: '拆解需求', body: '把一句话拆成页面、核心交互和数据字段，明确这一版要做到什么程度。' },
  { no: '02', agent: '架构', title: '规划结构', body: '确定组件划分、状态模型和数据流，让生成的代码易读、可继续修改。' },
  { no: '03', agent: '工程', title: '编写界面', body: '输出完整的 React 页面与样式，交互逻辑直接可以运行，而不是静态截图。' },
  { no: '04', agent: '测试', title: '走查验证', body: '按关键路径逐项核对，比如结算金额、胜负判定、表单校验是否正确。' },
];

const FEATURES = [
  { icon: Monitor, title: '真实可交互的预览', body: '生成结果是能点、能输入、能切换的页面，桌面和移动宽度一键切换。' },
  { icon: Code2, title: '生成代码一览无余', body: '每个项目的文件结构和源码都能直接查看，清楚知道应用是怎样构成的。' },
  { icon: MessageSquare, title: '对话式持续迭代', body: '在项目里继续描述修改，智能体会在当前版本的基础上调整。' },
  { icon: ShieldCheck, title: '账号云端同步', body: '登录后项目保存在你的账号下，换一台设备也能接着做。' },
];

const NAV_LINKS = [
  { href: '#flow', label: '构建流程' },
  { href: '#showcase', label: '应用示例' },
  { href: '#features', label: '能力' },
];

export default function Landing() {
  const navigate = useNavigate();
  const { user } = useSession();
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState<ModelId>('atom-pro');
  const [showcaseId, setShowcaseId] = useState(TEMPLATES[0].id);

  const showcase = TEMPLATES.find((item) => item.id === showcaseId) ?? TEMPLATES[0];

  async function startWithLogin(text?: string) {
    if (text) {
      try {
        window.localStorage.setItem(PENDING_PROMPT_KEY, text);
      } catch {
        // storage unavailable: the user can retype the prompt after signing in
      }
    }
    navigate(user ? '/' : '/login');
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-[8px]">
        <div className="mx-auto flex h-14 w-full max-w-[1240px] items-center gap-6 px-5 sm:px-8 lg:px-10">
          <a href="#top" aria-label="闪搭首页" className="rounded-md">
            <Logo />
          </a>
          <nav aria-label="页面导航" className="hidden items-center gap-5 md:flex">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
              >
                {link.label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeSwitcher compact />
            <button
              type="button"
              onClick={() => navigate('/templates')}
              className="hidden rounded-md px-3 py-1.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:block"
            >
              浏览模板
            </button>
            <button
              type="button"
              onClick={() => navigate('/login?mode=register')}
              className="rounded-md border border-border px-3 py-1.5 text-[12.5px] transition-colors hover:bg-secondary"
            >
              注册
            </button>
            <button
              type="button"
              onClick={() => startWithLogin()}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-[12.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
            >
              <LogIn className="h-3.5 w-3.5" strokeWidth={2.2} />
              登录
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="mx-auto grid w-full max-w-[1240px] gap-12 px-5 pb-16 pt-12 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-14 lg:px-10 lg:pb-24 lg:pt-20">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.07] px-2.5 py-1">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              <span className="text-[11px] font-medium tracking-[0.08em] text-primary">AI 应用生成工作台</span>
            </span>
            <h1 className="mt-5 font-display text-[38px] font-semibold leading-[1.1] tracking-[-0.025em] sm:text-[50px] lg:text-[58px]">
              一句话，
              <br />
              生成<span className="text-primary">能运行</span>的应用
            </h1>
            <p className="mt-5 max-w-[540px] text-[14.5px] leading-[1.75] text-muted-foreground">
              描述你想要的产品，智能体团队会完成需求拆解、结构规划、界面编码与走查，几秒后交付一个可以直接交互的版本。
            </p>

            <div className="mt-8 max-w-[600px]">
              <Composer
                value={prompt}
                onChange={setPrompt}
                onSubmit={(text) => startWithLogin(text)}
                model={model}
                onModelChange={setModel}
              />
              <p className="mt-3 text-[11.5px] text-muted-foreground/70">
                生成前需要先登录，你的需求会在登录后自动带回工作台。
              </p>
            </div>
          </div>

          <div className="relative">
            <div className="overflow-hidden rounded-[14px] border border-border bg-canvas shadow-hero">
              <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                <div className="flex gap-1">
                  <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                  <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                  <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                </div>
                <span className="mx-auto truncate font-mono text-[9.5px] text-muted-foreground/70">
                  revenue.atomforge.app
                </span>
                <StatusPill tone="running" label="live" />
              </div>
              <div className="h-[380px] sm:h-[420px]">
                <AppPreview kind="dashboard" name="营收分析看板" accent="#6EA8FE" />
              </div>
            </div>
          </div>
        </section>

        <section id="flow" className="scroll-mt-16 border-t border-border">
          <div className="mx-auto w-full max-w-[1240px] px-5 py-16 sm:px-8 lg:px-10 lg:py-24">
            <div className="max-w-[640px]">
              <span className="label-xs">构建流程</span>
              <h2 className="mt-3 font-display text-[28px] font-semibold leading-tight tracking-[-0.02em] lg:text-[36px]">
                四个智能体，一条完整的流水线
              </h2>
              <p className="mt-3 text-[13.5px] leading-[1.75] text-muted-foreground">
                每一步都有明确的分工和产出，构建过程实时可见，而不是一个看不透的黑箱。
              </p>
            </div>
            <ol className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {FLOW.map((item) => (
                <li key={item.no} className="rounded-[14px] border border-border bg-card p-5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[12px] text-primary">{item.no}</span>
                    <span className="rounded border border-border bg-secondary/50 px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                      {item.agent}智能体
                    </span>
                  </div>
                  <h3 className="mt-6 text-[15px] font-semibold tracking-tight">{item.title}</h3>
                  <p className="mt-2 text-[12.5px] leading-[1.7] text-muted-foreground">{item.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="showcase" className="scroll-mt-16 border-t border-border bg-rail">
          <div className="mx-auto w-full max-w-[1240px] px-5 py-16 sm:px-8 lg:px-10 lg:py-24">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-[600px]">
                <span className="label-xs">应用示例</span>
                <h2 className="mt-3 font-display text-[28px] font-semibold leading-tight tracking-[-0.02em] lg:text-[36px]">
                  看看一句话能生成什么
                </h2>
              </div>
              <p className="max-w-[360px] text-[12.5px] leading-relaxed text-muted-foreground">
                下面每个示例都是真实运行的页面，可以直接在这里点击和操作。
              </p>
            </div>

            <div role="tablist" aria-label="应用示例" className="no-scrollbar mt-8 flex gap-1.5 overflow-x-auto">
              {TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  role="tab"
                  aria-selected={template.id === showcase.id}
                  onClick={() => setShowcaseId(template.id)}
                  className={cn(
                    'shrink-0 rounded-full border px-3.5 py-1.5 text-[12px] transition-colors',
                    template.id === showcase.id
                      ? 'border-primary/40 bg-primary/[0.1] text-primary'
                      : 'border-border bg-secondary/40 text-muted-foreground hover:text-foreground',
                  )}
                >
                  {KIND_LABEL[template.kind]}
                </button>
              ))}
            </div>

            <div className="mt-6 grid gap-6 lg:grid-cols-[0.8fr_1.2fr] lg:items-start">
              <div className="rounded-[14px] border border-border bg-card p-5">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ background: showcase.accent }} />
                  <h3 className="text-[16px] font-semibold tracking-tight">{showcase.name}</h3>
                </div>
                <p className="mt-1.5 text-[12.5px] text-muted-foreground">{showcase.tagline}</p>
                <div className="mt-5 rounded-[10px] border border-border bg-secondary/40 p-3.5">
                  <p className="label-xs">提示词</p>
                  <p className="mt-2 text-[12.5px] leading-[1.75] text-foreground/85">{showcase.prompt}</p>
                </div>
                <button
                  type="button"
                  onClick={() => startWithLogin(showcase.prompt)}
                  className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2.5 text-[12.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
                >
                  用这个需求开始
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.2} />
                </button>
              </div>

              <div className="overflow-hidden rounded-[14px] border border-border bg-canvas">
                <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                  <div className="flex gap-1">
                    <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                    <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                    <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                  </div>
                  <span className="mx-auto truncate font-mono text-[9.5px] text-muted-foreground/70">
                    {showcase.kind}.atomforge.app
                  </span>
                  <StatusPill tone="running" label="live" />
                </div>
                <div className="h-[440px]">
                  <AppPreview key={showcase.id} kind={showcase.kind} name={showcase.name} accent={showcase.accent} />
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="scroll-mt-16 border-t border-border">
          <div className="mx-auto w-full max-w-[1240px] px-5 py-16 sm:px-8 lg:px-10 lg:py-24">
            <div className="max-w-[600px]">
              <span className="label-xs">能力</span>
              <h2 className="mt-3 font-display text-[28px] font-semibold leading-tight tracking-[-0.02em] lg:text-[36px]">
                从想法到可用版本，留在一个工作区里
              </h2>
            </div>
            <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map((feature) => (
                <div key={feature.title} className="rounded-[14px] border border-border bg-card p-5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-md border border-primary/25 bg-primary/[0.08]">
                    <feature.icon className="h-4 w-4 text-primary" strokeWidth={1.8} />
                  </span>
                  <h3 className="mt-5 text-[14.5px] font-semibold tracking-tight">{feature.title}</h3>
                  <p className="mt-2 text-[12.5px] leading-[1.7] text-muted-foreground">{feature.body}</p>
                </div>
              ))}
            </div>

            <div className="mt-14 flex flex-col gap-6 rounded-[18px] border border-primary/25 bg-primary/[0.05] px-6 py-8 sm:px-10 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="font-display text-[24px] font-semibold leading-tight tracking-[-0.02em] lg:text-[30px]">
                  把下一个想法，变成能点开的应用
                </h2>
                <p className="mt-2 text-[13px] text-muted-foreground">登录后即可开始构建，项目自动保存到你的账号。</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => startWithLogin()}
                  className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2.5 text-[13px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
                >
                  登录开始构建
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/templates')}
                  className="rounded-lg border border-border bg-secondary/50 px-4 py-2.5 text-[13px] transition-colors hover:bg-accent"
                >
                  浏览模板
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-3 px-5 py-8 text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-10">
          <Logo muted size={22} />
          <p className="font-mono text-[10.5px] text-muted-foreground/60">© 2026 闪搭 FlashForge</p>
        </div>
      </footer>
    </div>
  );
}
