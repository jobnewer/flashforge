import {
  KIND_ACCENT,
  KIND_LABEL,
  MODELS,
  type BuildAgentRole,
  type BuildStep,
  type ModelId,
  type Project,
  type ProjectFile,
  type ProjectKind,
} from './types';

const KIND_ORDER: ProjectKind[] = ['dashboard', 'storefront', 'landing', 'game', 'tracker'];

const KIND_KEYWORDS: Record<ProjectKind, string[]> = {
  dashboard: [
    '看板', '仪表盘', '仪表板', '数据', '报表', '统计', '分析', '图表', '指标', '营收', '销售',
    'dashboard', 'analytics', 'chart', 'report', 'metrics', 'kpi',
  ],
  storefront: [
    '商店', '店铺', '商城', '电商', '购物车', '商品', '下单', '结算', '订单', '咖啡', '花店', '书店',
    'shop', 'store', 'ecommerce', 'cart', 'checkout', 'product',
  ],
  landing: [
    '落地页', '官网', '介绍页', '宣传', '发布页', '营销', '订阅', '卖点', '首页',
    'landing', 'marketing', 'website', 'subscribe', 'launch',
  ],
  game: [
    '游戏', '小游戏', '棋盘', '井字棋', '对战', '闯关', '得分', '玩',
    'game', 'play', 'puzzle', 'tic', 'score',
  ],
  tracker: [
    '习惯', '打卡', '追踪', '待办', '任务', '清单', '日记', '记录', '健身',
    '计时', '倒计时', '计时器', '时钟', '闹钟', '秒表', '番茄钟', '计算器', '换算',
    'habit', 'tracker', 'todo', 'checklist', 'journal', 'fitness',
    'timer', 'countdown', 'clock', 'alarm', 'stopwatch', 'pomodoro', 'calculator',
  ],
};

const SUBJECTS: { match: string[]; name: string; bare?: boolean }[] = [
  { match: ['咖啡'], name: '砾石咖啡' },
  { match: ['花店', '鲜花'], name: '岸边花房' },
  { match: ['书店', '图书'], name: '折叠书室' },
  { match: ['健身', '运动'], name: '碳素健身' },
  { match: ['烘焙', '面包'], name: '午夜烘焙' },
  { match: ['茶'], name: '白露茶事' },
  { match: ['服装', '服饰'], name: '织线衣橱' },
  { match: ['宠物'], name: '毛球驿站' },
  { match: ['餐厅', '餐饮', 'food'], name: '铸铁厨房' },
  { match: ['旅行', '民宿'], name: '远行记' },
  { match: ['番茄钟', 'pomodoro'], name: '番茄专注', bare: true },
  { match: ['计时器', '倒计时', '秒表', 'timer', 'countdown'], name: '精准计时', bare: true },
  { match: ['时钟', 'clock'], name: '时分时钟', bare: true },
  { match: ['闹钟', 'alarm'], name: '晨间闹钟', bare: true },
  { match: ['计算器', 'calculator'], name: '轻量计算', bare: true },
];

const KIND_SUFFIX: Record<ProjectKind, string> = {
  dashboard: '数据看板',
  storefront: '线上小店',
  landing: '产品官网',
  game: '小游戏',
  tracker: '习惯追踪',
};

export function inferKind(prompt: string): ProjectKind {
  const text = prompt.toLowerCase();
  let best: { kind: ProjectKind; score: number } = { kind: 'landing', score: 0 };

  KIND_ORDER.forEach((kind) => {
    const score = KIND_KEYWORDS[kind].reduce(
      (total, keyword) => (text.includes(keyword.toLowerCase()) ? total + keyword.length : total),
      0,
    );
    if (score > best.score) best = { kind, score };
  });

  return best.score > 0 ? best.kind : 'landing';
}

export function inferName(prompt: string, kind: ProjectKind): string {
  const subject = SUBJECTS.find((item) => item.match.some((word) => prompt.includes(word)));
  if (subject) return subject.bare ? subject.name : `${subject.name}·${KIND_LABEL[kind]}`;
  return `我的${KIND_SUFFIX[kind]}`;
}

export function inferAccent(prompt: string, kind: ProjectKind): string {
  const subject = SUBJECTS.find((item) => item.match.some((word) => prompt.includes(word)));
  if (!subject) return KIND_ACCENT[kind];
  if (subject.name.includes('咖啡')) return '#E9A06B';
  if (subject.name.includes('花')) return '#F0A6C0';
  if (subject.name.includes('咖啡') || subject.name.includes('烘焙')) return '#E9A06B';
  return KIND_ACCENT[kind];
}

