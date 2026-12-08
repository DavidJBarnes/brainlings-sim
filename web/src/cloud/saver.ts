import type { Slot } from '../storage/brainlingFile';
import type { Course } from '../storage/courses';
import type { AppStore, UiState } from '../state/store';
import type { CourseData, PlayBackend, PlayResult } from './backend';
import { lessonsDelta, splitLessons } from './lessons';

/** What the account keeps, as the store holds it. */
export interface Snapshot {
  slots: (Slot | null)[];
  activeSlot: number;
  /** The course on the arena (null: none saved yet). */
  layout: string | null;
  tryLimit: number;
  courses: Course[];
  muted: boolean;
  glow: boolean;
  padsOpen: boolean;
}

/** The saved parts of the UI state. */
export function snapshotOf(s: UiState): Snapshot {
  return {
    slots: s.slots,
    activeSlot: s.activeSlot,
    layout: s.layout,
    tryLimit: s.tryLimit,
    courses: s.courses,
    muted: s.muted,
    glow: s.glow,
    padsOpen: s.padsOpen,
  };
}

/** Name the course on the arena is stored under (it isn't in the library). */
export const ARENA_NAME = 'Arena';

/** Longest wait between retries while the connection is down. */
export const MAX_BACKOFF_MS = 15_000;

/** Host services for the saver. */
export interface SaverOptions {
  /** Waits `ms` (before a retry). */
  wait: (ms: number) => Promise<void>;
  /** The kid is no longer signed in here: go back to the gate. */
  onSignedOut: () => void;
}

interface Job {
  /** Keyed jobs read the latest state when they run, so one queued copy is enough. */
  key?: string;
  run: () => Promise<PlayResult<unknown>>;
}

const skipped: PlayResult<null> = { ok: false, why: 'refused' };

/** Saves the kid's things to their account as they change: watches the store, turns each change
 *  into the smallest request (a lesson appends only its new samples), and sends them one at a
 *  time, in order. While the connection is down it keeps retrying, so nothing is lost while the
 *  page stays open, and the store's `saveTrouble` tells the kid. */
export class CloudSaver {
  private readonly queue: Job[] = [];
  private running: Promise<void> | null = null;
  private stopped = false;
  private refused = false;
  /** Local course id → server id (the same for courses loaded from the account). */
  private readonly courseIds = new Map<string, string>();
  private unsubscribe: (() => void) | null = null;
  /** Set while the store takes in courses from the server, which are saved already. */
  private adopting = false;

  /** `ids` are the server ids of the Brainlings in each slot. */
  constructor(
    private readonly store: AppStore,
    private readonly backend: PlayBackend,
    private readonly ids: (string | null)[],
    courses: Course[],
    private readonly opts: SaverOptions,
  ) {
    for (const c of courses) this.courseIds.set(c.id, c.id);
  }

  /** The server id of library course `id`, once it has been saved there. */
  serverCourseId(id: string): string | undefined {
    return this.courseIds.get(id);
  }

  /** Saves what differs between what the account has (`saved`) and the store, then keeps saving. */
  start(saved: Snapshot): void {
    this.sync(saved, snapshotOf(this.store.getState()));
    this.unsubscribe = this.store.subscribe((s, p) => {
      if (!this.adopting) this.sync(snapshotOf(p), snapshotOf(s));
    });
  }

  /** Brings in the family's latest courses from the server (#178): ones another kid or device
   *  saved appear, changed ones update, deleted ones go. This device's own course saves are sent
   *  first, and a course not yet saved from here is kept. Nothing taken in is saved back. False
   *  when the server couldn't be asked. */
  async refreshCourses(): Promise<boolean> {
    await this.idle();
    const r = await this.backend.listCourses();
    if (!r.ok || this.stopped) return false;
    const local = new Map([...this.courseIds].map(([here, there]) => [there, here]));
    const now = this.store.getState().courses;
    const byId = new Map(now.map((c) => [c.id, c]));
    const same = (a: Course, b: Course) =>
      a.name === b.name &&
      a.layout === b.layout &&
      a.tryTicks === b.tryTicks &&
      a.by === b.by &&
      a.mine === b.mine &&
      a.suggestedIq === b.suggestedIq &&
      a.suggestedPlus === b.suggestedPlus;
    const fresh = r.value.map((c) => {
      const id = local.get(c.id) ?? c.id;
      this.courseIds.set(id, c.id);
      const mine = byId.get(id);
      return mine && same(mine, { ...c, id }) ? mine : { ...c, id };
    });
    const onServer = new Set(r.value.map((c) => c.id));
    // Saved courses no longer on the server were deleted elsewhere; unsaved ones stay.
    for (const [here, there] of [...this.courseIds]) if (!onServer.has(there)) this.courseIds.delete(here);
    const unsaved = now.filter((c) => !this.courseIds.has(c.id) && !local.has(c.id));
    const courses = [...fresh, ...unsaved];
    if (courses.length === now.length && courses.every((c, i) => c === now[i])) return true;
    this.adopting = true;
    try {
      this.store.setState({ courses });
    } finally {
      this.adopting = false;
    }
    return true;
  }

