import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Brainling } from '../scene/Brainling';
import { GameContext, useGame, useUi, type GameHandle } from '../scene/GameContext';
import { frameFromWorld, type Frame } from '../sim/types';
import { createAppStore } from '../state/store';
import {
  BODIES,
  COLORS,
  DEFAULT_LOOK,
  EYES,
  HATS,
  MAX_NAME,
  type Look,
  type Slot,
} from '../storage/brainlingFile';
import { IconButton } from './IconButton';

/** Pictures for each choice (no reading needed), with a word for screen readers and captions. */
export const BODY_PICS: Record<Look['body'], [string, string]> = {
  round: ['🟦', 'Round'],
  tall: ['📏', 'Tall'],
  chunky: ['🧱', 'Chunky'],
};
export const EYE_PICS: Record<Look['eyes'], [string, string]> = {
  big: ['👀', 'Big'],
  sleepy: ['😴', 'Sleepy'],
  happy: ['😊', 'Happy'],
  wink: ['😉', 'Wink'],
};
export const HAT_PICS: Record<Look['hat'], [string, string]> = {
  none: ['🚫', 'No hat'],
  crown: ['👑', 'Crown'],
  cap: ['🧢', 'Cap'],
  bow: ['🎀', 'Bow'],
  party: ['🥳', 'Party hat'],
  antenna: ['📡', 'Antenna'],
};

/** Points the preview camera at the Brainling's middle. */
export function Aim() {
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    camera.lookAt(0, 0.85, 0);
  }, [camera]);
  return null;
}

/** Spins the preview Brainling slowly. */
function Spin({ frame }: { frame: Frame }) {
  useFrame((_, dt) => {
    frame.brainling.heading += dt * 0.8;
  });
  return null;
}

/** The Brainling on its own, turning slowly, wearing the draft look. */
export function StudioPreview({ draft }: { draft: Slot }) {
  const handle = useMemo(() => {
    const store = createAppStore({
      slots: [draft, null, null],
      activeSlot: 0,
      world: {
        objects: [],
        brainling: { x: 10, z: 10, heading: 0.6, holding: null },
        avatar: { x: 3, z: 17, heading: 0 },
        next_id: 1,
      } as never,
      layout: '',
      muted: true,
      glow: false,
      padsOpen: false,
      tryLimit: 600,
    });
    const frame = frameFromWorld(store.getState().world);
    const game = { prev: frame, curr: frame, alpha: 0, moveBody: () => undefined, tapCell: () => undefined };
    return { game, store, frame } as unknown as GameHandle & { frame: Frame };
    // The preview is made once; the draft is passed in below as it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    handle.store.setState({ slots: [draft, null, null] });
  }, [draft, handle]);
  return (
    <GameContext.Provider value={handle}>
      <Spin frame={handle.frame} />
      <ambientLight intensity={0.9} />
      <directionalLight position={[3, 6, 4]} intensity={1.4} />
      <Brainling />
    </GameContext.Provider>
  );
}

function Choice({
  label,
  picked,
  onPick,
  children,
}: {
  label: string;
  picked: boolean;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={picked}
      className={`flex h-14 w-14 items-center justify-center rounded-2xl text-3xl shadow active:scale-95 ${
        picked ? 'bg-amber-300 ring-4 ring-amber-500' : 'bg-white'
      }`}
      onClick={onPick}
    >
      {children}
    </button>
  );
}

function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mb-3">
      <h3 className="mb-1 text-sm font-extrabold uppercase text-sky-800">{title}</h3>
      <div className="flex flex-wrap gap-2">{children}</div>
    </section>
  );
}

/** Brainlings Studio (#207): restyle your Brainling (colour, body, eyes, hat, name). Each tap shows on
 *  the spinning Brainling at once; ✅ Done keeps it, Cancel puts it back. The brain stays the same. */
