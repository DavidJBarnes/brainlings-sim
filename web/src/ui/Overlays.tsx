import { useEffect, useState } from 'react';
import { useGame, useUi } from '../scene/GameContext';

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

/** Time each step of the get-ready countdown shows (ms): 3, 2, 1, Go! about as long as learning. */
export const GET_READY_STEP_MS = 400;
const STEPS = ['3', '2', '1', 'Go!'];

/** After "Good job! Try again": a big "Learning… 3, 2, 1, Go!" over everything while the Brainling
 *  learns, so the tap gets an answer at once (#171). Then the next Try starts. */
export function GetReady() {
  const { game } = useGame();
  const getReady = useUi((s) => s.getReady);
  const waiting = useUi((s) => s.retryAfterTraining);
  const name = useUi((s) => s.slots[s.activeSlot]?.name ?? 'Your Brainling');
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!getReady) return;
    setStep(0);
    const timers = STEPS.map((_, i) =>
      setTimeout(
        () => {
          if (i < STEPS.length - 1) setStep(i + 1);
          else game.readyToGo();
        },
        GET_READY_STEP_MS * (i + 1),
      ),
    );
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [getReady, game]);
  if (!getReady && !waiting) return null;
  return (
    <div
      role="dialog"
      aria-label="Get ready"
      className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-sky-900/40 font-display"
    >
      <p className="mb-2 rounded-full bg-white/90 px-4 py-1 text-xl font-extrabold text-sky-900">
        🧠 {name} is learning…
      </p>
      <p key={step} className="animate-bounce text-8xl font-extrabold text-white drop-shadow-lg">
        {getReady ? STEPS[step] : 'Almost…'}
      </p>
    </div>
  );
}

/** How long the "IQ went up" banner shows. */
export const IQ_UP_MS = 3500;

/** "🧠 IQ 35 → 42!": a cheerful banner when training made the Brainling smarter (#188). It
 *  doesn't stop the game: it shows at the top for a moment and goes. */
export function IqUp() {
  const { store } = useGame();
  const up = useUi((s) => s.iqUp);
  const name = useUi((s) => s.slots[s.activeSlot]?.name ?? 'Your Brainling');
  useEffect(() => {
    if (!up) return;
    const t = setTimeout(() => {
      store.setState({ iqUp: null });
    }, IQ_UP_MS);
    return () => {
      clearTimeout(t);
    };
  }, [up, store]);
  if (!up) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-40 flex justify-center px-4">
      <div
        role="status"
        aria-label="IQ went up"
        className="rounded-3xl bg-sky-600 px-6 py-3 text-center font-display text-white shadow-2xl ring-4 ring-white"
      >
        <p className="text-3xl font-extrabold">
          🧠 IQ {up.from} → {up.to}!
        </p>
        <p className="font-bold">{name} got smarter!</p>
      </div>
    </div>
  );
}
