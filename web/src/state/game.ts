import type { Cue, Sfx } from '../audio/sfx';
import type { Controls } from '../input/controls';
import type { EventLog } from '../log/events';
import { FINE_TUNE_EPOCHS, type Trained } from '../sim/protocol';
import { tidyFrames, type Spot } from './tidy';
import {
  Action,
  MODE_CODE,
  SampleKind,
  frameFromWorld,
  parseGoal,
  parseWorld,
  type Frame,
  type Goal,
  type Mode,
} from '../sim/types';
import { exportSlot, MAX_NAME, type Look, type Slot, STEADY_TESTS, steadyIq } from '../storage/brainlingFile';
import { MAX_COURSE_NAME, STARTERS, type Course } from '../storage/courses';
import { courseGoal, courseKey, goalPossible } from './goal';
import { Reactions } from './reactions';
import { stickAction } from '../input/joystick';
import type { AppStore, TryResult } from './store';

/** Simulation tick length (10 ticks per second). */
export const TICK_MS = 100;
/** Teach asks "Did you show it?" after the kid stops driving this long (3 s) mid-demonstration (#148). */
export const TEACH_ASK_IDLE_TICKS = 30;
/** Default Try time limit in ticks (60 s); courses can change it. */
export const TRY_TICKS = 600;
/** Simulation ticks per second. */
export const TICKS_PER_SECOND = 10;
/** Shortest and longest Try a course designer can choose (seconds), and the step. */
export const TRY_SECONDS_MIN = 15;
export const TRY_SECONDS_MAX = 300;
export const TRY_SECONDS_STEP = 15;
/** The cells after `from` up to and including `to`, stepping one edge at a time (never corner to
 *  corner). */
export function cellsBetween(from: [number, number], to: [number, number]): [number, number][] {
  let [x, z] = from;
  const dx = Math.abs(to[0] - x);
  const dz = Math.abs(to[1] - z);
  const sx = Math.sign(to[0] - x);
  const sz = Math.sign(to[1] - z);
  const cells: [number, number][] = [];
  for (let ix = 0, iz = 0; ix < dx || iz < dz; ) {
    // Step along whichever axis is further behind the straight line.
    if ((0.5 + ix) / dx < (0.5 + iz) / dz) {
      x += sx;
      ix += 1;
    } else {
      z += sz;
      iz += 1;
    }
    cells.push([x, z]);
  }
  return cells;
}

/** How many of each thing a course can hold (the simulation's limits, `sim/src/world.rs`), and what
 *  to call them. */
export const COURSE_LIMITS: Record<string, { max: number; name: string }> = {
  Wall: { max: 200, name: 'walls' },
  Ball: { max: 3, name: 'balls' },
  HomePad: { max: 3, name: 'homes' },
  Door: { max: 6, name: 'doors' },
  Spooky: { max: 5, name: 'spooky blocks' },
};

/** "That's as many walls as a course can have (200)." */
export function limitHint(kind: string): string {
  const l = COURSE_LIMITS[kind] ?? { max: 0, name: 'of those' };
  return `That's as many ${l.name} as a course can have (${String(l.max)}).`;
}

/** Runs `fn` after the browser has painted the current state (so a tap's response shows first). */
export function afterPaint(fn: () => void): void {
  requestAnimationFrame(() => {
    setTimeout(fn, 0);
  });
}

/** A blank course: an empty field with the Brainling in the middle, the kid's avatar, and no goal. */
export const BLANK_COURSE = JSON.stringify({
  objects: [],
  brainling: { x: 10, z: 10, heading: 0, holding: null, last_action: 'wait' },
  avatar: { x: 3, z: 17, heading: 0 },
  next_id: 1,
});
/** The countdown ticks audibly during the last 5 seconds. */
export const TICK_SOUND_FROM = 50;
/** Ticks without kid input before control returns to the Brainling (1.5 s). */
export const WHEEL_TICKS = 15;
/** Ticks the arena stays still after a delivery before the Try ends (1 s). */
export const CHEER_TICKS = 10;

/** The subset of a WASM tick result the game reads. */
export interface TickLike {
  readonly brainling_x: number;
  readonly brainling_z: number;
  readonly brainling_heading: number;
  readonly avatar_x: number;
  readonly avatar_z: number;
  readonly avatar_heading: number;
  readonly ball_ids: Uint32Array;
  readonly balls: Float32Array;
  readonly holding: number | undefined;
  readonly action: number;
  readonly grabbed: boolean;
  readonly dropped: boolean;
  readonly delivered: boolean;
  readonly trapped: boolean;
  readonly saliency: Float32Array;
  readonly sense_saliency: Float32Array;
  readonly nose: Float32Array;
  readonly ray_distances: Float32Array;
  readonly observation: Float32Array;
  readonly opened_doors: Uint32Array;
  readonly goal_fired: Uint32Array;
  readonly goal_progress: number;
  readonly goal_complete: boolean;
  free(): void;
}

