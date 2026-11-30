import type { ObjectKind } from '../sim/types';
import { useGame, useUi } from '../scene/GameContext';
import { IconButton } from './IconButton';

const PALETTE: { kind: ObjectKind; icon: string; label: string; tip: string }[] = [
  { kind: 'wall', icon: '🧱', label: 'Wall', tip: 'Wall: blocks the way' },
  { kind: 'ball', icon: '🔴', label: 'Ball', tip: 'Ball: something to grab and carry (up to 3)' },
  { kind: 'home_pad', icon: '🏠', label: 'Home', tip: 'Home pad: a place to bring things (just 1)' },
  { kind: 'spooky', icon: '👻', label: 'Spooky', tip: 'Spooky block: something to stay away from' },
];

/** Mode-specific actions: the Build palette, Teach's Done, Try's Go/Stop and Good job. */
export function ActionBar() {
  const { game, store } = useGame();
  const mode = useUi((s) => s.mode);
  const palette = useUi((s) => s.palette);
  const recording = useUi((s) => s.recording);
  const tryActive = useUi((s) => s.tryActive);
  const praise = useUi((s) => s.praiseFrames);
  const training = useUi((s) => s.training);
  const helped = useUi((s) => s.helped);
  const madeIt = useUi((s) => s.madeIt);

  if (mode === 'build') {
    return (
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
            {p.icon}
          </IconButton>
        ))}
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
  return (
    <div className="flex items-end gap-2">
      {madeIt && !tryActive && (
        <span
          role="status"
          className="self-center rounded-full bg-amber-300 px-3 py-1 font-bold text-amber-950 shadow"
        >
          🎉 Made it home!
        </span>
      )}
      {tryActive ? (
        <IconButton
          label="Stop"
          caption={helped ? 'Stop & learn my help' : 'Stop'}
          tip={
            helped
              ? 'Stop: your Brainling learns from the part you drove'
              : 'Stop this try (nothing is learned unless you helped or press Good job!)'
          }
          side="top"
          onClick={() => {
            game.stopTry();
          }}
        >
          ⏹️
        </IconButton>
      ) : (
        <IconButton
          label="Go"
          caption="Go"
          tip="Go: start a new try in a slightly shuffled arena"
          side="top"
          onClick={() => {
            game.startTry();
          }}
        >
          ▶️
        </IconButton>
      )}
      <IconButton
        label="Good job!"
        caption="Good job! (did it alone)"
        tip={
          helped
            ? 'You helped this time, so it learns from your help instead. Good job! is for tries it does all by itself.'
            : 'Good job! It did it by itself: learn from what it did'
        }
        side="top"
        disabled={praise === 0 || helped}
        onClick={() => {
          game.goodJob();
        }}
        className="w-20"
      >
        ⭐
      </IconButton>
    </div>
  );
}
