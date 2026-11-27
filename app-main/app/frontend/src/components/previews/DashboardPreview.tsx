import { useMemo, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';

const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];

interface Props {
  name: string;
  accent: string;
  compact?: boolean;
}

function buildSeries(days: Range) {
  return Array.from({ length: days }, (_, index) => {
    const wave = Math.sin(index / 3.1) * 820 + Math.cos(index / 1.7) * 260;
    return {
      label: `D${index + 1}`,
      revenue: Math.round(5200 + wave + index * 38 + (index % 7 === 0 ? -640 : 0)),
      visits: Math.round(2100 + wave * 0.5 + index * 21),
    };
  });
}

const CHANNELS = [
  { name: '自然搜索', value: 38, color: '#6EA8FE' },
  { name: '直接访问', value: 27, color: '#8B7CF6' },
  { name: '内容推荐', value: 21, color: '#5BC8C4' },
  { name: '付费投放', value: 14, color: '#F0B429' },
];

const ACTIVITY = [
  { text: '企业版年付订单 #4821', meta: '¥38,400', tone: 'up' },
  { text: '团队版月付订单 #4820', meta: '¥1,296', tone: 'up' },
  { text: '退款处理 #4798', meta: '-¥399', tone: 'down' },
  { text: '个人版年付订单 #4797', meta: '¥1,188', tone: 'up' },
];

export default function DashboardPreview({ name, accent, compact = false }: Props) {
  const [range, setRange] = useState<Range>(30);
  const series = useMemo(() => buildSeries(range), [range]);

  const total = series.reduce((sum, point) => sum + point.revenue, 0);
  const visits = series.reduce((sum, point) => sum + point.visits, 0);
  const conversion = ((total / Math.max(visits, 1)) * 0.42).toFixed(2);

  return (
    <div className="flex h-full flex-col bg-[#0B1220] text-slate-100">
      <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3.5">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Revenue Overview</p>
          <h3 className="mt-0.5 text-[15px] font-semibold tracking-tight">{name}</h3>
        </div>
        <div className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] p-0.5">
          {RANGES.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setRange(item)}
              className={`rounded-full px-2.5 py-1 font-mono text-[10px] transition-colors ${
                item === range ? 'bg-white/10 text-white' : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              {item}D
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2.5 px-5 py-3.5">
        {[
          { label: '总收入', value: `¥${total.toLocaleString()}` },
          { label: '访问量', value: visits.toLocaleString() },
          { label: '转化率', value: `${conversion}%` },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
            <p className="text-[10px] text-slate-500">{kpi.label}</p>
            <p className="mt-1 font-mono text-[13px] font-medium tracking-tight">{kpi.value}</p>
          </div>
        ))}
      </div>

      <div className="min-h-0 flex-1 px-2">
        {compact ? (
          <div className="flex h-full items-end gap-1 px-3 pb-4">
            {series.slice(-24).map((point, index) => (
              <div
                key={point.label}
                className="flex-1 rounded-t-[2px]"
                style={{
                  height: `${28 + ((point.revenue - 4000) / 6200) * 62}%`,
                  background: index > 18 ? accent : `${accent}55`,
                }}
              />
            ))}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 8, right: 12, bottom: 0, left: 12 }}>
              <defs>
                <linearGradient id="dashFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={accent} stopOpacity={0.34} />
                  <stop offset="100%" stopColor={accent} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="label" hide />
              <Tooltip
                contentStyle={{
                  background: '#111a2b',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: 8,
                  fontSize: 11,
                  fontFamily: 'JetBrains Mono, monospace',
                }}
                labelStyle={{ color: '#94a3b8', fontSize: 10 }}
                formatter={(value: number) => [`¥${value.toLocaleString()}`, '营收']}
              />
              <Area
                type="monotone"
                dataKey="revenue"
                stroke={accent}
                strokeWidth={1.6}
                fill="url(#dashFill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 border-t border-white/[0.07] px-5 py-3.5">
        <div>
          <p className="mb-2 text-[10px] uppercase tracking-wider text-slate-500">流量来源</p>
          <ul className="space-y-1.5">
            {CHANNELS.map((channel) => (
              <li key={channel.name} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: channel.color }} />
                <span className="flex-1 text-[10px] text-slate-400">{channel.name}</span>
                <span className="font-mono text-[10px] text-slate-500">{channel.value}%</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="mb-2 text-[10px] uppercase tracking-wider text-slate-500">最近活动</p>
          <ul className="space-y-1.5">
            {ACTIVITY.slice(0, compact ? 2 : 4).map((item) => (
              <li key={item.text} className="flex items-center justify-between gap-2">
                <span className="truncate text-[10px] text-slate-400">{item.text}</span>
                <span
                  className={`shrink-0 font-mono text-[10px] ${
                    item.tone === 'up' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {item.meta}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}