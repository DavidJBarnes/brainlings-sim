import { useRef } from 'react';
import type { Mode } from '../sim/types';
import { useGame, useUi } from '../scene/GameContext';
import { IconButton } from './IconButton';

const MODES: { mode: Mode; icon: string; label: string }[] = [
  { mode: 'build', icon: '🧱', label: 'Build' },
  { mode: 'teach', icon: '🎓', label: 'Teach' },
  { mode: 'try', icon: '🚀', label: 'Try' },
];

/** Long-press duration that opens the parent panel. */
export const LONG_PRESS_MS = 2000;

/** The logo; a 2 s long-press opens the hidden parent panel. */
function Logo() {
  const { store } = useGame();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <div
      data-testid="logo"
      className="select-none font-display text-2xl font-extrabold text-sky-900 drop-shadow"
      onPointerDown={() => {
        cancel();
        timer.current = setTimeout(() => {
          store.setState({ parentOpen: true });
        }, LONG_PRESS_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
    >
      🧠 Brainlings
    </div>
  );
}

/** Top bar: logo, mode bar, slot, mute, glow and save indicator. */
export function TopBar() {
  const { game, store } = useGame();
  const mode = useUi((s) => s.mode);
  const muted = useUi((s) => s.muted);
  const glow = useUi((s) => s.glow);
  const saveOk = useUi((s) => s.saveOk);
  const slot = useUi((s) => s.slots[s.activeSlot]);
  return (
    <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 p-2">
      <Logo />
      <nav className="flex gap-2" aria-label="Modes">
        {MODES.map((m) => (
          <IconButton
            key={m.mode}
            label={m.label}
            active={mode === m.mode}
            onClick={() => {
              game.setMode(m.mode);
            }}
          >
            {m.icon}
          </IconButton>
        ))}
      </nav>
      <div className="flex items-center gap-2">
        {!saveOk && (
          <span title="Not saved" className="rounded-full bg-red-500 px-2 py-1 text-xs font-bold text-white">
            not saved
          </span>
        )}
        <IconButton
          label="Brainlings"
          onClick={() => {
            store.setState({ slotsOpen: true });
          }}
        >
          <span className="h-8 w-8 rounded-full border-4 border-white" style={{ background: slot?.color }} />
        </IconButton>
        <IconButton
          label={glow ? 'Hide brain glow' : 'Show brain glow'}
          active={glow}
          onClick={() => {
            store.setState({ glow: !glow });
          }}
        >
          👁️
        </IconButton>
        <IconButton
          label={muted ? 'Sound on' : 'Mute'}
          onClick={() => {
            store.setState({ muted: !muted });
          }}
        >
          {muted ? '🔇' : '🔊'}
        </IconButton>
      </div>
    </div>
  );
}
