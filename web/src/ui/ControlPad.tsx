import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Dir, Who } from '../input/controls';
import { useGame } from '../scene/GameContext';
import { Tip } from './Tip';

const ARROWS: { dir: Dir; icon: string; label: string }[] = [
  { dir: 'left', icon: '↺', label: 'turn left' },
  { dir: 'forward', icon: '⬆', label: 'forward' },
  { dir: 'right', icon: '↻', label: 'turn right' },
];

const KEYS: Record<Who, Record<Dir, string>> = {
  brainling: { left: '←', forward: '↑', right: '→' },
  avatar: { left: 'A', forward: 'W', right: 'D' },
};

const NAMES: Record<Who, string> = { brainling: 'Brainling', avatar: 'You' };

/** A large on-screen pad (hold to move) for one character; the Brainling's has grab/drop. */
export function ControlPad({ who }: { who: Who }) {
  const { controls } = useGame();
  const hold = (dir: Dir) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      e.preventDefault();
      controls.press(who, dir);
    },
    onPointerUp: () => {
      controls.release(who, dir);
    },
    onPointerLeave: () => {
      controls.release(who, dir);
    },
    onPointerCancel: () => {
      controls.release(who, dir);
    },
  });
  const tint = who === 'brainling' ? 'bg-sky-500/80' : 'bg-rose-500/80';
  return (
    <div className="pointer-events-auto flex items-end gap-2" aria-label={`${who} pad`}>
      {ARROWS.map((a) => (
        <Tip
          key={a.dir}
          text={`${NAMES[who]}: ${a.label} (key ${KEYS[who][a.dir]})`}
          side="top"
          align={who === 'avatar' ? 'start' : 'end'}
          onTouch={false}
        >
          <button
            type="button"
            aria-label={`${who} ${a.label}`}
            className={`h-16 w-16 rounded-2xl text-3xl font-bold text-white shadow-lg active:scale-90 ${tint}`}
            {...hold(a.dir)}
          >
            {a.icon}
          </button>
        </Tip>
      ))}
      {who === 'brainling' && (
        <Tip
          text="Grab a ball in front, or drop the one you hold (Space)"
          side="top"
          align="end"
          onTouch={false}
        >
          <button
            type="button"
            aria-label="grab or drop"
            className="h-20 w-20 rounded-full bg-amber-400 text-3xl shadow-lg active:scale-90"
            onPointerDown={(e) => {
              e.preventDefault();
              controls.grab();
            }}
          >
            ✋
          </button>
        </Tip>
      )}
    </div>
  );
}
