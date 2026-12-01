import type { ObjectKind } from '../sim/types';
import { useGame, useUi } from '../scene/GameContext';
import { IconButton } from './IconButton';
import { PracticePanel } from './PracticePanel';
import { TryTimer } from './TryTimer';

const PALETTE: { kind: ObjectKind; icon: string; label: string; tip: string }[] = [
  { kind: 'wall', icon: '🧱', label: 'Wall', tip: 'Wall: blocks the way' },
  { kind: 'ball', icon: '🔴', label: 'Ball', tip: 'Ball: something to grab and carry (up to 3)' },
  { kind: 'home_pad', icon: '🏠', label: 'Home', tip: 'Home pad: a place to bring things (up to 3)' },
  { kind: 'spooky', icon: '👻', label: 'Spooky', tip: 'Spooky block: something to stay away from' },
];

/** Mode-specific actions: the Build palette, Teach's Done, Try's Go/Stop and Good job. */
export function ActionBar() {
  const { game, store } = useGame();
  const mode = useUi((s) => s.mode);
  const palette = useUi((s) => s.palette);
  const recording = useUi((s) => s.recording);
  const tryActive = useUi((s) => s.tryActive);
  const training = useUi((s) => s.training);
  const helped = useUi((s) => s.helped);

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
  if (mode === 'practice') return <PracticePanel />;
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
  // Between Tries every next step lives in the result modal, so only Stop shows here.
  if (!tryActive) return null;
  return (
    <div className="flex items-start gap-2">
      <TryTimer />
      <IconButton
        label="Stop"
        caption={helped ? 'Stop & learn my help' : 'Stop'}
        tip={
          helped ? 'Stop: your Brainling learns from the part you drove' : 'Stop this try and see how it did'
        }
        side="top"
        onClick={() => {
          game.stopTry();
        }}
      >
        ⏹️
      </IconButton>
    </div>
  );
}