const STEP_COPY: Record<ProjectKind, Record<BuildAgentRole, { label: string; detail: string }>> = {
  dashboard: {
    产品: { label: '梳理指标口径', detail: '确定 4 张核心指标卡与 3 组维度拆分' },
    架构: { label: '规划数据模型', detail: '按日聚合的 time series + 渠道枚举' },
    工程: { label: '搭建看板界面', detail: '趋势折线图、渠道占比、活动流水' },
    测试: { label: '校验时间区间切换', detail: '7 / 30 / 90 天数据窗口逐项核对' },
  },
  storefront: {
    产品: { label: '定义购买流程', detail: '浏览 → 加购 → 改数量 → 结算' },
    架构: { label: '设计商品结构', detail: '商品、购物车条目、订单三段状态' },
    工程: { label: '实现店铺页面', detail: '商品网格、购物车抽屉、结算表单' },
    测试: { label: '走通结算路径', detail: '校验运费门槛与订单总额计算' },
  },
  landing: {
    产品: { label: '提炼首屏信息', detail: '一句话卖点 + 三个支撑特性' },
    架构: { label: '规划页面分区', detail: '首屏、特性、价格、订阅四段式' },
    工程: { label: '编写页面与样式', detail: '响应式栅格与订阅表单校验' },
    测试: { label: '检查移动端排版', detail: '375px 宽度下逐段回归' },
  },
  game: {
    产品: { label: '明确对局规则', detail: '轮流出子、三连判定、比分累计' },
    架构: { label: '设计状态机', detail: '棋盘状态、当前玩家、终局判定' },
    工程: { label: '实现对局逻辑', detail: '胜负判定与重开、重置比分' },
    测试: { label: '穷举终局组合', detail: '8 种连线与平局路径逐一验证' },
  },
  tracker: {
    产品: { label: '定义打卡模型', detail: '习惯列表、每日勾选、连续天数' },
    架构: { label: '规划本地状态', detail: '习惯与每日记录分离存储' },
    工程: { label: '实现追踪界面', detail: '新增习惯、打卡、今日进度环' },
    测试: { label: '验证连续天数', detail: '跨日与中断场景回归' },
  },
};

export function buildSteps(kind: ProjectKind, model: ModelId): BuildStep[] {
  const speed = MODELS.find((item) => item.id === model)?.speed ?? 1;
  const roles: BuildAgentRole[] = ['产品', '架构', '工程', '测试'];
  const bases = [1400, 1700, 3200, 1500];

  return roles.map((agent, index) => {
    const copy = STEP_COPY[kind][agent];
    return {
      id: `step-${index + 1}`,
      agent,
      label: copy.label,
      detail: copy.detail,
      durationMs: Math.round(bases[index] * speed),
    };
  });
}

const ACCENT_HEX: Record<ProjectKind, string> = {
  dashboard: '#6EA8FE',
  storefront: '#E9A06B',
  landing: '#F0B429',
  game: '#B9A2FF',
  tracker: '#6EE7B7',
};

