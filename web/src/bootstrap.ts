import { createMusic, type Music, type Timer } from './audio/music';
import { createSfx, type AudioLike, type Sfx } from './audio/sfx';
import { Controls } from './input/controls';
import { EventLog } from './log/events';
import type { GameHandle } from './scene/GameContext';
import { TrainerClient, type WorkerLike } from './sim/trainerClient';
import { parseWorld } from './sim/types';
import { Session, dataset_append, dataset_len, fresh_brain, loadSim } from './sim/wasm';
import { Game, TRY_TICKS } from './state/game';
import { createAppStore } from './state/store';
import { COLORS, type Slot } from './storage/brainlingFile';

/** Shown once after saved Brainlings had to be reset for an eyesight upgrade. */
export const UPGRADE_NOTICE =
  'Your Brainlings got an upgrade: sharper senses! They can now feel which way the ball and home are, so they need to be taught their tricks again.';
import type { KV } from './storage/kv';
import { clearState, loadState, saveState } from './storage/persist';

/** Host services the app needs (real ones in `main.tsx`, fakes in tests). */
export interface Env {
  kv: KV;
  makeWorker: () => WorkerLike;
  audio: () => AudioLike | null;
  dev: boolean;
  uuid: () => string;
  random: () => number;
  reload: () => void;
  /** Practice runs per worker request (tests use small chunks). */
  practiceChunk?: number;
  timer?: Timer;
  wasm?: Parameters<typeof loadSim>[0];
}

/** Everything `App` needs plus the sound player. */
export interface AppHandle extends GameHandle {
  /** Sound player. */
  sfx: Sfx;
  /** Try-mode music. */
  music: Music;
}

/** Loads WASM and saved state, wires every subsystem, and starts autosave. */
export async function bootstrap(env: Env): Promise<AppHandle> {
  await loadSim(env.wasm);
  const saved = await loadState(env.kv);
  const session = new Session(Math.floor(env.random() * 0xffffffff));
  if (saved) {
    try {
      session.load_world(saved.world);
    } catch {
      // Keep the default world when the saved one is unusable.
    }
  }
  const layout = session.world_json();
  let slots: (Slot | null)[] = saved?.slots ?? [null, null, null];
  let activeSlot = saved?.activeSlot ?? 0;
  if (!slots[activeSlot]) {
    const first = slots.findIndex((s) => s !== null);
    if (first >= 0) activeSlot = first;
    else {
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
    muted: saved?.settings.muted ?? false,
    glow: saved?.settings.glow ?? true,
    padsOpen: saved?.settings.pads ?? false,
    tryLimit: saved?.settings.tryTicks ?? TRY_TICKS,
  });
  session.brain_load(slots[activeSlot]?.brain ?? '');
  store.setState({ courses: saved?.courses ?? [] });
  if (upgraded) store.setState({ notice: UPGRADE_NOTICE });

  const log = new EventLog(env.kv, {
    sessionId: env.uuid(),
    mirror: env.dev,
    onPersist: (ok) => {
      if (!ok) store.setState({ saveOk: false });
    },
  });
  await log.load();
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
  const game = new Game({
    session,
    trainer: new TrainerClient(env.makeWorker()),
    datasetAppend: (d, o, a, k) => dataset_append(d, o, a, k),
    freshBrain: (seed) => fresh_brain(seed),
    datasetLen: (d) => dataset_len(d),
    log,
    sfx,
    controls,
    store,
    random: env.random,
    nowIso: () => new Date().toISOString(),
    practiceChunk: env.practiceChunk,
  });
  log.log('session_start', activeSlot, { userAgent: globalThis.navigator.userAgent });

  let resetting = false;
  store.subscribe((s, p) => {
    if (resetting) return;
    if (s.muted !== p.muted) {
      sfx.setMuted(s.muted);
      music.setMuted(s.muted);
    }
    if (s.tryActive !== p.tryActive) {
      if (s.tryActive) music.start();
      else music.stop();
    }
    if (
      s.slots === p.slots &&
      s.activeSlot === p.activeSlot &&
      s.layout === p.layout &&
      s.courses === p.courses &&
      s.muted === p.muted &&
      s.glow === p.glow &&
      s.padsOpen === p.padsOpen &&
      s.tryLimit === p.tryLimit
    ) {
      return;
    }
    void saveState(env.kv, {
      slots: s.slots,
      activeSlot: s.activeSlot,
      world: s.layout,
      courses: s.courses,
      settings: { muted: s.muted, glow: s.glow, pads: s.padsOpen, tryTicks: s.tryLimit },
    }).then((ok) => {
      store.setState({ saveOk: ok });
    });
  });

  const reset = async () => {
    resetting = true;
    await log.destroy();
    await clearState(env.kv);
    env.reload();
  };

  return { game, store, log, controls, sfx, music, reset };
}
