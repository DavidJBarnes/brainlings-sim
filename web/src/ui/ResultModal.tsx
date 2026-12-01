import { useGame, useUi } from '../scene/GameContext';
import type { TryResult } from '../state/store';

/** Three stars, `filled` of them lit. */
function Stars({ filled }: { filled: number }) {
  return (
    <div className="flex justify-center gap-1 text-4xl" aria-label={`${filled} of 3 stars`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={i < filled ? 'drop-shadow' : 'opacity-25 grayscale'}>
          ⭐
        </span>
      ))}
    </div>
  );
}

/** Title and message for a result. */
function copy(result: TryResult, name: string): { title: string; message: string } {
  if (result.delivered && !result.helped)
    return { title: 'Goal reached!', message: `${name} did it all by itself!` };
  if (result.delivered) {
    return {
      title: 'Goal reached!',
      message: `${name} did it with your help. It's learning from what you did.`,
    };
  }
  if (result.trapped) {
    return {
      title: 'Ouch! A trap!',
      message: `${name} touched a spooky block. Practice or teach it to steer clear.`,
    };
  }
  if (result.timeUp) {
    return {
      title: "Time's up!",
      message: result.helped
        ? `${name} is learning from what you showed it.`
        : `Try again, or teach ${name} some more.`,
    };
  }
  if (result.helped)
    return { title: 'Thanks for helping!', message: `${name} is learning from what you showed it.` };
  return { title: 'Not quite yet', message: `Try again, or teach ${name} some more.` };
}

const LINK = 'text-sm font-bold text-sky-700 underline disabled:opacity-40';

/**
 * The modal every Try ends in. It holds all next-step actions: one big primary button plus small
 * links, so kids never have to choose between two equally loud buttons.
 */
export function ResultModal() {
  const { game } = useGame();
  const result = useUi((s) => s.result);
  const mode = useUi((s) => s.mode);
  const learning = useUi((s) => s.retryAfterTraining);
  const name = useUi((s) => s.slots[s.activeSlot]?.name ?? 'Your Brainling');
  if (!result || mode !== 'try') return null;
  const solo = result.delivered && !result.helped;
  const { title, message } = copy(result, name);

  return (
    <div className="pointer-events-none fixed inset-0 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label={title}
        className="pointer-events-auto w-full max-w-xs rounded-3xl bg-white/95 p-5 text-center shadow-2xl ring-4 ring-amber-300"
      >
        <h2 className="font-display text-2xl font-extrabold text-sky-900">{title}</h2>
        {result.delivered && (
          <>
            <Stars filled={result.stars} />
            <p className="text-sm font-bold text-amber-700">
              +{result.stars} ⭐ · {name} has {result.total} ⭐
            </p>
          </>
        )}
        <p className="my-3 text-slate-700">{message}</p>
        {!result.delivered && result.totalSteps > 1 && (
          <p className="-mt-2 mb-3 text-sm font-bold text-sky-800">
            Steps done: {result.steps} of {result.totalSteps}
          </p>
        )}
        <div className="flex flex-col items-center gap-2">
          {solo ? (
            <button
              type="button"
              disabled={learning}
              className="w-full rounded-2xl bg-amber-400 px-4 py-3 text-lg font-extrabold text-amber-950 shadow active:scale-95 disabled:cursor-wait"
              onClick={() => {
                game.praiseAndRetry();
              }}
            >
              {learning ? <span className="animate-pulse">🧠 Learning…</span> : '⭐ Good job! Try again'}
            </button>
          ) : (
            <button
              type="button"
              className="w-full rounded-2xl bg-sky-500 px-4 py-3 text-lg font-extrabold text-white shadow active:scale-95"
              onClick={() => {
                game.startTry();
              }}
            >
              ▶️ Try again
            </button>
          )}
          {solo && (
            <button
              type="button"
              disabled={learning}
              className={LINK}
              onClick={() => {
                game.startTry();
              }}
            >
              Try again without praising
            </button>
          )}
          <button
            type="button"
            disabled={learning}
            className={LINK}
            onClick={() => {
              game.teachMore();
            }}
          >
            🎓 Teach more
          </button>
          <button
            type="button"
            disabled={learning}
            className={LINK}
            onClick={() => {
              game.setMode('practice');
            }}
          >
            🏋️ Practice
          </button>
        </div>
      </div>
    </div>
  );
}