function pascal(value: string) {
  return value
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

export function generateFiles(kind: ProjectKind, name: string, accent = ACCENT_HEX[kind]): ProjectFile[] {
  const component = `${pascal(KIND_LABEL[kind]) || 'App'}Page`;
  const shared: ProjectFile[] = [
    {
      path: 'src/App.tsx',
      language: 'tsx',
      content: `import ${component} from './pages/${component}';

export default function App() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <${component} />
    </main>
  );
}`,
    },
    {
      path: 'src/theme.ts',
      language: 'ts',
      content: `export const theme = {
  accent: '${accent}',
  radius: 14,
  font: 'Instrument Sans, system-ui, sans-serif',
} as const;`,
    },
  ];

  const byKind: Record<ProjectKind, ProjectFile[]> = {
    dashboard: [
      {
        path: `src/pages/${component}.tsx`,
        language: 'tsx',
        content: `import { useMemo, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';

const RANGES = [7, 30, 90] as const;

export default function ${component}() {
  const [range, setRange] = useState<(typeof RANGES)[number]>(30);
  const series = useMemo(() => buildSeries(range), [range]);

  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <header className="flex items-end justify-between">
        <div>
          <p className="text-xs uppercase tracking-widest text-slate-500">Revenue</p>
          <h1 className="text-2xl font-semibold">${name}</h1>
        </div>
        <RangeSwitch value={range} onChange={setRange} />
      </header>
      <KpiRow series={series} />
      <section className="mt-8 rounded-2xl border border-white/10 p-6">
        <ResponsiveContainer width="100%" height={280}>
          <AreaChart data={series}>
            <XAxis dataKey="label" hide />
            <Tooltip />
            <Area dataKey="revenue" stroke="${accent}" fill="${accent}22" />
          </AreaChart>
        </ResponsiveContainer>
      </section>
    </div>
  );
}

function buildSeries(days: number) {
  return Array.from({ length: days }, (_, i) => ({
    label: \`D\${i + 1}\`,
    revenue: 4200 + Math.round(Math.sin(i / 3) * 900) + i * 42,
  }));
}

function KpiRow({ series }: { series: { revenue: number }[] }) {
  const total = series.reduce((sum, point) => sum + point.revenue, 0);
  return (
    <dl className="mt-8 grid gap-4 sm:grid-cols-3">
      <Kpi label="总收入" value={\`¥\${total.toLocaleString()}\`} />
      <Kpi label="日均" value={\`¥\${Math.round(total / series.length).toLocaleString()}\`} />
      <Kpi label="区间天数" value={String(series.length)} />
    </dl>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <dt className="text-xs uppercase tracking-widest text-slate-500">{label}</dt>
      <dd className="mt-2 font-mono text-xl">{value}</dd>
    </div>
  );
}

function RangeSwitch(props: { value: number; onChange: (value: 7 | 30 | 90) => void }) {
  return (
    <div className="flex gap-1 rounded-full border border-white/10 p-1">
      {RANGES.map((range) => (
        <button
          key={range}
          onClick={() => props.onChange(range)}
          className={range === props.value ? 'rounded-full px-3 py-1 text-xs' : 'px-3 py-1 text-xs text-slate-400'}
        >
          {range} 天
        </button>
      ))}
    </div>
  );
}`,
      },
    ],
    storefront: [
      {
        path: `src/pages/${component}.tsx`,
        language: 'tsx',
        content: `import { useMemo, useState } from 'react';
import { PRODUCTS, SHIPPING_THRESHOLD, type Product } from '../data/products';

export default function ${component}() {
  const [cart, setCart] = useState<Record<string, number>>({});

  const lines = useMemo(
    () => Object.entries(cart).map(([id, qty]) => ({ product: PRODUCTS.find((p) => p.id === id)!, qty })),
    [cart],
  );
  const subtotal = lines.reduce((sum, line) => sum + line.product.price * line.qty, 0);
  const shipping = subtotal === 0 || subtotal >= SHIPPING_THRESHOLD ? 0 : 12;

  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <h1 className="text-2xl font-semibold">${name}</h1>
      <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {PRODUCTS.map((product) => (
          <li key={product.id} className="overflow-hidden rounded-2xl border border-white/10">
            <div className="h-36" style={{ background: product.tint }} />
            <div className="p-4">
              <p className="font-medium">{product.name}</p>
              <p className="mt-1 text-sm text-slate-400">¥{product.price}</p>
              <button
                className="mt-3 w-full rounded-lg py-2 text-sm"
                style={{ background: '${accent}', color: '#1a1300' }}
                onClick={() => setCart((prev) => ({ ...prev, [product.id]: (prev[product.id] ?? 0) + 1 }))}
              >
                加入购物车
              </button>
            </div>
          </li>
        ))}
      </ul>
      <CartSummary lines={lines} subtotal={subtotal} shipping={shipping} />
    </div>
  );
}

function CartSummary(props: {
  lines: { product: Product; qty: number }[];
  subtotal: number;
  shipping: number;
}) {
  return (
    <aside className="mt-8 rounded-2xl border border-white/10 p-5">
      <p className="text-xs uppercase tracking-widest text-slate-500">购物车</p>
      {props.lines.length === 0 ? (
        <p className="mt-2 text-sm text-slate-400">还没有添加商品</p>
      ) : (
        <ul className="mt-3 space-y-2 text-sm">
          {props.lines.map((line) => (
            <li key={line.product.id} className="flex justify-between">
              <span>{line.product.name} × {line.qty}</span>
              <span className="font-mono">¥{line.product.price * line.qty}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex justify-between border-t border-white/10 pt-3 text-sm">
        <span>运费</span>
        <span className="font-mono">{props.shipping === 0 ? '免运费' : \`¥\${props.shipping}\`}</span>
      </div>
      <p className="mt-3 font-mono text-lg">合计 ¥{props.subtotal + props.shipping}</p>
    </aside>
  );
}`,
      },
      {
        path: 'src/data/products.ts',
        language: 'ts',
        content: `export interface Product {
  id: string;
  name: string;
  price: number;
  tint: string;
}

export const SHIPPING_THRESHOLD = 199;

export const PRODUCTS: Product[] = [
  { id: 'p1', name: '砾石拼配豆 250g', price: 68, tint: '#3a2b23' },
  { id: 'p2', name: '耶加雪菲 浅烘', price: 92, tint: '#4a3a2c' },
  { id: 'p3', name: '哥伦比亚 中烘', price: 78, tint: '#33302a' },
];`,
      },
    ],
    landing: [
      {
        path: `src/pages/${component}.tsx`,
        language: 'tsx',
        content: `import { useState } from 'react';

const FEATURES = [
  { title: '统一工作台', body: '把任务、文档与讨论放进同一个视图。' },
  { title: '异步优先', body: '不打扰的更新，让跨时区协作保持节奏。' },
  { title: '透明进度', body: '任何人随时知道项目走到哪一步。' },
];

export default function ${component}() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'done' | 'error'>('idle');

  function subscribe(event: React.FormEvent) {
    event.preventDefault();
    if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)) {
      setStatus('error');
      return;
    }
    setStatus('done');
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-16">
      <h1 className="max-w-2xl text-4xl font-semibold leading-tight">${name}</h1>
      <p className="mt-4 max-w-xl text-slate-400">
        让团队在一个安静的空间里推进真正重要的工作。
      </p>
      <form onSubmit={subscribe} className="mt-8 flex max-w-md gap-2">
        <input
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@team.com"
          className="w-full rounded-lg border border-white/15 bg-transparent px-3 py-2 text-sm"
        />
        <button className="rounded-lg px-4 py-2 text-sm" style={{ background: '${accent}', color: '#1a1300' }}>
          订阅
        </button>
      </form>
      {status === 'error' && <p className="mt-2 text-sm text-red-400">请输入有效的邮箱地址</p>}
      {status === 'done' && <p className="mt-2 text-sm text-emerald-400">已订阅，欢迎加入</p>}
      <ul className="mt-16 grid gap-5 sm:grid-cols-3">
        {FEATURES.map((feature) => (
          <li key={feature.title} className="rounded-2xl border border-white/10 p-5">
            <p className="font-medium">{feature.title}</p>
            <p className="mt-2 text-sm text-slate-400">{feature.body}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}`,
      },
    ],
    game: [
      {
        path: `src/pages/${component}.tsx`,
        language: 'tsx',
        content: `import { useMemo, useState } from 'react';

type Cell = 'X' | 'O' | null;
const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

function winner(board: Cell[]) {
  for (const [a, b, c] of LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return null;
}

export default function ${component}() {
  const [board, setBoard] = useState<Cell[]>(Array(9).fill(null));
  const [turn, setTurn] = useState<'X' | 'O'>('X');
  const [score, setScore] = useState({ X: 0, O: 0, draw: 0 });
  const [settled, setSettled] = useState(false);

  const result = useMemo(() => winner(board), [board]);

  function play(index: number) {
    if (board[index] || result || settled) return;
    const next = [...board];
    next[index] = turn;
    setBoard(next);
    const won = winner(next);
    if (won) {
      setScore((prev) => ({ ...prev, [won]: prev[won] + 1 }));
      setSettled(true);
    } else if (next.every(Boolean)) {
      setScore((prev) => ({ ...prev, draw: prev.draw + 1 }));
      setSettled(true);
    } else {
      setTurn(turn === 'X' ? 'O' : 'X');
    }
  }

  return (
    <div className="mx-auto max-w-md px-6 py-12 text-center">
      <h1 className="text-2xl font-semibold">${name}</h1>
      <p className="mt-2 text-sm text-slate-400">
        {result ? \`\${result} 获胜\` : settled ? '平局' : \`轮到 \${turn}\`}
      </p>
      <div className="mt-6 grid grid-cols-3 gap-2">
        {board.map((cell, index) => (
          <button
            key={index}
            onClick={() => play(index)}
            className="aspect-square rounded-xl border border-white/10 text-3xl"
            style={{ color: cell === 'X' ? '${accent}' : '#93c5fd' }}
          >
            {cell}
          </button>
        ))}
      </div>
      <p className="mt-5 font-mono text-xs text-slate-500">
        X {score.X} · O {score.O} · 平局 {score.draw}
      </p>
      <button
        onClick={() => { setBoard(Array(9).fill(null)); setTurn('X'); setSettled(false); }}
        className="mt-4 rounded-lg border border-white/15 px-4 py-2 text-sm"
      >
        重新开始
      </button>
    </div>
  );
}`,
      },
    ],
    tracker: [
      {
        path: `src/pages/${component}.tsx`,
        language: 'tsx',
        content: `import { useState } from 'react';

interface Habit { id: string; name: string; streak: number; doneToday: boolean }

export default function ${component}() {
  const [habits, setHabits] = useState<Habit[]>([
    { id: 'h1', name: '阅读 20 分钟', streak: 12, doneToday: false },
    { id: 'h2', name: '晨间拉伸', streak: 4, doneToday: false },
  ]);
  const [draft, setDraft] = useState('');

  const completed = habits.filter((habit) => habit.doneToday).length;
  const progress = habits.length === 0 ? 0 : Math.round((completed / habits.length) * 100);

  return (
    <div className="mx-auto max-w-lg px-6 py-12">
      <h1 className="text-2xl font-semibold">${name}</h1>
      <p className="mt-1 text-sm text-slate-400">今日完成 {progress}%</p>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full" style={{ width: \`\${progress}%\`, background: '${accent}' }} />
      </div>
      <form
        className="mt-6 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          setHabits((prev) => [...prev, { id: \`h\${Date.now()}\`, name: draft.trim(), streak: 0, doneToday: false }]);
          setDraft('');
        }}
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="新增习惯…"
          className="w-full rounded-lg border border-white/15 bg-transparent px-3 py-2 text-sm"
        />
        <button className="rounded-lg px-4 py-2 text-sm" style={{ background: '${accent}', color: '#062a1f' }}>
          添加
        </button>
      </form>
      <ul className="mt-5 space-y-2">
        {habits.map((habit) => (
          <li key={habit.id} className="flex items-center justify-between rounded-xl border border-white/10 p-3">
            <label className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={habit.doneToday}
                onChange={() =>
                  setHabits((prev) =>
                    prev.map((item) =>
                      item.id === habit.id
                        ? { ...item, doneToday: !item.doneToday, streak: item.doneToday ? item.streak - 1 : item.streak + 1 }
                        : item,
                    ),
                  )
                }
              />
              {habit.name}
            </label>
            <span className="font-mono text-xs text-slate-400">{habit.streak} 天</span>
          </li>
        ))}
      </ul>
    </div>
  );
}`,
      },
    ],
  };

  return [...byKind[kind], ...shared];
}

export function createProject(prompt: string, model: ModelId = 'atom-pro'): Project {
  const kind = inferKind(prompt);
  const name = inferName(prompt, kind);
  const accent = inferAccent(prompt, kind);
  const now = Date.now();

  return {
    id: `p_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name,
    prompt,
    kind,
    accent,
    model,
    createdAt: now,
    updatedAt: now,
    files: generateFiles(kind, name, accent),
    messages: [
      { id: 'm1', role: 'user', content: prompt, at: now },
      {
        id: 'm2',
        role: 'assistant',
        content: `已根据需求生成「${name}」。当前版本包含${KIND_LABEL[kind]}的主要交互，可继续提出修改，例如调整配色、增加数据字段或补充一个页面。`,
        at: now,
      },
    ],
    steps: buildSteps(kind, model),
    tokens: 1840 + Math.round(prompt.length * 3.4),
  };
}

/**
 * 登录用户的真实 Agent 项目：先建空壳拿服务端 id，产物由 Agent 事件流回写。
 * name/kind/accent 沿用本地推断，作为项目卡片元数据（技术方案 D6）。
 */
export function createBlankProject(prompt: string, model: ModelId = 'atom-pro'): Project {
  const kind = inferKind(prompt);
  const name = inferName(prompt, kind);
  const accent = inferAccent(prompt, kind);
  const now = Date.now();

  return {
    id: `p_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name,
    prompt,
    kind,
    accent,
    model,
    createdAt: now,
    updatedAt: now,
    files: [],
    messages: [],
    steps: [],
    tokens: 0,
  };
}