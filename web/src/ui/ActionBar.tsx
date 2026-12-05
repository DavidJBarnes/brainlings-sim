import { useEffect } from 'react';
import { TICKS_PER_SECOND, TRY_SECONDS_MAX, TRY_SECONDS_MIN, TRY_SECONDS_STEP } from '../state/game';
import type { ObjectKind } from '../sim/types';
import { COLOURS, SYMBOLS } from '../state/goal';
import { useAccount } from '../account/Gate';
import { useGame, useUi } from '../scene/GameContext';
import { allowedControl } from './TopBar';
import { IconButton } from './IconButton';
import { TryTimer } from './TryTimer';

const PALETTE: { kind: ObjectKind; icon: string; label: string; tip: string }[] = [
  { kind: 'wall', icon: '🧱', label: 'Wall', tip: 'Wall: blocks the way' },
  { kind: 'ball', icon: '🔴', label: 'Ball', tip: 'Ball: something to grab and carry (up to 3)' },
  { kind: 'home_pad', icon: '🏠', label: 'Home', tip: 'Home pad: a place to bring things (up to 3)' },
  {
    kind: 'door',
    icon: '🚪',
    label: 'Door',
    tip: 'Door: a wall that opens when a goal step is done (up to 6)',
  },
  { kind: 'spooky', icon: '👻', label: 'Spooky', tip: 'Spooky block: something to stay away from' },
];