/** The subset of the WASM `Session` the game uses. */
export interface SessionLike {
  load_world(json: string): void;
  world_json(): string;
  edit_world(op: string): void;
  step(b: number | null | undefined, a: number | null | undefined, mode: number): TickLike;
  begin_try(): void;
  end_try(): void;
  brain_load(b64: string): void;
  start_recording(): void;
  stop_recording(): string;
  set_goal(json: string): void;
}

/** Everything the game talks to. */
export interface GameDeps {
  session: SessionLike;
  trainer: {
    train(brain: string, dataset: string, maxEpochs?: number): Promise<Trained>;
    /** Runs the IQ test on a brain (#188). */
    iq(brain: string): Promise<{ iq: number; levels: number[] }>;
  };
  datasetAppend: (dataset: string, obs: Float32Array, actions: Uint8Array, kind: number) => string;
  freshBrain: (seed: number) => string;
  datasetLen: (dataset: string) => number;
  log: EventLog;
  sfx: Sfx;
  controls: Controls;
  store: AppStore;
  random: () => number;
  nowIso: () => string;
}

/** A buffer of recorded frames. */
class Recording {
  obs: number[] = [];
  actions: number[] = [];
  /** Where the Brainling was for each frame (Teach records them, for tidying, #250). */
  spots: Spot[] = [];

  /** Adds one frame (and where the Brainling was, when known). */
  push(obs: Float32Array, action: number, spot?: Spot): void {
    for (const v of obs) this.obs.push(v);
    this.actions.push(action);
    if (spot) this.spots.push(spot);
  }

  /** Tidies the demonstration (#250) when every frame has its spot; returns the frames left. */
  tidy(): number {
    if (this.spots.length !== this.actions.length) return 0;
    const width = this.actions.length > 0 ? this.obs.length / this.actions.length : 0;
    const kept = tidyFrames(this.spots);
    this.obs = kept.flatMap((i) => this.obs.slice(i * width, (i + 1) * width));
    this.actions = kept.map((i) => this.actions[i] ?? Action.Wait);
    this.spots = kept.map((i) => this.spots[i] ?? { x: 0, z: 0, holding: false });
    return this.spots.length;
  }

  /** Number of frames. */
  get length(): number {
    return this.actions.length;
  }

  /** Drops trailing frames whose action is `action` (e.g. idle Waits before Done). */
  trimTrailing(action: number): void {
    const width = this.actions.length > 0 ? this.obs.length / this.actions.length : 0;
    let keep = this.actions.length;
    while (keep > 0 && this.actions[keep - 1] === action) keep -= 1;
    this.actions.length = keep;
    this.obs.length = keep * width;
    this.spots.length = Math.min(this.spots.length, keep);
  }

  /** Moves all of `other`'s frames onto the end of this buffer. */
  take(other: Recording): void {
    this.obs.push(...other.obs);
    this.actions.push(...other.actions);
    this.spots.push(...other.spots);
    other.clear();
  }

  /** Empties the buffer. */
  clear(): void {
    this.obs = [];
    this.actions = [];
    this.spots = [];
  }
}

/** Stars for a Try: 3 for a solo delivery, 2 when the Brainling made at least half the moves, 1 for
 *  a delivery with lots of help, and 0 when no ball reached home. */
export function scoreTry(delivered: boolean, autonomous: number, corrections: number): number {
  if (!delivered) return 0;
  if (corrections === 0) return 3;
  return autonomous / (autonomous + corrections) >= 0.5 ? 2 : 1;
}

/** Converts a tick result into a render frame. */
export function toFrame(r: TickLike): Frame {
  const ids = Array.from(r.ball_ids);
  const pos = Array.from(r.balls);
  return {
    brainling: { x: r.brainling_x, z: r.brainling_z, heading: r.brainling_heading },
    avatar: { x: r.avatar_x, z: r.avatar_z, heading: r.avatar_heading },
    balls: ids.map((id, i) => ({ id, x: pos[2 * i] ?? 0, z: pos[2 * i + 1] ?? 0 })),
    holding: r.holding ?? null,
    saliency: Array.from(r.saliency),
    sense: Array.from(r.sense_saliency),
    nose: r.nose.length >= 2 ? { x: r.nose[0] ?? 0, z: r.nose[1] ?? 0 } : null,
    rays: Array.from(r.ray_distances),
    action: r.action,
  };
}

/** The teach-a-trick loop: modes, recording, Try, take-the-wheel, Good job and training. */
export class Game {
  /** Frame before the latest tick (for interpolation). */
  prev: Frame;
  /** Latest frame. */
  curr: Frame;
  /** Interpolation factor between `prev` and `curr`. */
  alpha = 0;
  private acc = 0;
  private readonly teach = new Recording();
  private readonly autonomous = new Recording();
  private readonly corrections = new Recording();
  /** Idle ticks while the kid has the wheel: kept only if the kid acts again before hand-back. */
  private readonly pendingWaits = new Recording();
  private tryTick = 0;
  /** Ticks on the Try clock, which only runs while the Brainling acts on its own. */
  private clock = 0;
  private lastKidTick = -WHEEL_TICKS;
  private readonly reactions = new Reactions();
  /** Ticks left in the post-delivery pause (0 when not cheering). */
  private cheering = 0;
  private trainPending = false;
  /** Ticks since the kid last drove, during a demonstration. */
  private teachIdle = 0;

