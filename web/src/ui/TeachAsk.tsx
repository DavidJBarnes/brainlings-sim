import { useGame, useUi } from '../scene/GameContext';

const BIG = 'w-full rounded-2xl px-4 py-3 text-lg font-extrabold shadow active:scale-95';

/** "Did you show Blip how?": a pop-up that ends a Teach demonstration (#148). Kids didn't know to
 *  tap the small ✅, so it asks once the demonstration reaches the goal or the kid stops driving.
 *  Nothing else can be tapped until it's answered. */
export function TeachAsk() {
  const { game } = useGame();
  const ask = useUi((s) => s.teachAsk);
  const name = useUi((s) => s.slots[s.activeSlot]?.name ?? 'your Brainling');
  if (!ask) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-sky-900/40 p-4">
      <div
        role="dialog"
        aria-label="Did you show it?"
        className="w-full max-w-sm rounded-3xl bg-white/95 p-5 text-center shadow-2xl ring-4 ring-amber-300"
      >
        <h2 className="mb-4 font-display text-2xl font-extrabold text-sky-900">Did you show {name} how?</h2>
        <div className="flex flex-col gap-3">
          <button
            type="button"
            className={`${BIG} bg-green-500 text-white`}
            onClick={() => {
              game.teachDone();
            }}
          >
            ✅ Learn it!
          </button>
          <button
            type="button"
            className={`${BIG} bg-slate-200 text-slate-800`}
            onClick={() => {
              game.teachAgain();
            }}
          >
            🔄 Show again
          </button>
        </div>
      </div>
    </div>
  );
}
