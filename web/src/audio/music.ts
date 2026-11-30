import { outputFor } from './output';
import type { AudioLike } from './sfx';

/** Background music for Try mode. */
export interface Music {
  /** Starts the tune (fades in) unless muted; remembers that it should play. */
  start(): void;
  /** Fades the tune out. */
  stop(): void;
  /** Mute silences at once; unmute resumes if the tune should be playing. */
  setMuted(muted: boolean): void;
  /** True while the tune is audible. */
  readonly audible: boolean;
}

/** Interval timer (injectable for tests). */
export interface Timer {
  /** Calls `fn` every `ms`. */
  every(fn: () => void, ms: number): unknown;
  /** Cancels a handle from `every`. */
  cancel(handle: unknown): void;
}

/** The browser's setInterval / clearInterval. */
export const browserTimer: Timer = {
  every: (fn, ms) => setInterval(fn, ms),
  cancel: (h) => {
    clearInterval(h as ReturnType<typeof setInterval>);
  },
};

/** Overall music volume: well under the sound effects. */
export const MUSIC_VOLUME = 0.15;
/** Seconds per step (eighth notes at 104 bpm). */
export const STEP_SECONDS = 60 / 104 / 2;
/** How far ahead notes are scheduled. */
const LOOKAHEAD = 0.4;
const ROOT = 261.63; // C4
const PENTATONIC = [0, 2, 4, 7, 9];
/** Chord roots (semitones) for a gentle I–V–vi–IV loop, one per bar. */
const CHORDS = [0, 7, 9, 5];
/** Melody phrases: pentatonic degrees per eighth note, −1 = rest. */
const PHRASES = [
  [4, -1, 5, -1, 7, -1, 5, 4, 2, -1, -1, -1, 4, -1, 2, -1],
  [2, -1, 4, -1, 5, -1, 4, -1, 7, -1, 6, 5, 4, -1, -1, -1],
  [5, -1, 4, 2, 4, -1, -1, 5, 7, -1, 5, -1, 4, -1, 2, -1],
  [4, -1, 2, -1, 1, -1, 2, 4, 2, -1, -1, -1, 0, -1, -1, -1],
];

/** Frequency of a pentatonic degree (degrees above 4 climb an octave). */
export function degreeHz(degree: number): number {
  const octave = Math.floor(degree / PENTATONIC.length);
  const semis = (PENTATONIC[degree % PENTATONIC.length] ?? 0) + 12 * octave;
  return ROOT * 2 ** (semis / 12);
}

/** Creates the Try tune: a soft plucked pentatonic melody over a slow bass line. */
export function createMusic(getContext: () => AudioLike | null, timer: Timer = browserTimer): Music {
  let wanted = false;
  let muted = false;
  let handle: unknown = null;
  let master: GainNode | null = null;
  let ctx: AudioLike | null = null;
  let nextTime = 0;
  let step = 0;

  const note = (
    c: AudioLike,
    out: GainNode,
    hz: number,
    at: number,
    dur: number,
    type: OscillatorType,
    level: number,
  ) => {
    const osc = c.createOscillator();
    const env = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, at);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(level, at + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(env);
    env.connect(out);
    osc.start(at);
    osc.stop(at + dur + 0.05);
  };

  const playStep = (c: AudioLike, out: GainNode, s: number, at: number) => {
    const bar = Math.floor(s / 16);
    const i = s % 16;
    if (i % 8 === 0) {
      const root = CHORDS[bar % CHORDS.length] ?? 0;
      note(c, out, (ROOT / 2) * 2 ** (root / 12), at, STEP_SECONDS * 7, 'triangle', 0.6);
    }
    const degree = PHRASES[bar % PHRASES.length]?.[i] ?? -1;
    if (degree >= 0) note(c, out, degreeHz(degree), at, STEP_SECONDS * 1.6, 'sine', 0.5);
  };

  const schedule = () => {
    if (!ctx || !master) return;
    while (nextTime < ctx.currentTime + LOOKAHEAD) {
      playStep(ctx, master, step, nextTime);
      nextTime += STEP_SECONDS;
      step += 1;
    }
  };

  const begin = () => {
    if (handle !== null) return;
    ctx = getContext();
    if (!ctx) return;
    void ctx.resume().catch(() => undefined);
    master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.exponentialRampToValueAtTime(MUSIC_VOLUME, ctx.currentTime + 1.2);
    master.connect(outputFor(ctx));
    nextTime = ctx.currentTime + 0.05;
    step = 0;
    schedule();
    handle = timer.every(schedule, 100);
  };

  const end = (fadeSeconds: number) => {
    if (handle === null || !ctx || !master) return;
    timer.cancel(handle);
    handle = null;
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), t);
    master.gain.exponentialRampToValueAtTime(0.0001, t + fadeSeconds);
    master = null;
  };

  return {
    start() {
      wanted = true;
      if (!muted) begin();
    },
    stop() {
      wanted = false;
      end(0.8);
    },
    setMuted(m) {
      muted = m;
      if (m) end(0.03);
      else if (wanted) begin();
    },
    get audible() {
      return handle !== null;
    },
  };
}
