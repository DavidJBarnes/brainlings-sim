import { useGame, useUi } from '../scene/GameContext';

/** A one-time message card (e.g. after an upgrade reset the Brainlings' brains). */
export function Notice() {
  const { store } = useGame();
  const notice = useUi((s) => s.notice);
  if (!notice) return null;
  return (
    <div className="pointer-events-none fixed inset-0 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label="News"
        className="pointer-events-auto w-full max-w-sm rounded-3xl bg-white/95 p-5 text-center shadow-2xl ring-4 ring-sky-300"
      >
        <p className="mb-1 text-4xl">🔭</p>
        <p className="mb-4 font-bold text-slate-700">{notice}</p>
        <button
          type="button"
          className="w-full rounded-2xl bg-sky-500 px-4 py-3 text-lg font-extrabold text-white shadow active:scale-95"
          onClick={() => {
            store.setState({ notice: null });
          }}
        >
          Got it!
        </button>
      </div>
    </div>
  );
}
