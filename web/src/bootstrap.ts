import { createMusic, type Music, type Timer } from './audio/music';
import { createSfx, type AudioLike, type Sfx } from './audio/sfx';
import type { Loaded, PlayBackend, PlayFailure } from './cloud/backend';
import { CloudSaver, type Snapshot } from './cloud/saver';
import { Controls } from './input/controls';
import { EventLog } from './log/events';
import type { GameHandle } from './scene/GameContext';
import { TrainerClient, type WorkerLike } from './sim/trainerClient';
import { parseWorld } from './sim/types';
import { Session, dataset_append, dataset_len, fresh_brain, loadSim } from './sim/wasm';
import { Game, TRY_TICKS } from './state/game';
import { createAppStore } from './state/store';
import { COLORS, type Slot } from './storage/brainlingFile';
import { MemoryKV } from './storage/kv';

/** Shown once after saved Brainlings had to be reset for an eyesight upgrade. */
export const UPGRADE_NOTICE =
  'Your Brainlings got an upgrade: sharper senses! They can now feel which way the ball and home are, so they need to be taught their tricks again.';

/** Host services the app needs (real ones in `main.tsx`, fakes in tests). */
export interface Env {
  /** The kid's account: everything is loaded from and saved to it (nothing on the device). */
  play: PlayBackend;
  makeWorker: () => WorkerLike;
  audio: () => AudioLike | null;
  dev: boolean;
  uuid: () => string;
  random: () => number;
  reload: () => void;
  /** Waits `ms` before a save is retried. */
  wait: (ms: number) => Promise<void>;
  timer?: Timer;
  wasm?: Parameters<typeof loadSim>[0];
}

/** Everything `App` needs plus the sound player. */
export interface AppHandle extends GameHandle {
  /** Sound player. */
  sfx: Sfx;
  /** Try-mode music. */
  music: Music;
  /** Starts saving to the account (once the game is really on screen). */
  start: () => void;
  /** Stops saving and sound (the kid stopped playing here). */
  dispose: () => void;
  /** Resolves when every change so far has been saved. */
  saved: () => Promise<void>;
}

/** Loads WASM and the kid's things from their account, and wires every subsystem. Saving starts
 *  with `start()`. Fails (with why) when the account can't be reached. */
export async function bootstrap(
  env: Env,
): Promise<{ ok: true; handle: AppHandle } | { ok: false; why: PlayFailure }> {
  await loadSim(env.wasm);
  const loaded = await env.play.load();
  if (!loaded.ok) return loaded;
  const { brainlings, courses, settings, current } = loaded.value;
  const session = new Session(Math.floor(env.random() * 0xffffffff));
  const blankLayout = session.world_json();
  if (current) {
    try {
      session.load_world(current.layout);
    } catch {
      // Keep the default world when the saved one is unusable.
    }
  }
  const layout = session.world_json();
  const saved = savedSnapshot(loaded.value);
  const ids: (string | null)[] = [0, 1, 2].map((i) => brainlings[i]?.id ?? null);
  let slots = [...saved.slots];
  let activeSlot = saved.activeSlot;
  if (!slots[activeSlot]) {
    slots = [
      {
        name: 'Blip',
        color: COLORS[3],
        brain: fresh_brain(Math.floor(env.random() * 0xffffffff)),
        dataset: '',
        createdAt: new Date().toISOString(),
        teaches: 0,
        stars: 0,
        practiced: 0,
      },
      null,
      null,
    ];
    activeSlot = 0;
  }
  // Brainlings saved before an eyesight upgrade can't use their old brain or training data:
  // give them a fresh brain (keeping name, color and stars) and tell the kid once.
  const fitted = slots.map((s) => {
    if (!s) return s;
    try {
      session.brain_load(s.brain);
      dataset_len(s.dataset);
      return s;
    } catch {
      return { ...s, brain: fresh_brain(Math.floor(env.random() * 0xffffffff)), dataset: '', teaches: 0 };
    }
  });
  const upgraded = fitted.some((s, i) => s !== slots[i]);
  slots = fitted;
  const store = createAppStore({
    slots,
    activeSlot,
    world: parseWorld(layout),
    layout,
    muted: settings.muted,
    glow: settings.glow,
    padsOpen: settings.pads,
    tryLimit: current?.tryTicks ?? TRY_TICKS,
  });
  session.brain_load(slots[activeSlot]?.brain ?? '');
  store.setState({ courses });
  if (upgraded) store.setState({ notice: UPGRADE_NOTICE });

  const log = new EventLog(new MemoryKV(), { sessionId: env.uuid(), mirror: env.dev });
  // One shared audio context for effects and music, created on first use.
  let audio: AudioLike | null | undefined;
  const getAudio = () => {
    if (audio === undefined) audio = env.audio();
    return audio;
  };
  const sfx = createSfx(getAudio);
  sfx.setMuted(store.getState().muted);
  const music = createMusic(getAudio, env.timer);
  music.setMuted(store.getState().muted);
  const controls = new Controls();
  const trainer = new TrainerClient(env.makeWorker());
  const game = new Game({
    session,
    trainer,
    datasetAppend: (d, o, a, k) => dataset_append(d, o, a, k),
    freshBrain: (seed) => fresh_brain(seed),
    datasetLen: (d) => dataset_len(d),
    log,
    sfx,
    controls,
    store,
    random: env.random,
    nowIso: () => new Date().toISOString(),
  });
  log.log('session_start', activeSlot, { userAgent: globalThis.navigator.userAgent });

  const saver = new CloudSaver(store, env.play, ids, courses, { wait: env.wait, onSignedOut: env.reload });
  const unsubscribe = store.subscribe((s, p) => {
    if (s.muted !== p.muted) {
      sfx.setMuted(s.muted);
      music.setMuted(s.muted);
    }
    if (s.tryActive !== p.tryActive) {
      if (s.tryActive) music.start();
      else music.stop();
    }
  });

  const reset = async () => {
    await saver.eraseAll(blankLayout, TRY_TICKS);
    env.reload();
  };

  const handle: AppHandle = {
    game,
    store,
    log,
    controls,
    sfx,
    music,
    reset,
    start: () => {
      saver.start(saved);
    },
    dispose: () => {
      saver.stop();
      unsubscribe();
      music.stop();
      trainer.dispose();
    },
    saved: () => saver.idle(),
    refreshCourses: () => saver.refreshCourses(),
    courseOnServer: async (id) => {
      await saver.idle();
      return saver.serverCourseId(id) ?? null;
    },
  };
  return { ok: true, handle };
}

/** What the account has, as a store snapshot (slots in the order the Brainlings were made). */
function savedSnapshot(l: Loaded): Snapshot {
  const slots: (Slot | null)[] = [0, 1, 2].map((i) => l.brainlings[i]?.slot ?? null);
  const active = l.brainlings.findIndex((b) => b.id === l.settings.activeBrainling);
  return {
    slots,
    activeSlot:
      active >= 0 && active < 3
        ? active
        : Math.max(
            0,
            slots.findIndex((s) => s !== null),
          ),
    layout: l.current?.layout ?? null,
    tryLimit: l.current?.tryTicks ?? TRY_TICKS,
    courses: l.courses,
    muted: l.settings.muted,
    glow: l.settings.glow,
    padsOpen: l.settings.pads,
  };
}
