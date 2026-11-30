import type { ObjectKind } from '../sim/types';
import { useGame, useUi } from '../scene/GameContext';
import { IconButton } from './IconButton';

const PALETTE: { kind: ObjectKind; icon: string; label: string }[] = [
  { kind: 'wall', icon: '🧱', label: 'Wall' },
  { kind: 'ball', icon: '🔴', label: 'Ball' },
  { kind: 'home_pad', icon: '🏠', label: 'Home' },
  { kind: 'spooky', icon: '👻', label: 'Spooky' },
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

  if (mode === 'build') {
    return (
      <div className="flex gap-2" aria-label="Palette">
        {PALETTE.map((p) => (
          <IconButton
            key={p.kind}
            label={p.label}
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
    <div className="flex items-center gap-2">
      {tryActive ? (
        <IconButton
          label="Stop"
          onClick={() => {
            game.stopTry();
          }}
        >
          ⏹️
        </IconButton>
      ) : (
        <IconButton
          label="Go"
          onClick={() => {
            game.startTry();
          }}
        >
          ▶️
        </IconButton>
      )}
      <IconButton
        label="Good job!"
        disabled={praise === 0}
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