  /** Creates the game around a session whose world is already loaded. */
  constructor(private readonly d: GameDeps) {
    this.curr = frameFromWorld(d.store.getState().world);
    this.prev = this.curr;
  }

  /** Shorthand for the current store state. */
  private get s() {
    return this.d.store.getState();
  }

  /** The active slot, if any. */
  activeSlot(): Slot | null {
    return this.s.slots[this.s.activeSlot] ?? null;
  }

  /** Logs an event against the active slot. */
  private log(type: Parameters<EventLog['log']>[0], data: Record<string, unknown> = {}): void {
    this.d.log.log(type, this.s.activeSlot, data);
  }

  /** Plays a cue. */
  private cue(c: Cue): void {
    this.d.sfx.play(c);
  }

  /** Advances real time; runs whole ticks and updates the interpolation factor. */
  advance(dtMs: number): void {
    this.acc += Math.min(dtMs, 250);
    while (this.acc >= TICK_MS) {
      this.acc -= TICK_MS;
      this.tick();
    }
    this.alpha = this.acc / TICK_MS;
  }

  /** Runs one simulation tick. */
  tick(): void {
    const { mode, recording, tryActive } = this.s;
    const kid = this.d.controls.brainlingAction(this.curr.holding !== null, (x, y) =>
      stickAction(x, y, this.s.view.yaw, this.curr.brainling.heading),
    );
    // The kid's avatar is out of play (#145): it never moves.
    const avatar = null;
    let r: TickLike;
    if (mode === 'teach' && this.s.teachAsk) {
      // Waiting for the kid's answer: nothing moves and nothing is recorded.
      r = this.d.session.step(null, avatar, MODE_CODE.build);
    } else if (mode === 'teach') {
      if (!recording && kid !== null) this.startRecording();
      // Where it was when it looked (the observation is taken before the step).
      const at = { x: this.curr.brainling.x, z: this.curr.brainling.z, holding: this.curr.holding !== null };
      r = this.d.session.step(kid, avatar, MODE_CODE.teach);
      if (this.s.recording) {
        this.teach.push(r.observation, r.action, at);
        this.teachIdle = kid === null ? this.teachIdle + 1 : 0;
        // Kids don't know to tap the small ✅ (#148): ask once the demonstration reaches the goal
        // or the kid stops. (Setting a goal has its own "That's the goal".)
        if (!this.s.goalSetting && (r.goal_complete || this.teachIdle >= TEACH_ASK_IDLE_TICKS)) {
          this.d.store.setState({ teachAsk: true });
        }
      }
    } else if (mode === 'try' && tryActive && this.cheering > 0) {
      // Made it home: hold still for a moment so the kid sees it, then end the Try.
      this.cheering -= 1;
      r = this.d.session.step(null, avatar, MODE_CODE.build);
    } else if (mode === 'try' && tryActive) {
      this.tryTick += 1;
      if (kid !== null) {
        if (!this.s.wheel) {
          this.d.store.setState({ wheel: true, helped: true });
          this.log('take_wheel', { tick: this.tryTick });
          this.cue('take-wheel');
        }
        this.lastKidTick = this.tryTick;
      } else if (this.s.wheel && this.tryTick - this.lastKidTick >= WHEEL_TICKS) {
        // Hand-back: the idle wait before the Brainling takes over isn't a correction.
        this.pendingWaits.clear();
        this.d.store.setState({ wheel: false });
      }
      const wheel = this.s.wheel;
      r = this.d.session.step(wheel ? (kid ?? Action.Wait) : null, avatar, MODE_CODE.try);
      if (!wheel) {
        this.autonomous.push(r.observation, r.action);
      } else if (kid === null) {
        this.pendingWaits.push(r.observation, r.action);
      } else {
        // A deliberate pause between two of the kid's moves is part of the correction.
        this.corrections.take(this.pendingWaits);
        this.corrections.push(r.observation, r.action);
      }
      if (!wheel) {
        // The clock pauses while the kid is helping.
        this.clock += 1;
        const ticksLeft = Math.max(0, this.s.tryLimit - this.clock);
        this.d.store.setState({ praiseFrames: this.autonomous.length, ticksLeft });
        if (ticksLeft > 0 && ticksLeft <= TICK_SOUND_FROM && ticksLeft % 10 === 0) this.cue('tick');
      }
    } else {
      r = this.d.session.step(kid, avatar, MODE_CODE.build);
    }
    if (r.grabbed) this.cue('grab');
    if (r.dropped) this.cue('drop');
    if (r.opened_doors.length > 0) {
      this.cue('door');
      this.d.store.setState({ world: parseWorld(this.d.session.world_json()) });
    }
    // Made it the moment the goal becomes complete (it stays complete while the Brainling cheers).
    const madeIt = mode === 'try' && tryActive && this.cheering === 0 && !this.s.madeIt && r.goal_complete;
    if (r.goal_progress !== this.s.goalProgress) {
      this.d.store.setState({ goalProgress: r.goal_progress });
      if (r.goal_fired.length > 0) {
        this.log('goal_step', { progress: r.goal_progress, complete: r.goal_complete });
        // Each step done rings the till; the whole goal gets applause (in a Try, when it's won).
        if (!r.goal_complete) this.cue('goal-step');
        else if (mode !== 'try') this.cue('goal-complete');
        // A step that isn't the last gives the Try its full time again (#141), so each step of a
        // long course gets the whole limit. The Try's total time still counts every step.
        if (mode === 'try' && tryActive && !r.goal_complete) {
          this.clock = 0;
          this.d.store.setState({ ticksLeft: this.s.tryLimit, timeBonus: this.s.timeBonus + 1 });
        }
      }
    }
    const trappedNow = mode === 'try' && tryActive && this.cheering === 0 && r.trapped && !madeIt;
    this.prev = this.curr;
    this.curr = toFrame(r);
    const autonomous = mode === 'try' && tryActive && this.cheering === 0 && !this.s.wheel;
    for (const c of this.reactions.observe(this.prev, this.curr, {
      action: r.action,
      grabbed: r.grabbed,
      dropped: r.dropped,
      autonomous,
    })) {
      this.cue(c);
    }
    r.free();
    if (madeIt) {
      this.cheering = CHEER_TICKS;
      this.d.store.setState({ madeIt: true, wheel: false });
      this.cue('goal-complete');
      return;
    }
    if (trappedNow) {
      this.cue('bump');
      this.stopTry(false, true);
      return;
    }
    if (mode === 'try' && tryActive && this.cheering === 0 && this.s.madeIt) this.stopTry();
    else if (mode === 'try' && tryActive && this.clock >= this.s.tryLimit) this.stopTry(true);
  }