/** Small round choice button for a colour or symbol. */
function Choice({
  label,
  icon,
  active,
  onPick,
}: {
  label: string;
  icon: string;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-xl shadow active:scale-95 ${
        active ? 'ring-4 ring-amber-400' : ''
      }`}
      onClick={onPick}
    >
      {icon}
    </button>
  );
}

/** Mode-specific actions: the Build palette, Teach's Done, Try's Go/Stop and Good job. */
export function ActionBar() {
  const { game, store } = useGame();
  const account = useAccount();
  const mode = useUi((s) => s.mode);
  const palette = useUi((s) => s.palette);
  const ballColour = useUi((s) => s.ballColour);
  const padSymbol = useUi((s) => s.padSymbol);
  const recording = useUi((s) => s.recording);
  const goalSetting = useUi((s) => s.goalSetting);
  const tryActive = useUi((s) => s.tryActive);
  const training = useUi((s) => s.training);
  const helped = useUi((s) => s.helped);

  if (mode === 'build') {
    const ballIcon = COLOURS.find((c) => c.colour === ballColour)?.icon ?? '🔴';
    return (
      <div className="flex flex-col items-center gap-2">
        <BuildHint />
        {palette === 'ball' && (
          <div className="flex gap-2" role="group" aria-label="Ball colour">
            {COLOURS.map((c) => (
              <Choice
                key={c.colour}
                label={`${c.label} ball`}
                icon={c.icon}
                active={ballColour === c.colour}
                onPick={() => {
                  store.setState({ ballColour: c.colour });
                }}
              />
            ))}
          </div>
        )}
        {palette === 'home_pad' && (
          <div className="flex gap-2" role="group" aria-label="Home symbol">
            {SYMBOLS.map((m) => (
              <Choice
                key={m.symbol}
                label={`${m.label} home`}
                icon={m.icon}
                active={padSymbol === m.symbol}
                onPick={() => {
                  store.setState({ padSymbol: m.symbol });
                }}
              />
            ))}
          </div>
        )}
        <div className="flex gap-2" aria-label="Palette">
          {PALETTE.map((p) => (
            <IconButton
              key={p.kind}
              label={p.label}
              tip={p.tip}
              side="top"
              active={palette === p.kind}
              onClick={() => {
                store.setState({ palette: p.kind });
              }}
            >
              {p.kind === 'ball' ? ballIcon : p.icon}
            </IconButton>
          ))}
          <span className="mx-1 w-px self-stretch bg-white/60" aria-hidden />
          <TimeControl />
          <IconButton
            label="New course"
            caption="New"
            tip="New course: start again from an empty field"
            side="top"
            onClick={() => {
              game.askNewCourse();
            }}
          >
            🆕
          </IconButton>
          <IconButton
            label="Set goal"
            caption="Set goal"
            tip="Set goal: show your Brainling what it should do on this course"
            side="top"
            onClick={() => {
              game.startGoal();
            }}
          >
            🎯
          </IconButton>
        </div>
      </div>
    );
  }
  if (mode === 'teach' && goalSetting) {
    return (
      <div className="flex items-center gap-2">
        <p className="rounded-2xl bg-white/90 px-3 py-2 text-center text-sm font-bold text-sky-900 shadow">
          🎯 Show the goal: drive and put the balls where they belong. A ball on a home pad opens the nearest
          door.
        </p>
        <IconButton
          label="That's the goal"
          caption="That's the goal!"
          tip="Done showing: see the goal in words"
          side="top"
          onClick={() => {
            game.goalDone();
          }}
        >
          ✅
        </IconButton>
        <IconButton
          label="Cancel goal"
          caption="Cancel"
          tip="Stop setting the goal"
          side="top"
          onClick={() => {
            game.setMode('build');
          }}
        >
          ✖️
        </IconButton>
      </div>
    );
  }
  if (mode === 'teach') {
    return (
      <div className="flex items-center gap-2">
        {recording && (
          <span className="animate-pulse text-3xl" title="Recording">
            🔴
          </span>
        )}
        <IconButton
          label="Done"
          caption="Done & learn"
          tip="Done: finish showing, then your Brainling learns from it"
          side="top"
          disabled={!recording || training}
          onClick={() => {
            game.teachDone();
          }}
        >
          ✅
        </IconButton>
      </div>
    );
  }
  // Between Tries every next step lives in the result modal, so only Stop shows here (if allowed).
  if (!tryActive) return null;
  return (
    <div className="flex items-start gap-2">
      <TryTimer />
      {allowedControl(account, 'stop') && (
        <IconButton
          label="Stop"
          caption={helped ? 'Stop & learn my help' : 'Stop'}
          tip={
            helped
              ? 'Stop: your Brainling learns from the part you drove'
              : 'Stop this try and see how it did'
          }
          side="top"
          onClick={() => {
            game.stopTry();
          }}
        >
          ⏹️
        </IconButton>
      )}
    </div>
  );
}

/** How long a Build message stays up. */
export const HINT_MS = 3500;

/** A short Build message (e.g. a full course), which goes away by itself. */
function BuildHint() {
  const { store } = useGame();
  const hint = useUi((s) => s.buildHint);
  useEffect(() => {
    if (!hint) return;
    const t = window.setTimeout(() => {
      store.setState({ buildHint: null });
    }, HINT_MS);
    return () => {
      window.clearTimeout(t);
    };
  }, [hint, store]);
  if (!hint) return null;
  return (
    <p role="status" className="rounded-2xl bg-amber-100 px-3 py-2 text-sm font-bold text-amber-900 shadow">
      ✋ {hint}
    </p>
  );
}

/** Build: the course's Try time limit in seconds, with − and +. */
function TimeControl() {
  const { game } = useGame();
  const seconds = useUi((s) => Math.round(s.tryLimit / TICKS_PER_SECOND));
  const step = (by: number) => {
    game.changeTryTime(by);
  };
  return (
    <div className="flex flex-col items-center">
      <div
        className="flex items-center gap-1 rounded-2xl bg-white/90 px-1 shadow"
        role="group"
        aria-label="Try time"
      >
        <button
          type="button"
          aria-label="Less time"
          disabled={seconds <= TRY_SECONDS_MIN}
          className="px-2 text-xl font-extrabold text-sky-900 disabled:opacity-30"
          onClick={() => {
            step(-TRY_SECONDS_STEP);
          }}
        >
          −
        </button>
        <span className="min-w-16 text-center font-bold text-sky-900" aria-live="polite">
          ⏱️ {seconds} s
        </span>
        <button
          type="button"
          aria-label="More time"
          disabled={seconds >= TRY_SECONDS_MAX}
          className="px-2 text-xl font-extrabold text-sky-900 disabled:opacity-30"
          onClick={() => {
            step(TRY_SECONDS_STEP);
          }}
        >
          +
        </button>
      </div>
      <span className="mt-0.5 rounded-full bg-white/80 px-1.5 text-xs font-bold text-sky-900">Time</span>
    </div>
  );
}
