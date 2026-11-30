import type { Cue } from '../audio/sfx';
import { Action, type Frame } from '../sim/types';

/** Footstep every N successful forward moves. */
export const STEP_EVERY = 3;
/** Minimum ticks between grunts. */
export const GRUNT_GAP = 6;
/** Ticks without real progress (while acting alone) before the Brainling sounds confused (2.5 s). */
export const CONFUSED_AFTER = 25;
/** Ticks between confused sounds. */
export const CONFUSED_GAP = 50;
/** Distance that counts as real progress. */
export const PROGRESS_DISTANCE = 0.6;

/** What happened in one tick, beyond the before/after frames. */
export interface TickInfo {
  /** Action index that was executed. */
  action: number;
  /** A ball was grabbed. */
  grabbed: boolean;
  /** A ball was dropped. */
  dropped: boolean;
  /** The Brainling chose the action itself (Try, nobody at the wheel). */
  autonomous: boolean;
}

/** Turns tick-by-tick events into the Brainling's little noises, rate-limited so they stay subtle. */
export class Reactions {
  private tick = 0;
  private bumping = false;
  private steps = 0;
  private lastGrunt = -Infinity;
  private anchor: { x: number; z: number } | null = null;
  private lastProgress = 0;
  private lastConfused = -Infinity;

  /** Forgets progress tracking (e.g. at the start of a Try, after the shuffle). */
  reset(): void {
    this.anchor = null;
    this.bumping = false;
  }

  /** Returns the cues to play for a tick from `prev` to `next`. */
  observe(prev: Frame, next: Frame, info: TickInfo): Cue[] {
    this.tick += 1;
    const cues: Cue[] = [];
    const moved = Math.hypot(next.brainling.x - prev.brainling.x, next.brainling.z - prev.brainling.z) > 1e-4;

    // Bump: a forward move that went nowhere. Once per contact.
    const blocked = info.action === Action.Forward && !moved;
    if (blocked && !this.bumping) cues.push('bump');
    this.bumping = blocked;

    // Footsteps: a soft patter while walking.
    if (info.action === Action.Forward && moved) {
      this.steps += 1;
      if (this.steps % STEP_EVERY === 0) cues.push('step');
    }

    // Grunt: grabbing at nothing, or no room to drop.
    const failedGrab = info.action === Action.Grab && !info.grabbed && prev.holding === null;
    const failedDrop = info.action === Action.Drop && !info.dropped && prev.holding !== null;
    if ((failedGrab || failedDrop) && this.tick - this.lastGrunt >= GRUNT_GAP) {
      cues.push('grunt');
      this.lastGrunt = this.tick;
    }

    // Confused: acting alone but going nowhere for a while.
    if (!info.autonomous) {
      this.anchor = null;
    } else if (
      !this.anchor ||
      Math.hypot(next.brainling.x - this.anchor.x, next.brainling.z - this.anchor.z) >= PROGRESS_DISTANCE
    ) {
      this.anchor = { x: next.brainling.x, z: next.brainling.z };
      this.lastProgress = this.tick;
    } else if (
      this.tick - this.lastProgress >= CONFUSED_AFTER &&
      this.tick - this.lastConfused >= CONFUSED_GAP
    ) {
      cues.push('confused');
      this.lastConfused = this.tick;
      this.lastProgress = this.tick;
    }
    return cues;
  }
}