  /** Re-reads the world from the session and snaps the render frame to it. */
  private refreshWorld(updateLayout: boolean): void {
    const json = this.d.session.world_json();
    const world = parseWorld(json);
    this.d.store.setState(
      updateLayout
        ? { world, layout: json, goalProgress: world.progress }
        : { world, goalProgress: world.progress },
    );
    this.curr = frameFromWorld(world);
    this.prev = this.curr;
  }

  /** Switches mode, cleanly ending any Teach recording or Try in progress. */
  setMode(mode: Mode): void {
    const from = this.s.mode;
    if (from === mode) return;
    if (from === 'teach') this.cancelTeach();
    if (from === 'try' && this.s.tryActive) this.stopTry();
    this.d.store.setState({ mode, result: null, retryAfterTraining: false });
    this.log('mode_change', { from, to: mode });
    if (mode === 'teach') this.newTeachRound();
    if (mode === 'try') this.startTry();
  }

  /** Starts recording a demonstration (on the kid's first Brainling input). */
  private startRecording(): void {
    this.teach.clear();
    this.teachIdle = 0;
    this.d.store.setState({ recording: true });
    this.log('teach_start');
  }

  /** Starts a demonstration round from a slightly shuffled copy of the Build layout. */
  private newTeachRound(): void {
    this.d.session.begin_try();
    this.refreshWorld(false);
  }

  /** Abandons a recording and restores the exact Build layout (leaving Teach without Done). */
  private cancelTeach(): void {
    if (this.s.goalSetting) {
      this.d.session.stop_recording();
      this.d.store.setState({ goalSetting: false });
      this.log('goal_cancel');
    }
    this.teach.clear();
    this.d.store.setState({ recording: false, teachAsk: false });
    this.d.session.end_try();
    this.refreshWorld(false);
  }

  /** 🔄 Show again: throws this demonstration away and starts a fresh round (#148). */
  teachAgain(): void {
    if (!this.s.recording) return;
    this.log('teach_again', { ticks: this.teach.length });
    this.teach.clear();
    this.d.store.setState({ recording: false, teachAsk: false });
    this.d.session.end_try();
    this.newTeachRound();
  }

  /** Done: stores the demonstration, resets the arena and trains. */
  teachDone(): void {
    if (!this.s.recording) return;
    const ticks = this.teach.length;
    // Idle ticks between the last real input and pressing Done would teach "sit still here".
    this.teach.trimTrailing(Action.Wait);
    const trimmed = this.teach.length;
    // Wandering off and coming back teaches doubling back (#250): those loops go.
    const frames = this.teach.tidy();
    this.appendFrames(this.teach, SampleKind.Demo);
    this.d.store.setState({ recording: false, teachAsk: false });
    this.updateSlot((s) => ({ ...s, teaches: s.teaches + 1 }));
    this.log('teach_end', { ticks, frames, tidied: trimmed - frames });
    this.d.session.end_try();
    this.newTeachRound();
    this.requestTraining();
  }

