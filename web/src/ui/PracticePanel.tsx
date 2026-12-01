import { useGame, useUi } from '../scene/GameContext';
import { PRACTICE_SESSION_RUNS } from '../state/game';

/** A tiny success-rate line chart, one point per practice chunk. */
function Trend({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 160;
  const h = 40;
  const points = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - v * h}`).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Success over practice">
      <polyline points={points} fill="none" stroke="#22c55e" strokeWidth="3" strokeLinejoin="round" />
    </svg>
  );
}

/** Practice mode: the Brainling trains itself on generated courses while the kid watches it improve. */
export function PracticePanel() {
  const { game } = useGame();
  const practicing = useUi((s) => s.practicing);
  const chunks = useUi((s) => s.practiceChunks);
  const slot = useUi((s) => s.slots[s.activeSlot]);
  const name = slot?.name ?? 'Your Brainling';
  const total = slot?.practiced ?? 0;
  const latest = chunks.at(-1);
  const session = chunks.reduce((n, c) => n + c.runs, 0);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <div className="w-72 rounded-3xl bg-white/95 p-4 text-center shadow-xl ring-4 ring-emerald-300">
      <h2 className="font-display text-xl font-extrabold text-sky-900">
        🏋️ {practicing ? `${name} is practicing` : `${name}'s practice`}
      </h2>
      <p className="text-sm text-slate-600">Goal: bring the ball home 🏠, stay away from spooky blocks 👻</p>
      {practicing && (
        <div className="mx-auto my-2 h-2 w-40 overflow-hidden rounded-full bg-emerald-100" aria-hidden>
          <div className="shimmer h-full w-1/2 rounded-full bg-emerald-400" />
        </div>
      )}
      <p className="font-bold text-slate-800" aria-label="Practice runs">
        {total.toLocaleString()} practice runs
        {practicing && session > 0 ? ` (+${session.toLocaleString()} now)` : ''}
      </p>
      {latest ? (
        <p className="text-sm text-slate-700">
          Latest: brought it home <strong>{pct(latest.success)}</strong> · traps{' '}
          <strong>{pct(latest.traps)}</strong>
        </p>
      ) : (
        <p className="text-sm text-slate-500">
          {practicing ? 'Warming up on new courses…' : 'Ready to practice.'}
        </p>
      )}
      <div className="my-2 flex justify-center">
        <Trend values={chunks.map((c) => c.success)} />
      </div>
      {practicing ? (
        <button
          type="button"
          className="w-full rounded-2xl bg-sky-500 px-4 py-2 text-lg font-extrabold text-white shadow active:scale-95"
          onClick={() => {
            game.stopPractice();
          }}
        >
          ⏸ Stop practicing
        </button>
      ) : (
        <button
          type="button"
          className="w-full rounded-2xl bg-emerald-500 px-4 py-2 text-lg font-extrabold text-white shadow active:scale-95"
          onClick={() => {
            game.startPractice();
          }}
        >
          ▶️ Practice more
        </button>
      )}
      <p className="mt-1 text-xs text-slate-500">
        Stops by itself after {PRACTICE_SESSION_RUNS.toLocaleString()} runs.
      </p>
    </div>
  );
}
