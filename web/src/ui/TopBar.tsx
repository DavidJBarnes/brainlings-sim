import { useEffect, useRef, useState } from 'react';
import { RaceButton, TrophyBadge } from '../race/Races';
import { StudioButton } from './Studio';
import type { Mode } from '../sim/types';
import { useAccount, type Account } from '../account/Gate';
import { useGame, useUi } from '../scene/GameContext';
import { DEFAULT_VIEW, isTopView, rotateView, toggleTopView, type View } from '../scene/view';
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

/** Whether the kid playing sees a button a grown-up can switch off (#161); all of them outside an
 *  account, e.g. tests of game parts. */
export function allowedControl(account: Account | null, control: 'stop' | 'camera' | 'sound'): boolean {
  if (!account) return true;
  return {
    stop: account.profile.can_stop,
    camera: account.profile.can_camera,
    sound: account.profile.can_sound,
  }[control];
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
  const saveTrouble = useUi((s) => s.saveTrouble);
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
              caption={m.label}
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
        <StudioButton />
        <RaceButton />
        {account?.grownUp && (
          <IconButton
            label="Grown-ups"
            caption="Grown-ups"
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
            caption={account.profile.name}
            tip={`${account.profile.name} is playing. Tap to hand over to someone else.`}
            align="end"
            onClick={account.switchPlayer}
          >
            <span className="relative">
              <span
                className="flex h-8 min-w-8 items-center justify-center rounded-full px-1 text-sm font-extrabold text-white"
                style={{ background: account.profile.colour }}
              >
                {account.profile.name.slice(0, 1).toUpperCase()}
              </span>
              {slot && (
                <span
                  role="img"
                  aria-label={`${slot.name} has ${String(slot.stars)} stars`}
                  className="absolute -right-3 -top-2 min-w-6 rounded-full bg-amber-300 px-1.5 text-center font-display text-sm font-extrabold text-amber-950 shadow ring-2 ring-white"
                >
                  {slot.stars}
                </span>
              )}
              <TrophyBadge />
            </span>
          </IconButton>
        )}
        {account && slot?.iq !== undefined && (
          <button
            type="button"
            aria-label={`${slot.name}'s IQ is ${String(slot.iq)}: see skills`}
            className="rounded-full bg-sky-600 px-2 py-1 font-display text-sm font-extrabold text-white shadow ring-2 ring-white active:scale-95"
            onClick={() => {
              store.setState({ skillsOpen: true });
            }}
          >
            🧠{slot.iq}
          </button>
        )}
        {saveTrouble && (
          <span role="status" className="rounded-full bg-red-500 px-2 py-1 text-xs font-bold text-white">
            {saveTrouble === 'offline' ? '📡 Not saved yet: trying again…' : "⚠️ Something couldn't be saved"}
          </span>
        )}
        <IconButton
          label="Courses"
          caption="Courses"
          tip="Courses: pick a course to play"
          align="end"
          onClick={() => {
            store.setState({ coursesOpen: true });
          }}
        >
          🗺️
        </IconButton>
        {allowedControl(account, 'camera') && <CameraMenu />}
        <FullscreenButton />
        {allowedControl(account, 'sound') && (
          <IconButton
            label={muted ? 'Sound on' : 'Mute'}
            caption="Sound"
            tip={muted ? 'Turn sound on' : 'Turn sound off'}
            align="end"
            onClick={() => {
              store.setState({ muted: !muted });
            }}
          >
            {muted ? '🔇' : '🔊'}
          </IconButton>
        )}
      </div>
    </div>
  );
}

/** One 🎥 button for the camera: a small menu to turn the view, look from above, or reset. */
function CameraMenu() {
  const { store } = useGame();
  const [open, setOpen] = useState(false);
  const topView = useUi((s) => isTopView(s.view));
  const view = (fn: (v: View) => View) => {
    store.setState({ view: fn(store.getState().view) });
  };
  return (
    <div className="relative">
      <IconButton
        label="Camera"
        caption="Camera"
        tip="Camera: turn the view, look from above, or reset. Two fingers (or the right mouse button) also turn it"
        align="end"
        active={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        🎥
      </IconButton>
      {open && (
        <div
          role="menu"
          aria-label="Camera"
          className="absolute right-0 top-full z-[60] mt-2 flex gap-2 rounded-2xl bg-white/95 p-2 shadow-xl"
        >
          <IconButton
            label="Turn view left"
            caption="Turn"
            tip="Turn the view left"
            side="bottom"
            onClick={() => {
              view((v) => rotateView(v, 1));
            }}
          >
            ⟲
          </IconButton>
          <IconButton
            label="Turn view right"
            caption="Turn"
            tip="Turn the view right"
            side="bottom"
            onClick={() => {
              view((v) => rotateView(v, -1));
            }}
          >
            ⟳
          </IconButton>
          <IconButton
            label={topView ? 'Back to the side view' : "Bird's-eye view"}
            caption={topView ? 'Side' : 'Above'}
            tip="Look straight down, like a map. Gaps in walls are easy to spot"
            side="bottom"
            active={topView}
            onClick={() => {
              view(toggleTopView);
            }}
          >
            🦅
          </IconButton>
          <IconButton
            label="Reset view"
            caption="Reset"
            tip="Back to the usual view"
            side="bottom"
            onClick={() => {
              view(() => DEFAULT_VIEW);
              setOpen(false);
            }}
          >
            🎥
          </IconButton>
        </div>
      )}
    </div>
  );
}

/** Whether the page can go full screen here (Chrome, Edge, Android, iPadOS 16.4+; not iPhone). */
export function canFullscreen(): boolean {
  return Boolean(document.fullscreenEnabled);
}

/** ⛶ Full screen: fills the screen with the game, and back (Esc works too). Hidden where the
 *  browser doesn't allow it; "Add to Home Screen" covers iPhones (#157). */
function FullscreenButton() {
  const [full, setFull] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const changed = () => {
      setFull(document.fullscreenElement !== null);
    };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
    };
  }, []);
  if (!canFullscreen()) return null;
  return (
    <IconButton
      label={full ? 'Leave full screen' : 'Full screen'}
      caption={full ? 'Exit' : 'Full'}
      tip={full ? 'Back to the normal window (Esc)' : 'Fill the whole screen with the game'}
      align="end"
      active={full}
      onClick={() => {
        void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(
          () => undefined,
        );
      }}
    >
      ⛶
    </IconButton>
  );
}
