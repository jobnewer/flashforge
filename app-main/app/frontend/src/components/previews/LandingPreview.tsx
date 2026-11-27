import { useState } from 'react';
import { ArrowRight, Check, Layers, LineChart, Zap } from 'lucide-react';

interface Props {
  name: string;
  accent: string;
  compact?: boolean;
}

const FEATURES = [
  { icon: Layers, title: '统一工作台', body: '任务、文档与讨论收进同一视图，减少来回切换。' },
  { icon: Zap, title: '异步优先', body: '不打扰的更新节奏，让跨时区团队保持同步。' },
  { icon: LineChart, title: '透明进度', body: '任何人随时知道项目走到哪一步，无需追问。' },
];

const PLANS = [
  { name: '个人', price: '免费', note: '单人项目' },
  { name: '团队', price: '¥49', note: '每人 / 月' },
  { name: '企业', price: '定制', note: '私有部署' },
];

export default function LandingPreview({ name, accent, compact = false }: Props) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'done' | 'error'>('idle');

  function subscribe(event: React.FormEvent) {
    event.preventDefault();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email.trim())) {
      setStatus('error');
      return;
    }
    setStatus('done');
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#0C0C0F] text-neutral-100">
      <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3">
        <div className="flex items-center gap-1.5">
          <div className="h-3 w-3 rotate-45 rounded-[2px]" style={{ background: accent }} />
          <span className="text-[13px] font-semibold tracking-tight">{name}</span>
        </div>
        <div className="flex items-center gap-3 text-[10px] text-neutral-500">
          <span className="hidden sm:inline">特性</span>
          <span className="hidden sm:inline">价格</span>
          <span className="rounded-full px-2.5 py-1 text-[10px] font-medium" style={{ background: accent, color: '#17100A' }}>
            免费开始
          </span>
        </div>
      </div>

      <div className={compact ? 'px-5 py-6' : 'px-6 py-10 lg:px-10 lg:py-14'}>
        <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-neutral-500">
          Collaboration OS
        </p>
        <h3
          className={
            compact
              ? 'mt-2 max-w-lg text-[19px] font-semibold leading-[1.25] tracking-tight'
              : 'mt-3 max-w-xl text-[28px] font-semibold leading-[1.2] tracking-tight lg:text-[34px]'
          }
        >
          让团队在一个安静的空间里
          <span className="relative ml-1 inline-block" style={{ color: accent }}>
            推进工作
          </span>
        </h3>
        <p className={`mt-2.5 max-w-md text-neutral-400 ${compact ? 'text-[10px]' : 'text-[12px] leading-relaxed'}`}>
          减少状态会议与追问，把注意力留给真正需要思考的部分。
        </p>

        <form onSubmit={subscribe} className="mt-4 flex max-w-sm items-center gap-1.5">
          <input
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setStatus('idle');
            }}
            placeholder="you@team.com"
            aria-label="邮箱地址"
            className="min-w-0 flex-1 rounded-md border border-white/12 bg-white/[0.04] px-2.5 py-1.5 text-[10px] text-neutral-100 placeholder:text-neutral-600 focus:border-white/25 focus:outline-none"
          />
          <button
            type="submit"
            className="flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-[10px] font-semibold"
            style={{ background: accent, color: '#17100A' }}
          >
            订阅
            <ArrowRight className="h-3 w-3" />
          </button>
        </form>
        {status === 'error' && <p className="mt-1.5 text-[9px] text-rose-400">请输入有效的邮箱地址</p>}
        {status === 'done' && (
          <p className="mt-1.5 flex items-center gap-1 text-[9px] text-emerald-400">
            <Check className="h-3 w-3" /> 订阅成功，我们会尽快联系你
          </p>
        )}

        <div className={`mt-5 grid gap-2 ${compact ? 'grid-cols-3' : 'grid-cols-3'}`}>
          {FEATURES.map((feature) => (
            <div key={feature.title} className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-2.5">
              <feature.icon className="h-3.5 w-3.5" style={{ color: accent }} strokeWidth={1.8} />
              <p className="mt-1.5 text-[10px] font-medium">{feature.title}</p>
              <p className="mt-0.5 line-clamp-2 text-[9px] leading-snug text-neutral-500">{feature.body}</p>
            </div>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.07] pt-3">
          {PLANS.map((plan) => (
            <div key={plan.name} className="flex items-baseline justify-between gap-1">
              <span className="text-[9px] text-neutral-500">{plan.name}</span>
              <span className="font-mono text-[10px]" style={{ color: plan.name === '团队' ? accent : undefined }}>
                {plan.price}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}