export function Studio() {
  const { game, store } = useGame();
  const open = useUi((s) => s.studioOpen);
  const slot = useUi((s) => s.slots[s.activeSlot]);
  const [draft, setDraft] = useState<Slot | null>(null);
  useEffect(() => {
    setDraft(open && slot ? { ...slot, look: slot.look ?? DEFAULT_LOOK } : null);
    // Only when the Studio opens: later changes are the kid's draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!open || !draft) return null;
  const look = draft.look ?? DEFAULT_LOOK;
  const close = () => {
    store.setState({ studioOpen: false });
  };
  const wear = (change: Partial<Look>) => {
    setDraft({ ...draft, look: { ...look, ...change } });
  };
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-gradient-to-b from-sky-200 to-violet-200 font-display lg:flex-row">
      <div className="relative h-[40vh] shrink-0 lg:h-full lg:flex-1">
        <h2 className="absolute left-4 top-3 z-10 text-3xl font-extrabold text-sky-900">🎨 Studio</h2>
        <Canvas camera={{ position: [4.2, 2.4, 0.4], fov: 35 }}>
          <Aim />
          <StudioPreview draft={draft} />
        </Canvas>
      </div>
      <div
        role="dialog"
        aria-label="Studio"
        className="flex min-h-0 flex-1 touch-pan-y flex-col overflow-y-auto overscroll-contain bg-white/80 p-4 lg:max-w-md"
      >
        <label className="mb-3 block">
          <span className="text-sm font-extrabold uppercase text-sky-800">Name</span>
          <input
            aria-label="Brainling's name"
            className="mt-1 w-full rounded-xl border-2 border-sky-300 px-3 py-2 text-xl font-bold"
            maxLength={MAX_NAME}
            value={draft.name}
            onChange={(e) => {
              setDraft({ ...draft, name: e.target.value.slice(0, MAX_NAME) });
            }}
          />
        </label>
        <Row title="Colour">
          {COLORS.map((c) => (
            <Choice
              key={c}
              label={`Colour ${c}`}
              picked={draft.color === c}
              onPick={() => {
                setDraft({ ...draft, color: c });
              }}
            >
              <span className="h-9 w-9 rounded-full" style={{ background: c }} />
            </Choice>
          ))}
        </Row>
        <Row title="Body">
          {BODIES.map((b) => (
            <Choice
              key={b}
              label={BODY_PICS[b][1]}
              picked={look.body === b}
              onPick={() => {
                wear({ body: b });
              }}
            >
              {BODY_PICS[b][0]}
            </Choice>
          ))}
        </Row>
        <Row title="Eyes">
          {EYES.map((e) => (
            <Choice
              key={e}
              label={EYE_PICS[e][1]}
              picked={look.eyes === e}
              onPick={() => {
                wear({ eyes: e });
              }}
            >
              {EYE_PICS[e][0]}
            </Choice>
          ))}
        </Row>
        <Row title="Hat">
          {HATS.map((h) => (
            <Choice
              key={h}
              label={HAT_PICS[h][1]}
              picked={look.hat === h}
              onPick={() => {
                wear({ hat: h });
              }}
            >
              {HAT_PICS[h][0]}
            </Choice>
          ))}
        </Row>
        <div className="mt-auto flex gap-3 pt-3">
          <button
            type="button"
            className="flex-1 rounded-2xl bg-green-500 px-4 py-3 text-xl font-extrabold text-white shadow active:scale-95"
            onClick={() => {
              game.restyle({ name: draft.name, color: draft.color, look });
              close();
            }}
          >
            ✅ Done
          </button>
          <button
            type="button"
            className="rounded-2xl bg-slate-200 px-4 py-3 text-lg font-extrabold text-slate-800 shadow active:scale-95"
            onClick={close}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** 🎨 Studio, in the top bar. */
export function StudioButton() {
  const { store } = useGame();
  const slot = useUi((s) => s.slots[s.activeSlot]);
  if (!slot) return null;
  return (
    <IconButton
      label="Studio"
      caption="Studio"
      tip="Studio: change how your Brainling looks"
      align="end"
      onClick={() => {
        store.setState({ studioOpen: true });
      }}
    >
      🎨
    </IconButton>
  );
}