  /** Set goal: switches to Teach, where the kid demonstrates the course's goal once. */
  startGoal(): void {
    this.d.store.setState({ goalReview: null });
    if (this.s.mode === 'teach') {
      this.cancelTeach();
      this.newTeachRound();
    } else {
      this.setMode('teach');
    }
    this.d.session.start_recording();
    this.d.store.setState({ goalSetting: true });
    this.log('goal_start');
  }

  /** That's the goal: the demonstration ends (and counts as a lesson); its goal opens for review. */
  goalDone(): void {
    if (!this.s.goalSetting) return;
    const json = this.d.session.stop_recording();
    this.d.store.setState({ goalSetting: false });
    if (this.s.recording) this.teachDone();
    this.setMode('build');
    const goal = json ? parseGoal(json) : null;
    this.d.store.setState({ goalReview: { goal } });
    this.log('goal_demo', { rules: goal?.rules.length ?? 0 });
  }

  /** Replaces the goal under review (after the kid edits it). */
  editGoal(goal: Goal | null): void {
    if (this.s.goalReview) this.d.store.setState({ goalReview: { goal } });
  }

  /** Saves the reviewed goal into the course. */
  saveGoal(): void {
    const goal = this.s.goalReview?.goal;
    if (!goal) return;
    try {
      this.d.session.set_goal(JSON.stringify(goal));
    } catch (e) {
      console.error('goal rejected', e);
      return;
    }
    this.refreshWorld(true);
    this.d.store.setState({ goalReview: null });
    this.log('goal_set', { rules: goal.rules.length });
  }

  /** Closes the review without changing the course's goal. */
  closeGoalReview(): void {
    if (!this.s.goalReview) return;
    this.d.store.setState({ goalReview: null });
    this.log('goal_cancel');
  }

  /** Saves the current course (layout and goal) under `name`, replacing a saved one of that name. */
  saveCourse(name: string): void {
    const clean = name.trim().slice(0, MAX_COURSE_NAME);
    if (!clean) return;
    // Saving under a sibling's course name makes this kid's own course (theirs isn't touched).
    const same = this.s.courses.find((c) => c.name === clean && c.mine !== false);
    const course: Course = {
      id: same?.id ?? `${this.d.nowIso()}-${Math.floor(this.d.random() * 1e9)}`,
      name: clean,
      layout: this.s.layout,
      savedAt: this.d.nowIso(),
      mine: true,
      tryTicks: this.s.tryLimit,
    };
    const courses = same
      ? this.s.courses.map((c) => (c.id === same.id ? course : c))
      : [...this.s.courses, course];
    this.d.store.setState({ courses });
    this.log('course_save', { name: clean, replaced: Boolean(same) });
  }

  /** Makes a saved or starter course the current course (in Build). Returns false when unusable. */
  loadCourse(id: string): boolean {
    const course = [...STARTERS, ...this.s.courses].find((c) => c.id === id);
    if (!course) return false;
    this.setMode('build');
    try {
      this.d.session.load_world(course.layout);
    } catch {
      return false;
    }
    this.refreshWorld(true);
    this.d.store.setState({ coursesOpen: false, tryLimit: course.tryTicks ?? TRY_TICKS });
    this.log('course_load', { name: course.name, starter: id.startsWith('starter-') });
    return true;
  }

  /** True when the arena is blank or matches a saved or starter course, so starting a new one
   *  loses nothing. */
  arenaSaved(): boolean {
    const key = courseKey(this.s.layout);
    return [BLANK_COURSE, ...STARTERS.map((c) => c.layout), ...this.s.courses.map((c) => c.layout)].some(
      (layout) => courseKey(layout) === key,
    );
  }

  /** Clears the arena to a blank course (in Build): no objects, no goal, the default time limit. */
  newCourse(): void {
    this.setMode('build');
    this.d.session.load_world(BLANK_COURSE);
    this.refreshWorld(true);
    this.d.store.setState({ tryLimit: TRY_TICKS, coursesOpen: false, newCourseOpen: false });
    this.log('course_new');
  }

  /** Build: changes the course's Try time limit by `seconds` (in steps, kept within limits). */
  changeTryTime(seconds: number): void {
    const now = Math.round(this.s.tryLimit / TICKS_PER_SECOND);
    const next = Math.min(TRY_SECONDS_MAX, Math.max(TRY_SECONDS_MIN, now + seconds));
    if (next === now) return;
    this.d.store.setState({ tryLimit: next * TICKS_PER_SECOND });
    this.log('course_time', { seconds: next });
  }

  /** The 🆕 button: a new course right away when nothing would be lost, otherwise ask first. */
  askNewCourse(): void {
    if (this.arenaSaved()) this.newCourse();
    else this.d.store.setState({ newCourseOpen: true, coursesOpen: false });
  }