  /** Stops watching and sending (the kid stopped playing here). */
  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.queue.length = 0;
  }

  /** Resolves when every queued save has been sent. */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  /** Deletes everything the kid has (a full reset): Brainlings, courses, settings, and puts
   *  `layout` on the arena. */
  async eraseAll(layout: string, tryTicks: number): Promise<void> {
    this.unsubscribe?.();
    await this.idle();
    this.stopped = true;
    const b = this.backend;
    for (const id of this.ids) if (id) await b.deleteBrainling(id);
    for (const id of this.courseIds.values()) await b.deleteCourse(id);
    await b.putSettings({ muted: false, glow: true, pads: false, activeBrainling: null });
    await b.putCurrentCourse({ name: ARENA_NAME, layout, tryTicks });
  }

  private sync(p: Snapshot, s: Snapshot): void {
    let settings =
      s.muted !== p.muted || s.glow !== p.glow || s.padsOpen !== p.padsOpen || s.activeSlot !== p.activeSlot;
    for (let i = 0; i < s.slots.length; i++) {
      const before = p.slots[i] ?? null;
      const after = s.slots[i] ?? null;
      if (before === after) continue;
      if (before && (!after || after.createdAt !== before.createdAt)) this.deleteSlot(i);
      if (after && (!before || after.createdAt !== before.createdAt)) {
        this.createSlot(i, after);
        settings ||= i === s.activeSlot;
      } else if (before && after) this.changeSlot(i, before, after);
    }
    this.syncCourses(p.courses, s.courses, s.tryLimit);
    if (s.layout !== p.layout || s.tryLimit !== p.tryLimit) {
      this.push({
        key: 'current',
        run: () => {
          const { layout, tryLimit } = this.store.getState();
          return this.backend.putCurrentCourse({ name: ARENA_NAME, layout, tryTicks: tryLimit });
        },
      });
    }
    if (settings) {
      this.push({
        key: 'settings',
        run: () => {
          const st = this.store.getState();
          return this.backend.putSettings({
            muted: st.muted,
            glow: st.glow,
            pads: st.padsOpen,
            activeBrainling: this.ids[st.activeSlot] ?? null,
          });
        },
      });
    }
  }

  private deleteSlot(i: number): void {
    this.push({
      run: async () => {
        const id = this.ids[i];
        this.ids[i] = null;
        return id ? this.backend.deleteBrainling(id) : { ok: true, value: null };
      },
    });
  }

  private createSlot(i: number, slot: Slot): void {
    this.push({
      run: async () => {
        const r = await this.backend.createBrainling(slot);
        if (r.ok) this.ids[i] = r.value;
        return r;
      },
    });
  }

  private changeSlot(i: number, before: Slot, after: Slot): void {
    const change: Partial<Slot> = {};
    for (const k of ['name', 'color', 'brain', 'stars', 'teaches', 'practiced', 'look'] as const) {
      if (after[k] !== before[k]) (change as Record<string, unknown>)[k] = after[k];
    }
    if (Object.keys(change).length > 0) {
      this.push({
        run: () => {
          const id = this.ids[i];
          return id ? this.backend.changeBrainling(id, change) : Promise.resolve(skipped);
        },
      });
    }
    const delta = lessonsDelta(before.dataset, after.dataset);
    if (delta.kind !== 'none') {
      // In chunks under the server's request limit, each its own job so a retry never repeats one
      // (#174); a replace clears with its first chunk and appends the rest.
      splitLessons(delta.lessons).forEach((chunk, k) => {
        this.push({
          run: () => {
            const id = this.ids[i];
            return id
              ? this.backend.writeLessons(id, chunk, delta.kind === 'replace' && k === 0)
              : Promise.resolve(skipped);
          },
        });
      });
    }
  }

  private syncCourses(before: Course[], after: Course[], tryTicks: number): void {
    if (before === after) return;
    const old = new Map(before.map((c) => [c.id, c]));
    const now = new Set(after.map((c) => c.id));
    // A course keeps its own time limit; older ones take the current one.
    const data = (c: Course): CourseData => ({
      name: c.name,
      layout: c.layout,
      tryTicks: c.tryTicks ?? tryTicks,
    });
    for (const c of after) {
      const was = old.get(c.id);
      if (was === c) continue;
      if (!was) {
        this.push({
          run: async () => {
            const r = await this.backend.createCourse(data(c));
            if (r.ok) this.courseIds.set(c.id, r.value);
            return r;
          },
        });
      } else {
        this.push({
          run: () => {
            const id = this.courseIds.get(c.id);
            return id ? this.backend.updateCourse(id, data(c)) : Promise.resolve(skipped);
          },
        });
      }
    }
    for (const c of before) {
      if (now.has(c.id)) continue;
      this.push({
        run: () => {
          const id = this.courseIds.get(c.id);
          this.courseIds.delete(c.id);
          return id ? this.backend.deleteCourse(id) : Promise.resolve(skipped);
        },
      });
    }
  }

  private push(job: Job): void {
    if (this.stopped) return;
    if (job.key && this.queue.some((j) => j.key === job.key)) return;
    this.queue.push(job);
    this.running ??= this.pump().finally(() => {
      this.running = null;
    });
  }

  private trouble(why: 'offline' | 'refused' | null): void {
    const saveTrouble = this.refused ? 'refused' : why;
    if (this.store.getState().saveTrouble !== saveTrouble) this.store.setState({ saveTrouble });
  }

  /** Read through a method: `stop()` can run while a retry waits. */
  private halted(): boolean {
    return this.stopped;
  }

  private async pump(): Promise<void> {
    let job: Job | undefined;
    while (!this.stopped && (job = this.queue.shift())) {
      for (let wait = 1000; ; wait = Math.min(wait * 2, MAX_BACKOFF_MS)) {
        const r = await job.run();
        if (r.ok) {
          this.trouble(null);
          break;
        }
        if (r.why === 'signed-out') {
          this.stop();
          this.opts.onSignedOut();
          return;
        }
        if (r.why === 'refused') {
          this.refused = true;
          this.trouble('refused');
          break;
        }
        this.trouble('offline');
        await this.opts.wait(wait);
        if (this.halted()) return;
      }
    }
  }
}
