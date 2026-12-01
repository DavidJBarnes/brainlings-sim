import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Slot } from '../storage/brainlingFile';
import type { Course } from '../storage/courses';

/** How a finished Try went (shown in the result modal). */
export interface TryResult {
  /** The course's goal was reached. */
  delivered: boolean;
  /** The kid took the wheel at least once. */
  helped: boolean;
  /** Share of the Try's moves the Brainling made on its own (0–1). */
  autonomy: number;
  /** Stars earned (0–3). */
  stars: number;
  /** The Brainling's star total after this Try. */
  total: number;
  /** The Try clock ran out before a delivery. */
  timeUp: boolean;
  /** The Brainling touched a trap. */
  trapped: boolean;
  /** Goal steps done. */
  steps: number;
  /** Goal steps in all. */
  totalSteps: number;
}

/** How one practice chunk went. */
export interface PracticeChunk {
  /** Runs in the chunk. */
  runs: number;
  /** Share of runs that delivered the ball (0–1). */
  success: number;
  /** Share of runs that touched a trap (0–1). */
  traps: number;
}
import type { Colour, Goal, Mode, ObjectKind, PadSymbol, World } from '../sim/types';
import { DEFAULT_VIEW, type View } from '../scene/view';

/** UI-facing application state. */
export interface UiState {
  /** Current mode. */
  mode: Mode;
  /** Selected Build palette object. */
  palette: ObjectKind;
  /** Colour for new balls in Build. */
  ballColour: Colour;
  /** Symbol for new home pads in Build. */
  padSymbol: PadSymbol;
  /** The three Brainling slots. */
  slots: (Slot | null)[];
  /** Index of the active slot. */
  activeSlot: number;
  /** Current world (re-read after edits, shuffles and restores). */
  world: World;
  /** The Build layout as JSON (what gets saved). */
  layout: string;
  /** Global mute. */
  muted: boolean;
  /** Brain glow visibility. */
  glow: boolean;
  /** On-screen controls footer open. */
  padsOpen: boolean;
  /** Try time limit in ticks (10 per second); saved with the course. */
  tryLimit: number;
  /** Ticks left on the Try clock (paused while the kid has the wheel). */
  ticksLeft: number;
  /** False after a failed save. */
  saveOk: boolean;
  /** A training run is in progress. */
  training: boolean;
  /** Teach recording is in progress. */
  recording: boolean;
  /** Courses the kid saved. */
  courses: Course[];
  /** The course library is open. */
  coursesOpen: boolean;
  /** The kid is demonstrating the course's goal (in Teach). */
  goalSetting: boolean;
  /** How many goal steps are done right now (Teach and Try). */
  goalProgress: number;
  /** Try was asked for on a course that lacks what its goal needs. */
  needsGoal: boolean;
  /** The goal proposed by a demonstration, open for review; `goal: null` when nothing was achieved. */
  goalReview: { goal: Goal | null } | null;
  /** A Try is in progress. */
  tryActive: boolean;
  /** Autonomous frames available for "Good job!". */
  praiseFrames: number;
  /** The kid currently has the wheel. */
  wheel: boolean;
  /** The kid took the wheel at least once in the current (or last) Try. */
  helped: boolean;
  /** The current (or last) Try delivered a ball onto the home pad. */
  madeIt: boolean;
  /** Result of the last Try, while its modal is showing. */
  result: TryResult | null;
  /** "Good job! Try again" was pressed: the next Try starts once training finishes. */
  retryAfterTraining: boolean;
  /** Increments on every celebration (confetti, happy wiggle). */
  celebrate: number;
  /** Loss of the most recent training run. */
  lastLoss: number | null;
  /** Parent panel open. */
  parentOpen: boolean;
  /** Slot panel open. */
  slotsOpen: boolean;
  /** The active Brainling is practising. */
  practicing: boolean;
  /** Practice chunks completed this session (newest last). */
  /** Moves the kid steered during this training session (corrections). */
  trainHelp: number;
  /** Live training attempts watched this session, and how many reached the goal. */
  liveAttempts: { attempts: number; wins: number };
  practiceChunks: PracticeChunk[];
  /** A one-time message for the kid (e.g. after an upgrade), or null. */
  notice: string | null;
  /** Camera orbit and zoom chosen by the kid. */
  view: View;
}

/** The store type. */
export type AppStore = StoreApi<UiState>;

/** Creates the store with initial values. */
export function createAppStore(
  init: Pick<
    UiState,
    'slots' | 'activeSlot' | 'world' | 'layout' | 'muted' | 'glow' | 'padsOpen' | 'tryLimit'
  >,
): AppStore {
  return createStore<UiState>(() => ({
    mode: 'build',
    palette: 'ball',
    ballColour: 'red',
    padSymbol: 'star',
    saveOk: true,
    training: false,
    recording: false,
    courses: [],
    coursesOpen: false,
    goalSetting: false,
    goalProgress: 0,
    needsGoal: false,
    goalReview: null,
    tryActive: false,
    praiseFrames: 0,
    wheel: false,
    helped: false,
    madeIt: false,
    result: null,
    retryAfterTraining: false,
    ticksLeft: 0,
    celebrate: 0,
    lastLoss: null,
    parentOpen: false,
    slotsOpen: false,
    view: DEFAULT_VIEW,
    notice: null,
    practicing: false,
    liveAttempts: { attempts: 0, wins: 0 },
    trainHelp: 0,
    practiceChunks: [],
    ...init,
  }));
}
