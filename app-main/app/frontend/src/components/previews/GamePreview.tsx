import { useMemo, useState } from 'react';
import { RotateCcw, Trophy } from 'lucide-react';

type Cell = 'X' | 'O' | null;

interface Props {
  name: string;
  accent: string;
  compact?: boolean;
}

const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

function findWinner(board: Cell[]): { player: 'X' | 'O'; line: number[] } | null {
  for (const line of LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { player: board[a] as 'X' | 'O', line };
    }
  }
  return null;
}

export default function GamePreview({ name, accent, compact = false }: Props) {
  const [board, setBoard] = useState<Cell[]>(Array(9).fill(null));
  const [turn, setTurn] = useState<'X' | 'O'>('X');
  const [score, setScore] = useState({ X: 0, O: 0, draw: 0 });
  const [history, setHistory] = useState<string[]>([]);

  const result = useMemo(() => findWinner(board), [board]);
  const isDraw = !result && board.every((cell) => cell !== null);

  function play(index: number) {
    if (board[index] || result || isDraw) return;
    const next = [...board];
    next[index] = turn;
    setBoard(next);

    const won = findWinner(next);
    if (won) {
      setScore((prev) => ({ ...prev, [won.player]: prev[won.player] + 1 }));
      setHistory((prev) => [`${won.player} 获胜`, ...prev].slice(0, 3));
    } else if (next.every(Boolean)) {
      setScore((prev) => ({ ...prev, draw: prev.draw + 1 }));
      setHistory((prev) => ['平局', ...prev].slice(0, 3));
    } else {
      setTurn(turn === 'X' ? 'O' : 'X');
    }
  }

  function restart(clearScore = false) {
    setBoard(Array(9).fill(null));
    setTurn('X');
    if (clearScore) {
      setScore({ X: 0, O: 0, draw: 0 });
      setHistory([]);
    }
  }

  const status = result
    ? `${result.player} 获胜`
    : isDraw
      ? '平局'
      : `${turn} 落子`;

  return (
    <div className="flex h-full flex-col bg-[#0E0C16] text-violet-50">
      <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-violet-300/50">local duel</p>
          <h3 className="mt-0.5 text-[14px] font-semibold tracking-tight">{name}</h3>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1">
          <Trophy className="h-3 w-3" style={{ color: accent }} strokeWidth={1.8} />
          <span className="font-mono text-[10px] text-violet-200/70">
            {score.X}:{score.O}
          </span>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center px-5 py-4">
        <div className={compact ? 'w-[168px]' : 'w-[220px]'}>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[10px] text-violet-200/60">{status}</p>
            <div className="flex gap-1">
              {(['X', 'O'] as const).map((player) => (
                <span
                  key={player}
                  className="rounded px-1.5 py-0.5 font-mono text-[9px] transition-colors"
                  style={{
                    background: turn === player && !result && !isDraw ? `${accent}2e` : 'transparent',
                    color: turn === player && !result && !isDraw ? accent : 'rgba(196,181,253,0.45)',
                  }}
                >
                  {player}
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {board.map((cell, index) => {
              const inWinningLine = result?.line.includes(index);
              return (
                <button
                  key={index}
                  type="button"
                  onClick={() => play(index)}
                  aria-label={`格子 ${index + 1}${cell ? `，${cell}` : '，空'}`}
                  className="flex aspect-square items-center justify-center rounded-lg border font-mono text-[22px] font-medium transition-colors"
                  style={{
                    borderColor: inWinningLine ? accent : 'rgba(255,255,255,0.08)',
                    background: inWinningLine ? `${accent}1f` : 'rgba(255,255,255,0.02)',
                    color: cell === 'X' ? accent : '#A5B4FC',
                  }}
                >
                  {cell}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between">
            <p className="font-mono text-[9px] text-violet-300/40">
              胜 {score.X + score.O} · 和 {score.draw}
            </p>
            <button
              type="button"
              onClick={() => restart(false)}
              className="flex items-center gap-1 rounded-md border border-white/12 px-2 py-1 text-[9px] text-violet-100/80 transition-colors hover:border-white/25"
            >
              <RotateCcw className="h-2.5 w-2.5" /> 重开
            </button>
          </div>

          {!compact && history.length > 0 && (
            <ul className="mt-2 space-y-0.5">
              {history.map((entry, index) => (
                <li key={`${entry}-${index}`} className="font-mono text-[9px] text-violet-300/35">
                  · {entry}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}