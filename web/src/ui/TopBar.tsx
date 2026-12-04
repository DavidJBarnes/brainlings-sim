import { useRef } from 'react';
import type { Mode } from '../sim/types';
import { useAccount, type Account } from '../account/Gate';
import { useGame, useUi } from '../scene/GameContext';
import { DEFAULT_VIEW, isTopView, rotateView, toggleTopView } from '../scene/view';
import { IconButton } from './IconButton';

const MODES: { mode: Mode; icon: string; label: string; tip: string }[] = [
  {
    mode: 'build',
    icon: '🧱',
    label: 'Build',
    tip: 'Build: tap the ground to add things, tap a thing to remove it',
  },
  { mode: 'teach', icon: '🎓', label: 'Teach', tip: 'Teach: drive your Brainling to show it a trick' },
  { mode: 'try', icon: '🚀', label: 'Try', tip: 'Try: watch your Brainling do the trick on its own' },
];

/** Whether the kid playing may use a mode: Try always; Build and Teach when a grown-up turned them
 *  on (all modes outside an account, e.g. tests of game parts). */
export function allowedMode(account: Account | null, mode: Mode): boolean {
  if (!account || mode === 'try') return true;
  return mode === 'build' ? account.profile.can_build : account.profile.can_teach;
}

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
  const saveTrouble = useUi((s) => s.saveTrouble);
  const topView = useUi((s) => isTopView(s.view));
  const slot = useUi((s) => s.slots[s.activeSlot]);
  const account = useAccount();
  const modes = MODES.filter((m) => allowedMode(account, m.mode));
  return (
    <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 p-2">
      <Logo />
      {modes.length > 1 && (
        <nav className="flex gap-2" aria-label="Modes">
          {modes.map((m) => (
            <IconButton
              key={m.mode}
              label={m.label}
              tip={m.tip}
              active={mode === m.mode}
              onClick={() => {
                game.setMode(m.mode);
              }}
            >
              {m.icon}
            </IconButton>
          ))}
        </nav>
      )}
      <div className="flex items-center gap-2">
        {account?.grownUp && (
          <IconButton
            label="Grown-ups"
            tip="Grown-ups: add kids, set up tablets, your family's data (ends this game)"
            align="end"
            onClick={account.toGrownUps}
          >
            👤
          </IconButton>
        )}
        {account && (
          <IconButton
            label={`Switch player (${account.profile.name})`}
            tip={`${account.profile.name} is playing. Tap to hand over to someone else.`}
            align="end"
            onClick={account.switchPlayer}
          >
            <span
              className="flex h-8 min-w-8 items-center justify-center rounded-full px-1 text-sm font-extrabold text-white"
              style={{ background: account.profile.colour }}
            >
              {account.profile.name.slice(0, 1).toUpperCase()}
            </span>
          </IconButton>
        )}
        {saveTrouble && (
          <span role="status" className="rounded-full bg-red-500 px-2 py-1 text-xs font-bold text-white">
            {saveTrouble === 'offline' ? '📡 Not saved yet: trying again…' : "⚠️ Something couldn't be saved"}
          </span>
        )}
        <IconButton
          label="Courses"
          tip="Courses: save this course, or load a saved or starter one"
          align="end"
          onClick={() => {
            store.setState({ coursesOpen: true });
          }}
        >
          🗺️
        </IconButton>
        <IconButton
          label="Brainlings"
          tip="Your Brainlings: switch, hatch a new one, save or load"
          align="end"
          onClick={() => {
            store.setState({ slotsOpen: true });
          }}
        >
          <span className="h-8 w-8 rounded-full border-4 border-white" style={{ background: slot?.color }} />
        </IconButton>
        <IconButton
          label="Turn view left"
          tip="Turn the view. You can also drag with two fingers (or the right mouse button) to look around"
          align="end"
          onClick={() => {
            store.setState({ view: rotateView(store.getState().view, 1) });
          }}
        >
          ⟲
        </IconButton>
        <IconButton
          label="Turn view right"
          tip="Turn the view. You can also drag with two fingers (or the right mouse button) to look around"
          align="end"
          onClick={() => {
            store.setState({ view: rotateView(store.getState().view, -1) });
          }}
        >
          ⟳
        </IconButton>
        <IconButton
          label={topView ? 'Back to the side view' : "Bird's-eye view"}
          tip="Bird's-eye view: look straight down, like a map. Gaps in walls are easy to spot"
          align="end"
          active={topView}
          onClick={() => {
            store.setState({ view: toggleTopView(store.getState().view) });
          }}
        >
          🦅
        </IconButton>
        <IconButton
          label="Reset view"
          tip="Reset the camera. Scroll or pinch to zoom; right-drag or two-finger drag to turn the view"
          align="end"
          onClick={() => {
            store.setState({ view: DEFAULT_VIEW });
          }}
        >
          🎥
        </IconButton>
        <IconButton
          label={glow ? 'Hide brain glow' : 'Show brain glow'}
          tip="Brain glow: see what your Brainling pays attention to in Try"
          align="end"
          active={glow}
          onClick={() => {
            store.setState({ glow: !glow });
          }}
        >
          👁️
        </IconButton>
        <IconButton
          label={muted ? 'Sound on' : 'Mute'}
          tip={muted ? 'Turn sound on' : 'Turn sound off'}
          align="end"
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
