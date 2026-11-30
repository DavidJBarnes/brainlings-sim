import { useUi } from '../scene/GameContext';
import { Tip } from './Tip';

const R = 24;
const CIRCUMFERENCE = 2 * Math.PI * R;

/** The Try countdown: a ring that empties as time runs out, paused while the kid helps. */
export function TryTimer() {
  const left = useUi((s) => s.ticksLeft);
  const limit = useUi((s) => s.tryLimit);
  const paused = useUi((s) => s.wheel);
  const secs = Math.ceil(left / 10);
  const urgent = secs <= 10;
  const fraction = limit > 0 ? left / limit : 0;
  let color = '#22c55e';
  if (paused) color = '#38bdf8';
  else if (urgent) color = '#ef4444';
  else if (secs <= 20) color = '#f59e0b';

  return (
    <Tip
      text={
        paused
          ? 'The clock waits while you help'
          : 'Time left for this try. The clock stops while you take the wheel.'
      }
      side="top"
    >
      <div
        role="timer"
        aria-label={`${secs} seconds left${paused ? ', paused' : ''}`}
        className={`relative flex h-14 w-14 items-center justify-center rounded-full bg-white/90 shadow-md ${
          urgent && !paused ? 'animate-pulse' : ''
        }`}
      >
        <svg viewBox="0 0 56 56" className="absolute inset-0 -rotate-90">
          <circle cx="28" cy="28" r={R} fill="none" stroke="#e2e8f0" strokeWidth="5" />
          <circle
            cx="28"
            cy="28"
            r={R}
            fill="none"
            stroke={color}
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - fraction)}
            className="transition-[stroke-dashoffset] duration-100"
          />
        </svg>
        <span className="relative text-lg font-extrabold" style={{ color }}>
          {paused ? '⏸' : secs}
        </span>
      </div>
    </Tip>
  );
}
