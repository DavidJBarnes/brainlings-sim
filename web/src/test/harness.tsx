import type { Course } from '../storage/courses';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { AudioLike } from '../audio/sfx';
import { bootstrap, type AppHandle, type Env } from '../bootstrap';
import { GameContext } from '../scene/GameContext';
import { createTrainerHandler } from '../sim/trainerHandler';
import type { WorkerLike } from '../sim/trainerClient';
import { Trainer } from '../sim/wasm';
import type {
  BrainlingChange,
  CourseData,
  Loaded,
  PlayBackend,
  PlayFailure,
  PlayResult,
  PlaySettings,
} from '../cloud/backend';
import type { Slot } from '../storage/brainlingFile';

/** A kid's account kept in memory, with switches to make calls fail. */
export class MemoryPlay implements PlayBackend {
  brainlings = new Map<string, Slot>();
  courses = new Map<string, CourseData>();
  settings: PlaySettings = { muted: false, glow: true, pads: false, activeBrainling: null };
  current: CourseData | null = null;
  /** Every call, in order (method name and first argument). */
  calls: [string, unknown][] = [];
  /** Make calls fail this way (null: succeed). */
  failWith: PlayFailure | null = null;
  /** Fail only this many calls, then succeed again (Infinity: keep failing). */
  failures = Infinity;
  private next = 0;

  private result<T>(name: string, arg: unknown, value: () => T): Promise<PlayResult<T>> {
    this.calls.push([name, arg]);
    if (this.failWith && this.failures > 0) {
      this.failures -= 1;
      return Promise.resolve({ ok: false, why: this.failWith });
    }
    return Promise.resolve({ ok: true, value: value() });
  }

  private id(prefix: string): string {
    this.next += 1;
    return `${prefix}-${this.next}`;
  }

  private courseList(): Course[] {
    return [...this.courses].map(([id, c]) => ({
      id,
      name: c.name,
      layout: c.layout,
      savedAt: '',
      tryTicks: c.tryTicks,
    }));
  }
  listCourses(): Promise<PlayResult<Course[]>> {
    return this.result('listCourses', null, () => this.courseList());
  }
  load(): Promise<PlayResult<Loaded>> {
    return this.result('load', null, () => ({
      brainlings: [...this.brainlings].map(([id, slot]) => ({ id, slot: { ...slot, createdAt: '' } })),
      courses: this.courseList(),
      settings: { ...this.settings },
      current: this.current ? { layout: this.current.layout, tryTicks: this.current.tryTicks } : null,
    }));
  }
  createBrainling(slot: Slot): Promise<PlayResult<string>> {
    return this.result('createBrainling', slot.name, () => {
      const id = this.id('b');
      this.brainlings.set(id, { ...slot });
      return id;
    });
  }
  changeBrainling(id: string, change: BrainlingChange): Promise<PlayResult<null>> {
    return this.result('changeBrainling', change, () => {
      const b = this.brainlings.get(id);
      if (b) this.brainlings.set(id, { ...b, ...change });
      return null;
    });
  }
  writeLessons(id: string, lessons: string, replace: boolean): Promise<PlayResult<null>> {
    return this.result(replace ? 'replaceLessons' : 'appendLessons', lessons, () => {
      const b = this.brainlings.get(id);
      if (b)
        this.brainlings.set(id, { ...b, dataset: replace ? lessons : appendLessons(b.dataset, lessons) });
      return null;
    });
  }
  deleteBrainling(id: string): Promise<PlayResult<null>> {
    return this.result('deleteBrainling', id, () => {
      this.brainlings.delete(id);
      if (this.settings.activeBrainling === id) this.settings.activeBrainling = null;
      return null;
    });
  }
  createCourse(course: CourseData): Promise<PlayResult<string>> {
    return this.result('createCourse', course.name, () => {
      const id = this.id('c');
      this.courses.set(id, course);
      return id;
    });
  }
  updateCourse(id: string, course: CourseData): Promise<PlayResult<null>> {
    return this.result('updateCourse', course.name, () => {
      this.courses.set(id, course);
      return null;
    });
  }
  deleteCourse(id: string): Promise<PlayResult<null>> {
    return this.result('deleteCourse', id, () => {
      this.courses.delete(id);
      return null;
    });
  }
  putSettings(settings: PlaySettings): Promise<PlayResult<null>> {
    return this.result('putSettings', settings, () => {
      this.settings = { ...settings };
      return null;
    });
  }
  putCurrentCourse(course: CourseData): Promise<PlayResult<null>> {
    return this.result('putCurrentCourse', course.name, () => {
      this.current = course;
      return null;
    });
  }
}

/** Appends a lessons delta (header + new samples) to a dataset, as the server does. */
export function appendLessons(dataset: string, delta: string): string {
  if (!dataset) return delta;
  const raw = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  const a = raw(dataset);
  const d = raw(delta);
  const out = new Uint8Array(a.length + d.length - 12);
  out.set(a);
  out.set(d.subarray(12), a.length);
  const view = new DataView(out.buffer);
  view.setUint32(8, view.getUint32(8, true) + new DataView(d.buffer).getUint32(8, true), true);
  let text = '';
  for (let i = 0; i < out.length; i += 0x8000) text += String.fromCharCode(...out.subarray(i, i + 0x8000));
  return btoa(text);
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
    // Instant: the real IQ test takes seconds here, which made every test that trains slow (and
    // flaky under load). IQ itself is tested natively, in WASM and in the browser tests.
    iq: () => ({ iq: 0, levels: [] }),
    now: () => performance.now(),
    post: (msg) => {
      setTimeout(() => this.onmessage?.({ data: msg } as MessageEvent), 0);
    },
  });
  terminated = false;
  terminate(): void {
    this.terminated = true;
  }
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
export function testEnv(overrides: Partial<Env> = {}): Env & { play: MemoryPlay; worker: FakeWorker } {
  const worker = new FakeWorker();
  let n = 0;
  return {
    play: new MemoryPlay(),
    makeWorker: () => worker,
    audio: fakeAudio,
    dev: false,
    uuid: () => `session-${++n}`,
    random: () => 0.25,
    reload: vi.fn(),
    wait: () => new Promise((r) => setTimeout(r, 0)),
    timer: { every: () => 1, cancel: () => undefined },
    worker,
    ...overrides,
  } as Env & { play: MemoryPlay; worker: FakeWorker };
}

/** Boots a full app handle against fakes, saving to an in-memory account. */
export async function makeHandle(
  overrides: Partial<Env> = {},
): Promise<AppHandle & { env: ReturnType<typeof testEnv> }> {
  const env = testEnv(overrides);
  const r = await bootstrap(env);
  if (!r.ok) throw new Error(`bootstrap failed: ${r.why}`);
  r.handle.start();
  return { ...r.handle, env };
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
