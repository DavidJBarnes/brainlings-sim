import { useGame, useUi } from '../scene/GameContext';
import { ControlPad } from './ControlPad';

/**
 * A footer for on-screen controls, hidden by default. A tab on a full-width strip opens it; when
 * open it holds the avatar pad (left) and the Brainling pad with grab/drop (right). Keyboard
 * controls work either way.
 */
export function ControlsFooter() {
  const { store } = useGame();
  const open = useUi((s) => s.padsOpen);
  const name = useUi((s) => s.slots[s.activeSlot]?.name ?? 'Brainling');
  return (
    <footer className="pointer-events-auto w-full">
      <div className="flex justify-center">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="controls-footer"
          className="rounded-t-2xl bg-sky-900/85 px-5 py-1.5 text-sm font-bold text-white shadow-lg active:scale-95"
          onClick={() => {
            store.setState({ padsOpen: !open });
          }}
        >
          🎮 {open ? 'Hide controls ▼' : 'Show controls ▲'}
        </button>
      </div>
      {open ? (
        <div
          id="controls-footer"
          role="region"
          aria-label="Controls"
          className="flex items-end justify-between gap-4 bg-sky-900/70 px-3 pb-3 pt-2 backdrop-blur-sm"
        >
          <div className="flex flex-col items-start gap-1">
            <span className="text-xs font-bold uppercase tracking-wide text-rose-200">You · W A D</span>
            <ControlPad who="avatar" />
          </div>
          <div className="flex flex-col items-end gap-1">
            <span className="text-xs font-bold uppercase tracking-wide text-sky-200">
              {name} · ← ↑ → Space
            </span>
            <ControlPad who="brainling" />
          </div>
        </div>
      ) : (
        <div className="h-1.5 bg-sky-900/85" />
      )}
    </footer>
  );
}
