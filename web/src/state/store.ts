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
  /** The skills panel is open (#217). */
  skillsOpen: boolean;
  /** Brainlings Studio is open (#207). */
  studioOpen: boolean;
  /** Teach asks "Did you show it?" (#148): the demonstration reached the goal, or the kid stopped. */
  teachAsk: boolean;
  /** Goal steps that gave the Try its full time again (#141); the timer flashes "+ time!". */
  timeBonus: number;
  /** Why saving to the account is failing right now (null: everything is saved or on its way). */
  saveTrouble: 'offline' | 'refused' | null;
  /** A training run is in progress. */
  training: boolean;
  /** Teach recording is in progress. */
  recording: boolean;
  /** Courses the kid saved. */
  courses: Course[];
  /** The course library is open. */
  coursesOpen: boolean;
  /** The "start a new course?" question is open (the arena has unsaved changes). */
  newCourseOpen: boolean;
  /** The course check's messages are open (Build). */
  checkOpen: boolean;
  /** A short message in Build (e.g. a limit reached), or null. */
  buildHint: string | null;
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
  /** The "Learning… 3, 2, 1, Go!" countdown after "Good job! Try again" is showing (#171). */
  getReady: boolean;
  /** Increments on every celebration (confetti, happy wiggle). */
  celebrate: number;
  /** Loss of the most recent training run. */
  lastLoss: number | null;
  /** The IQ just went up (#188): from, to (cleared once the banner has shown). */
  iqUp: { from: number; to: number } | null;
  /** Parent panel open. */
  parentOpen: boolean;
  /** Slot panel open. */
  slotsOpen: boolean;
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
    saveTrouble: null,
    training: false,
    recording: false,
    courses: [],
    coursesOpen: false,
    newCourseOpen: false,
    checkOpen: false,
    buildHint: null,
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
    getReady: false,
    ticksLeft: 0,
    studioOpen: false,
    skillsOpen: false,
    teachAsk: false,
    timeBonus: 0,
    celebrate: 0,
    lastLoss: null,
    iqUp: null,
    parentOpen: false,
    slotsOpen: false,
    view: DEFAULT_VIEW,
    notice: null,
    ...init,
  }));
}
