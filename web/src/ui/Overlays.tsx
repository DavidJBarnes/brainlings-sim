import { useEffect, useState } from 'react';
import { useUi } from '../scene/GameContext';

const PIECES = Array.from({ length: 60 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: (i % 10) * 0.05,
  color: ['#ff7a59', '#ffc93c', '#4cd28b', '#3fa7ff', '#a77bff', '#ff6fb5'][i % 6],
  rotate: (i * 47) % 360,
}));

/** A burst of confetti each time the celebrate counter increases. */
export function Confetti() {
  const celebrate = useUi((s) => s.celebrate);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (celebrate === 0) return;
    setShown(celebrate);
    const t = setTimeout(() => {
      setShown(0);
    }, 2200);
    return () => {
      clearTimeout(t);
    };
  }, [celebrate]);
  if (shown === 0) return null;
  return (
    <div data-testid="confetti" className="pointer-events-none fixed inset-0 overflow-hidden" key={shown}>
      {PIECES.map((p, i) => (
        <span
          key={i}
          className="confetti-piece absolute top-0 block h-3 w-2 rounded-sm"
          style={{
            left: `${p.left}%`,
            background: p.color,
            animationDelay: `${p.delay}s`,
            rotate: `${p.rotate}deg`,
          }}
        />
      ))}
    </div>
  );
}

/** A small "thinking" shimmer while the Brainling trains. */
export function Thinking() {
  const training = useUi((s) => s.training);
  if (!training) return null;
  return (
    <div
      role="status"
      aria-label="Thinking"
      className="pointer-events-none mx-auto mt-1 h-3 w-40 overflow-hidden rounded-full bg-white/70 shadow"
    >
      <div className="shimmer h-full w-1/2 rounded-full bg-gradient-to-r from-sky-300 via-fuchsia-400 to-amber-300" />
    </div>
  );
}
