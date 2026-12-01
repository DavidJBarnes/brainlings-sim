import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { AudioLike } from '../audio/sfx';
import { bootstrap, type AppHandle, type Env } from '../bootstrap';
import { GameContext } from '../scene/GameContext';
import { createTrainerHandler } from '../sim/trainerHandler';
import type { WorkerLike } from '../sim/trainerClient';
import { Practice, Trainer } from '../sim/wasm';
import type { KV } from '../storage/kv';

/** In-memory KV with an optional failure switch. */
export class MemoryKV implements KV {
  data = new Map<string, unknown>();
  fail = false;
  get(key: string): Promise<unknown> {
    return this.fail
      ? Promise.reject(new Error('get'))
      : Promise.resolve(structuredClone(this.data.get(key)));
  }
  set(key: string, value: unknown): Promise<void> {
    if (this.fail) return Promise.reject(new Error('set'));
    this.data.set(key, structuredClone(value));
    return Promise.resolve();
  }
  del(key: string): Promise<void> {
    this.data.delete(key);
    return Promise.resolve();
  }
}

/** A worker stand-in that trains with the real WASM trainer asynchronously. */
export class FakeWorker implements WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null = null;
  posted: unknown[] = [];
  private readonly handle = createTrainerHandler({
    train: (b, d, ms, maxEpochs) => {
      const t = new Trainer(1);
      const r = maxEpochs === undefined ? t.train(b, d, ms) : t.train_for(b, d, ms, maxEpochs);
      return { brain: r.brain, final_loss: r.final_loss, epochs: r.epochs, samples: r.samples };
    },
    practice: (b, runs, seed, courseStart, set) => {
      const p = set
        ? Practice.with_courses(b, seed, `[${set.courses.join(',')}]`, set.dataset, set.shake)
        : new Practice(b, seed, courseStart);
      const r = p.run(runs);
      return { brain: r.brain, runs: r.runs, delivered: r.delivered, trapped: r.trapped };
    },
    now: () => performance.now(),
    post: (msg) => {
      setTimeout(() => this.onmessage?.({ data: msg } as MessageEvent), 0);
    },
  });
  postMessage(msg: unknown): void {
    this.posted.push(msg);
    this.handle(msg);
  }
}

/** Fake Web Audio context recording created oscillators. */
export function fakeAudio(): AudioLike & { oscillators: number } {
  const param = () => ({
    value: 0.05,
    setValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
    cancelScheduledValues: () => undefined,
  });
  const ctx = {
    oscillators: 0,
    currentTime: 0,
    destination: {} as AudioNode,
    resume: () => Promise.resolve(),
    createOscillator() {
      ctx.oscillators += 1;
      return {
        type: 'sine',
        frequency: param(),
        connect: () => undefined,
        start: () => undefined,
        stop: () => undefined,
      } as unknown as OscillatorNode;
    },
    createGain() {
      return { gain: param(), connect: () => undefined } as unknown as GainNode;
    },
  };
  return ctx;
}

/** Builds a test environment. */
export function testEnv(overrides: Partial<Env> = {}): Env & { kv: MemoryKV; worker: FakeWorker } {
  const worker = new FakeWorker();
  let n = 0;
  return {
    kv: new MemoryKV(),
    makeWorker: () => worker,
    audio: fakeAudio,
    dev: false,
    uuid: () => `session-${++n}`,
    random: () => 0.25,
    reload: vi.fn(),
    timer: { every: () => 1, cancel: () => undefined },
    worker,
    ...overrides,
  } as Env & { kv: MemoryKV; worker: FakeWorker };
}

/** Boots a full app handle against fakes. */
export async function makeHandle(
  overrides: Partial<Env> = {},
): Promise<AppHandle & { env: ReturnType<typeof testEnv> }> {
  const env = testEnv(overrides);
  const handle = await bootstrap(env);
  return { ...handle, env };
}

/** Wraps children in the game context. */
export function withGame(handle: AppHandle, children: ReactNode) {
  return <GameContext.Provider value={handle}>{children}</GameContext.Provider>;
}

/** Waits until `fn` is true (polling macrotasks). */
export async function until(fn: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Makes the current course winnable for its default goal: a star home pad and a red ball, added
 *  at the edge (where no test builds) when missing. Try refuses a course its goal can't be met on. */
export function seedGoal(h: AppHandle): void {
  const { world } = h.store.getState();
  const has = (kind: string, key: 'colour' | 'symbol', value: string) =>
    world.objects.some((o) => o.kind === kind && o[key] === value);
  const place = (kind: string, x: number, z: number, extra: Record<string, string>) => {
    h.store.setState({ palette: kind as never, ...extra });
    h.game.tapCell(x, z);
  };
  const before = h.store.getState();
  if (!has('home_pad', 'symbol', 'star')) place('home_pad', 1, 18, { padSymbol: 'star' });
  if (!has('ball', 'colour', 'red')) place('ball', 19, 0, { ballColour: 'red' });
  h.store.setState({ palette: before.palette, ballColour: before.ballColour, padSymbol: before.padSymbol });
}
