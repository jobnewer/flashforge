import { useState } from 'react';
import { Check, Flame, Plus, Trash2 } from 'lucide-react';

interface Props {
  name: string;
  accent: string;
  compact?: boolean;
}

interface Habit {
  id: string;
  label: string;
  streak: number;
  done: boolean;
}

const INITIAL: Habit[] = [
  { id: 'h1', label: '阅读 20 分钟', streak: 12, done: true },
  { id: 'h2', label: '晨间拉伸', streak: 4, done: false },
  { id: 'h3', label: '写 100 字', streak: 27, done: false },
  { id: 'h4', label: '喝够 2L 水', streak: 8, done: true },
];

export default function TrackerPreview({ name, accent, compact = false }: Props) {
  const [habits, setHabits] = useState<Habit[]>(INITIAL);
  const [draft, setDraft] = useState('');

  const done = habits.filter((habit) => habit.done).length;
  const progress = habits.length === 0 ? 0 : Math.round((done / habits.length) * 100);

  function toggle(id: string) {
    setHabits((prev) =>
      prev.map((habit) =>
        habit.id === id
          ? { ...habit, done: !habit.done, streak: habit.done ? Math.max(0, habit.streak - 1) : habit.streak + 1 }
          : habit,
      ),
    );
  }

  function add(event: React.FormEvent) {
    event.preventDefault();
    const label = draft.trim();
    if (!label) return;
    setHabits((prev) => [...prev, { id: `h${Date.now()}`, label, streak: 0, done: false }]);
    setDraft('');
  }

  function remove(id: string) {
    setHabits((prev) => prev.filter((habit) => habit.id !== id));
  }

  return (
    <div className="flex h-full flex-col bg-[#0A1512] text-emerald-50">
      <div className="flex items-start justify-between border-b border-white/[0.07] px-5 py-3">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-emerald-300/50">daily ritual</p>
          <h3 className="mt-0.5 text-[14px] font-semibold tracking-tight">{name}</h3>
        </div>
        <div className="text-right">
          <p className="font-mono text-[13px] font-medium" style={{ color: accent }}>
            {progress}%
          </p>
          <p className="text-[9px] text-emerald-300/45">
            {done}/{habits.length} 完成
          </p>
        </div>
      </div>

      <div className="px-5 pt-3">
        <div className="h-1 overflow-hidden rounded-full bg-white/[0.07]">
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{ width: `${progress}%`, background: accent }}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
        <ul className={compact ? 'space-y-1.5' : 'space-y-2'}>
          {habits.map((habit) => (
            <li
              key={habit.id}
              className="group flex items-center gap-2.5 rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2"
            >
              <button
                type="button"
                onClick={() => toggle(habit.id)}
                aria-label={`${habit.done ? '取消打卡' : '打卡'}：${habit.label}`}
                aria-pressed={habit.done}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors"
                style={{
                  borderColor: habit.done ? accent : 'rgba(255,255,255,0.2)',
                  background: habit.done ? accent : 'transparent',
                }}
              >
                {habit.done && <Check className="h-2.5 w-2.5" style={{ color: '#04231A' }} strokeWidth={3} />}
              </button>
              <span
                className={`flex-1 truncate text-[11px] transition-colors ${
                  habit.done ? 'text-emerald-200/40 line-through' : 'text-emerald-50/85'
                }`}
              >
                {habit.label}
              </span>
              <span className="flex shrink-0 items-center gap-0.5 font-mono text-[9px] text-emerald-300/45">
                <Flame className="h-2.5 w-2.5" strokeWidth={2} />
                {habit.streak}
              </span>
              {!compact && (
                <button
                  type="button"
                  onClick={() => remove(habit.id)}
                  aria-label={`删除 ${habit.label}`}
                  className="shrink-0 text-emerald-300/25 opacity-0 transition-opacity hover:text-rose-400 group-hover:opacity-100"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
              )}
            </li>
          ))}
          {habits.length === 0 && (
            <li className="py-6 text-center text-[10px] text-emerald-300/40">还没有习惯，先添加一个</li>
          )}
        </ul>
      </div>

      <form onSubmit={add} className="flex items-center gap-1.5 border-t border-white/[0.07] px-5 py-2.5">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="添加新习惯…"
          aria-label="新习惯名称"
          className="min-w-0 flex-1 rounded-md border border-white/12 bg-white/[0.04] px-2 py-1 text-[10px] text-emerald-50 placeholder:text-emerald-300/30 focus:border-white/25 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold disabled:opacity-40"
          style={{ background: accent, color: '#04231A' }}
        >
          <Plus className="h-2.5 w-2.5" /> 添加
        </button>
      </form>
    </div>
  );
}