  /** Renames a saved course. */
  renameCourse(id: string, name: string): void {
    const clean = name.trim().slice(0, MAX_COURSE_NAME);
    if (!clean || !this.s.courses.some((c) => c.id === id && c.mine !== false)) return;
    this.d.store.setState({ courses: this.s.courses.map((c) => (c.id === id ? { ...c, name: clean } : c)) });
    this.log('course_rename', { name: clean });
  }

  /** Deletes a saved course. */
  deleteCourse(id: string): void {
    if (!this.s.courses.some((c) => c.id === id && c.mine !== false)) return;
    this.d.store.setState({ courses: this.s.courses.filter((c) => c.id !== id) });
    this.log('course_delete');
  }

  /** Starts a Try: shuffle, then the Brainling acts on its own. A course lacking what its goal
   *  needs asks for a goal instead. */
  startTry(): void {
    if (this.s.tryActive) return;
    if (!goalPossible(this.s.world)) {
      this.d.store.setState({ needsGoal: true, result: null });
      this.log('goal_missing');
      return;
    }
    this.d.session.begin_try();
    this.refreshWorld(false);
    this.reactions.reset();
    this.autonomous.clear();
    this.corrections.clear();
    this.pendingWaits.clear();
    this.tryTick = 0;
    this.clock = 0;
    this.lastKidTick = -WHEEL_TICKS;
    this.cheering = 0;
    this.d.store.setState({
      tryActive: true,
      wheel: false,
      praiseFrames: 0,
      helped: false,
      madeIt: false,
      result: null,
      ticksLeft: this.s.tryLimit,
    });
    this.log('try_start');
  }

  /** Stops the Try, restores the layout, and retrains if there were corrections. */
  stopTry(timeUp = false, trapped = false): void {
    if (!this.s.tryActive) return;
    const stepsDone = this.s.goalProgress; // before end_try restores the course (and resets it)
    this.d.session.end_try();
    this.refreshWorld(false);
    this.pendingWaits.clear();
    const corrections = this.corrections.length;
    const autonomous = this.autonomous.length;
    const { madeIt: delivered, helped } = this.s;
    const stars = scoreTry(delivered, autonomous, corrections);
    if (stars > 0) this.updateSlot((s) => ({ ...s, stars: s.stars + stars }));
    const result: TryResult = {
      delivered,
      helped,
      autonomy: autonomous + corrections > 0 ? autonomous / (autonomous + corrections) : 1,
      stars,
      total: this.activeSlot()?.stars ?? 0,
      timeUp: timeUp && !delivered,
      trapped,
      steps: delivered ? courseGoal(this.s.world).rules.length : stepsDone,
      totalSteps: courseGoal(this.s.world).rules.length,
    };
    this.cheering = 0;
    // Every Try ends in the result modal, which holds all the next-step actions.
    this.d.store.setState({ tryActive: false, wheel: false, result });
    this.log('try_end', {
      ticks: this.tryTick,
      corrections,
      autonomousFrames: autonomous,
      delivered,
      stars,
      timeUp: result.timeUp,
      trapped,
    });
    if (corrections > 0) {
      this.appendFrames(this.corrections, SampleKind.Correction);
      this.requestTraining();
    }
  }

  /** "Good job!": the Try's autonomous frames become training data. Not offered once the
   *  kid has taken the wheel, because the frames before the takeover are usually the mistake. */
  goodJob(): void {
    const frames = this.autonomous.length;
    if (frames === 0 || this.s.helped) return;
    this.appendFrames(this.autonomous, SampleKind.GoodJob);
    this.d.store.setState({ praiseFrames: 0, celebrate: this.s.celebrate + 1 });
    this.cue('good-job');
    this.log('good_job', { frames });
    this.requestTraining();
  }

  /** "Good job! Try again": answers the tap at once (the card closes, cheering, the get-ready
   *  countdown), then, after the screen has updated, adds the lessons and trains. The next Try
   *  starts from [`Game.readyToGo`] once the countdown and the learning are both done (#171). */
  praiseAndRetry(): void {
    const frames = this.autonomous.length;
    const praise = frames > 0 && !this.s.helped;
    this.d.store.setState({
      result: null,
      getReady: true,
      ...(praise ? { praiseFrames: 0, celebrate: this.s.celebrate + 1 } : {}),
    });
    if (!praise) return;
    this.cue('good-job');
    this.log('good_job', { frames });
    afterPaint(() => {
      this.appendFrames(this.autonomous, SampleKind.GoodJob);
      this.requestTraining();
    });
  }

  /** The get-ready countdown ended: start the next Try, or once learning finishes. */
  readyToGo(): void {
    this.d.store.setState({ getReady: false });
    if (this.s.training) this.d.store.setState({ retryAfterTraining: true });
    else this.startTry();
  }

  /** "Teach more": leave Try for Teach. */
  teachMore(): void {
    this.setMode('teach');
  }

