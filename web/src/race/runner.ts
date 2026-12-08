import { Race } from '../sim/wasm';
import { parseWorld, frameFromWorld, type Frame } from '../sim/types';
import { TICK_MS, toFrame } from '../state/game';
import { createAppStore, type AppStore } from '../state/store';
import { DEFAULT_LOOK, type Look, type Slot } from '../storage/brainlingFile';
import type { Outcome } from './api';

/** One Brainling's race, played on this tablet in step with the race's start (#169).
 *
 *  It runs the same simulation as the server's official run, with the same course, brain and
 *  seed, so it plays out exactly as the server's result says. Instead of counting frames it runs
 *  as many ticks as have passed since the start, so two tablets (and a slow frame) stay in step.
 *  It looks enough like the game (frames to draw, a store with the world) for the arena, objects
 *  and Brainling to draw it. */
export class RaceRunner {
  /** Frame before the latest tick (for smooth drawing). */
  prev: Frame;
  /** Latest frame. */
  curr: Frame;
  /** How far from `prev` to `curr` to draw, 0..1. */
  alpha = 0;
  /** Ticks run so far. */
  ticks = 0;
  /** The race is over (goal complete, stuck, or out of time). */
  done = false;
  /** How it has gone so far. */
  outcome: Outcome = { complete: false, trapped: false, ticks: 0, progress: 0 };
  /** What the arena draws: the world (doors open as goal steps are done) and the Brainling's colour. */
  readonly store: AppStore;
  private readonly race: Race;

  /** Throws when the course or brain can't be read. */
  constructor(
    world: string,
    brain: string,
    seed: number,
    limit: number,
    colour: string,
    look: Look = DEFAULT_LOOK,
  ) {
    this.race = new Race(world, brain, seed, limit);
    const start = parseWorld(this.race.world_json());
    // Only its colour and look matter to the drawing.
    const slot = { color: colour, look } as unknown as Slot;
    this.store = createAppStore({
      slots: [slot, null, null],
      activeSlot: 0,
      world: start,
      layout: world,
      muted: true,
      glow: false,
      padsOpen: false,
      tryLimit: limit,
    });
    this.store.setState({ mode: 'try' });
    this.curr = frameFromWorld(start);
    this.prev = this.curr;
  }

  /** Runs the race up to `elapsedMs` after the start. */
  advanceTo(elapsedMs: number): void {
    const target = Math.floor(Math.max(0, elapsedMs) / TICK_MS);
    while (!this.done && this.ticks < target) this.step();
    this.alpha = this.done ? 1 : Math.min(1, Math.max(0, elapsedMs / TICK_MS - this.ticks));
  }

  private step(): void {
    const r = this.race.step();
    // Never empty here: stepping stops once the race is done.
    if (!r) return;
    this.prev = this.curr;
    this.curr = toFrame(r);
    r.free();
    this.ticks += 1;
    const o = this.race.outcome();
    const progress = o.progress;
    this.outcome = { complete: o.complete, trapped: o.trapped, ticks: o.ticks, progress };
    o.free();
    this.done = this.race.done();
    // A goal step can open doors: draw the world as it is now.
    if (progress !== this.store.getState().goalProgress) {
      this.store.setState({ world: parseWorld(this.race.world_json()), goalProgress: progress });
    }
  }

  /** Drawing calls these in Build; a race never builds. */
  tapCell(): void {}
  paintStart(): void {}
  paintTo(): void {}
  paintEnd(): void {}
  moveBody(): void {}

  /** Frees the simulation. */
  dispose(): void {
    this.race.free();
  }
}
