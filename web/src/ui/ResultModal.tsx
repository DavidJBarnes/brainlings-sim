import { useGame, useUi } from '../scene/GameContext';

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

/**
 * Small modal after a Try: "Trick completed!" when a ball reached home, "Thanks for helping!" when the
 * kid stepped in without a delivery. Shows the stars earned and one clear next step.
 */
export function ResultModal() {
  const { game } = useGame();
  const result = useUi((s) => s.result);
  const mode = useUi((s) => s.mode);
  const name = useUi((s) => s.slots[s.activeSlot]?.name ?? 'Your Brainling');
  if (!result || mode !== 'try') return null;
  const solo = result.delivered && !result.helped;
  const title = result.delivered ? 'Trick completed!' : 'Thanks for helping!';
  let message = `${name} is learning from what you showed it.`;
  if (solo) message = `${name} did it all by itself!`;
  else if (result.delivered) message = `${name} did it with your help. It's learning from what you did.`;

  return (
    <div className="pointer-events-none fixed inset-0 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label={title}
        className="pointer-events-auto relative w-full max-w-xs rounded-3xl bg-white/95 p-5 text-center shadow-2xl ring-4 ring-amber-300"
      >
        <button
          type="button"
          aria-label="Close"
          className="absolute right-3 top-2 text-xl text-slate-400 hover:text-slate-700"
          onClick={() => {
            game.dismissResult();
          }}
        >
          ✖
        </button>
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
        {solo ? (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              className="rounded-2xl bg-amber-400 px-4 py-3 text-lg font-extrabold text-amber-950 shadow active:scale-95"
              onClick={() => {
                game.goodJob();
                game.dismissResult();
              }}
            >
              ⭐ Good job! Learn from this
            </button>
            <button
              type="button"
              className="text-sm font-bold text-sky-700 underline"
              onClick={() => {
                game.startTry();
              }}
            >
              Try again without praising
            </button>
          </div>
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
      </div>
    </div>
  );
}