  /** Appends a recording to the active slot's dataset and clears it. */
  private appendFrames(rec: Recording, kind: number): void {
    if (rec.length > 0) {
      const obs = Float32Array.from(rec.obs);
      const actions = Uint8Array.from(rec.actions);
      this.updateSlot((s) => ({ ...s, dataset: this.d.datasetAppend(s.dataset, obs, actions, kind) }));
    }
    rec.clear();
  }

  /** Replaces the active slot via `fn`. */
  private updateSlot(fn: (s: Slot) => Slot, index = this.s.activeSlot): void {
    const slots = [...this.s.slots];
    const slot = slots[index];
    if (!slot) return;
    slots[index] = fn(slot);
    this.d.store.setState({ slots });
  }

  /** Measures a newly trained brain's IQ in the worker, without holding up the game (#188). A
   *  rise is celebrated; a drop just updates the number (kids shouldn't feel punished for
   *  experimenting). */
  private measureIq(index: number, brain: string): void {
    void this.d.trainer
      .iq(brain)
      .then(({ iq, levels }) => {
        const slot = this.s.slots[index];
        // Trained again (or replaced) meanwhile: that brain gets its own measurement.
        if (slot?.brain !== brain) return;
        // What kids see is steady: the average of the latest tests (#198).
        const before = slot.iq;
        const recent = [...(slot.iqRecent ?? []), iq].slice(-STEADY_TESTS);
        const steady = steadyIq(recent);
        // Its skills (#217): courses completed at each level, for the latest tests.
        const levelsRecent = [...(slot.levelsRecent ?? []), levels].slice(-STEADY_TESTS);
        this.updateSlot((s) => ({ ...s, iq: steady, iqRecent: recent, levelsRecent }), index);
        this.d.log.log('iq_measured', index, { iq, steady, before: before ?? null });
        if (before !== undefined && steady > before) {
          this.d.store.setState({ iqUp: { from: before, to: steady } });
          this.cue('goal-complete');
        }
      })
      .catch((e: unknown) => {
        console.error('IQ test failed', e);
      });
  }

  /** Brainlings Studio (#207): gives the active Brainling a new name, colour and look. Its brain,
   *  lessons and IQ stay as they are. A blank name keeps the old one. */
  restyle(change: { name: string; color: string; look: Look }): void {
    const name = change.name.trim().slice(0, MAX_NAME);
    this.updateSlot((s) => ({ ...s, name: name || s.name, color: change.color, look: change.look }));
    this.log('restyle', { ...change.look, color: change.color });
  }

  /** Trains the active slot's brain in the worker (queued if one is running). */
  requestTraining(): void {
    const index = this.s.activeSlot;
    const slot = this.s.slots[index];
    if (!slot) return;
    if (this.s.training) {
      this.trainPending = true;
      return;
    }
    this.d.store.setState({ training: true });
    void this.d.trainer
      // A Brainling that has practised (in the simulation's practice engine) only fine-tunes on a
      // lesson, so the lesson adds to practice instead of erasing it (#94).
      .train(slot.brain, slot.dataset, slot.practiced > 0 ? FINE_TUNE_EPOCHS : undefined)
      .then((res) => {
        this.updateSlot((s) => ({ ...s, brain: res.brain }), index);
        if (index === this.s.activeSlot) this.d.session.brain_load(res.brain);
        this.d.store.setState({ lastLoss: res.finalLoss });
        this.d.log.log('train_complete', index, {
          loss: res.finalLoss,
          epochs: res.epochs,
          samples: res.samples,
          ms: Math.round(res.ms),
        });
        this.cue('learn-done');
        this.measureIq(index, res.brain);
      })
      .catch((e: unknown) => {
        console.error('training failed', e);
      })
      .finally(() => {
        this.d.store.setState({ training: false });
        if (this.trainPending) {
          this.trainPending = false;
          this.requestTraining();
        } else if (this.s.retryAfterTraining) {
          this.d.store.setState({ retryAfterTraining: false });
          this.startTry();
        }
      });
  }

  /** Build: tap a cell to place the selected object, restyle a ball or pad there to the selected
   *  colour or symbol, or remove what is there. */
  tapCell(cx: number, cz: number): void {
    if (this.s.mode !== 'build') return;
    const { palette, ballColour, padSymbol } = this.s;
    const here = this.objectAt(cx, cz);
    let op: Record<string, unknown>;
    if (!here) {
      op = { op: 'place', kind: palette, x: cx, z: cz, colour: ballColour, symbol: padSymbol };
    } else if (palette === 'ball' && here.kind === 'ball' && here.colour !== ballColour) {
      op = { op: 'restyle', x: cx, z: cz, colour: ballColour };
    } else if (palette === 'home_pad' && here.kind === 'home_pad' && here.symbol !== padSymbol) {
      op = { op: 'restyle', x: cx, z: cz, symbol: padSymbol };
    } else {
      op = { op: 'remove', x: cx, z: cz };
    }
    if (this.edit(op)) this.log('world_edit', op);
  }

