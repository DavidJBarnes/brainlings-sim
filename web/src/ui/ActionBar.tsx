import type { Colour, ObjectKind, PadSymbol } from '../sim/types';
import { useGame, useUi } from '../scene/GameContext';
import { IconButton } from './IconButton';
import { PracticePanel } from './PracticePanel';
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

/** Ball colours with their palette icon. */
export const COLOURS: { colour: Colour; icon: string; label: string }[] = [
  { colour: 'red', icon: '🔴', label: 'Red' },
  { colour: 'blue', icon: '🔵', label: 'Blue' },
  { colour: 'green', icon: '🟢', label: 'Green' },
  { colour: 'yellow', icon: '🟡', label: 'Yellow' },
];

/** Home-pad symbols with their palette icon. */
export const SYMBOLS: { symbol: PadSymbol; icon: string; label: string }[] = [
  { symbol: 'star', icon: '⭐', label: 'Star' },
  { symbol: 'moon', icon: '🌙', label: 'Moon' },
  { symbol: 'heart', icon: '💗', label: 'Heart' },
  { symbol: 'sun', icon: '☀️', label: 'Sun' },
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
  const mode = useUi((s) => s.mode);
  const palette = useUi((s) => s.palette);
  const ballColour = useUi((s) => s.ballColour);
  const padSymbol = useUi((s) => s.padSymbol);
  const recording = useUi((s) => s.recording);
  const tryActive = useUi((s) => s.tryActive);
  const training = useUi((s) => s.training);
  const helped = useUi((s) => s.helped);

  if (mode === 'build') {
    const ballIcon = COLOURS.find((c) => c.colour === ballColour)?.icon ?? '🔴';
    return (
      <div className="flex flex-col items-center gap-2">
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
        </div>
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