  /** A wall stroke in progress (drag to draw): erasing or drawing, the last cell, cells changed. */
  private stroke: { erase: boolean; last: [number, number]; count: number } | null = null;

  /** Build, Wall tool: starts a stroke at a cell. Starting on a wall erases walls; otherwise draws. */
  paintStart(cx: number, cz: number): void {
    if (this.s.mode !== 'build' || this.s.palette !== 'wall') return;
    const here = this.objectAt(cx, cz);
    this.stroke = { erase: here?.kind === 'wall', last: [cx, cz], count: 0 };
    this.paintCell(cx, cz);
  }

  /** Continues a stroke to a cell, filling every cell in between (edge to edge, so a drawn wall has
   *  no corner gaps a Brainling could slip through). */
  paintTo(cx: number, cz: number): void {
    const stroke = this.stroke;
    if (!stroke) return;
    for (const [x, z] of cellsBetween(stroke.last, [cx, cz])) this.paintCell(x, z);
    stroke.last = [cx, cz];
  }

  /** Ends a stroke: one log entry for the whole drag. */
  paintEnd(): void {
    const stroke = this.stroke;
    this.stroke = null;
    if (stroke && stroke.count > 0) {
      this.log('world_edit', { op: 'paint', kind: 'wall', erase: stroke.erase, count: stroke.count });
    }
  }

  private objectAt(cx: number, cz: number) {
    return this.s.world.objects.find((o) => Math.floor(o.x) === cx && Math.floor(o.z) === cz);
  }

  /** Draws a wall on an empty cell, or erases a wall; anything else is left alone. */
  private paintCell(cx: number, cz: number): void {
    const stroke = this.stroke;
    if (!stroke) return;
    const here = this.objectAt(cx, cz);
    const op = stroke.erase
      ? here?.kind === 'wall'
        ? { op: 'remove', x: cx, z: cz }
        : null
      : here
        ? null
        : { op: 'place', kind: 'wall', x: cx, z: cz };
    if (op && this.edit(op)) stroke.count += 1;
  }

  /** Build: drag a character to (x, z). Logs only when `final`. */
  moveBody(who: 'brainling' | 'avatar', x: number, z: number, final: boolean): void {
    if (this.s.mode !== 'build') return;
    const op = { op: who === 'brainling' ? 'move_brainling' : 'move_avatar', x, z };
    if (this.edit(op) && final) this.log('world_edit', op);
  }

  /** Applies an edit; returns false when the sim rejects it. */
  private edit(op: Record<string, unknown>): boolean {
    try {
      this.d.session.edit_world(JSON.stringify(op));
    } catch (e) {
      // A full course says so (other refusals, like a wall on the Brainling, are just skipped).
      const kind = /limit reached for (\w+)/.exec(String(e))?.[1];
      if (kind) this.d.store.setState({ buildHint: limitHint(kind) });
      return false;
    }
    this.refreshWorld(true);
    return true;
  }

  /** Leaves any Teach recording or Try before a slot change. */
  private settle(): void {
    if (this.s.mode === 'teach') {
      this.cancelTeach();
      this.newTeachRound();
    }
    this.stopTry();
  }

  /** Creates a new Brainling in slot `index` and makes it active. */
  createSlot(index: number, name: string, color: string): void {
    const slots = [...this.s.slots];
    slots[index] = {
      name,
      color,
      brain: this.d.freshBrain(Math.floor(this.d.random() * 0xffffffff)),
      dataset: '',
      createdAt: this.d.nowIso(),
      teaches: 0,
      stars: 0,
      practiced: 0,
    };
    this.d.store.setState({ slots });
    this.d.log.log('slot_created', index, { name, color });
    this.switchSlot(index);
  }

  /** Makes slot `index` active (the world stays as is). */
  switchSlot(index: number): void {
    const slot = this.s.slots[index];
    if (!slot) return;
    this.settle();
    this.d.session.brain_load(slot.brain);
    this.d.store.setState({ activeSlot: index });
    this.log('slot_switched', { slot: index });
  }

  /** Exports slot `index` as `.brainling` text. */
  exportSlot(index: number): string | null {
    const slot = this.s.slots[index];
    if (!slot) return null;
    this.d.log.log('export', index, { name: slot.name });
    return exportSlot(slot);
  }

  /** Imports a slot into `index`, replacing what is there. Returns false when its brain or dataset is unusable. */
  importSlot(index: number, slot: Slot): boolean {
    const active = this.activeSlot();
    try {
      this.d.datasetLen(slot.dataset);
      this.d.session.brain_load(slot.brain);
    } catch {
      if (active) this.d.session.brain_load(active.brain);
      return false;
    }
    if (index === this.s.activeSlot) this.settle();
    else if (active) this.d.session.brain_load(active.brain);
    const slots = [...this.s.slots];
    slots[index] = slot;
    this.d.store.setState({ slots });
    this.d.log.log('import', index, { name: slot.name });
    return true;
  }
}
