import { outputFor } from './output';

/** Synthesized sound cues. */
export type Cue =
  | 'learn-done'
  | 'grab'
  | 'drop'
  | 'good-job'
  | 'take-wheel'
  | 'bump'
  | 'step'
  | 'grunt'
  | 'confused'
  | 'tick'
  | 'door';

/** The subset of Web Audio the synth needs. */
export interface AudioLike {
  /** Current audio time in seconds. */
  readonly currentTime: number;
  /** Output node. */
  readonly destination: AudioNode;
  /** Resumes a suspended context. */
  resume(): Promise<void>;
  /** Creates an oscillator. */
  createOscillator(): OscillatorNode;
  /** Creates a gain node. */
  createGain(): GainNode;
  /** Creates a waveshaper (used as a soft clipper); absent in some fakes. */
  createWaveShaper?(): WaveShaperNode;
}

/** One note: frequency glide, start offset and duration (seconds). */
interface Note {
  from: number;
  to: number;
  at: number;
  dur: number;
  type: OscillatorType;
  /** Peak level (default 0.18); character noises are much quieter. */
  vol?: number;
}

/** Default peak level of a note. */
export const BASE_LEVEL = 0.18;
/** Overall effects boost: about 3× the original level (≈ +10 dB, roughly twice as loud).
 *  Playtests found +40% (≈ +3 dB) barely noticeable. */
export const SFX_BOOST = 3;

/** Note recipes per cue. */
export const RECIPES: Record<Cue, Note[]> = {
  door: [
    { from: 220, to: 330, at: 0, dur: 0.22, type: 'sawtooth', vol: 0.08 },
    { from: 660, to: 660, at: 0.2, dur: 0.12, type: 'triangle' },
    { from: 880, to: 880, at: 0.3, dur: 0.2, type: 'triangle' },
  ],
  'learn-done': [{ from: 400, to: 1200, at: 0, dur: 0.35, type: 'sine' }],
  grab: [{ from: 900, to: 500, at: 0, dur: 0.08, type: 'triangle' }],
  drop: [{ from: 180, to: 80, at: 0, dur: 0.18, type: 'sine' }],
  'good-job': [523, 659, 784, 1047].map((f, i) => ({
    from: f,
    to: f,
    at: i * 0.09,
    dur: 0.16,
    type: 'square',
  })),
  'take-wheel': [
    { from: 500, to: 380, at: 0, dur: 0.12, type: 'sine' },
    { from: 380, to: 620, at: 0.13, dur: 0.16, type: 'sine' },
  ],
  // Soft thud plus a little "oof".
  bump: [
    { from: 150, to: 60, at: 0, dur: 0.12, type: 'sine', vol: 0.14 },
    { from: 330, to: 220, at: 0.05, dur: 0.12, type: 'triangle', vol: 0.06 },
  ],
  // Barely-there footstep tick.
  step: [{ from: 1300, to: 900, at: 0, dur: 0.03, type: 'triangle', vol: 0.025 }],
  // Low "hmph".
  grunt: [{ from: 170, to: 120, at: 0, dur: 0.16, type: 'square', vol: 0.04 }],
  // Soft clock tick for the last seconds of a Try.
  tick: [{ from: 1800, to: 1700, at: 0, dur: 0.04, type: 'sine', vol: 0.05 }],
  // Questioning "hm… hm?" warble.
  confused: [
    { from: 340, to: 310, at: 0, dur: 0.14, type: 'sine', vol: 0.08 },
    { from: 300, to: 440, at: 0.18, dur: 0.22, type: 'sine', vol: 0.08 },
  ],
};

/** A sound player with a global mute. */
export interface Sfx {
  /** Plays a cue unless muted. */
  play(cue: Cue): void;
  /** Sets the global mute. */
  setMuted(muted: boolean): void;
}

/** Creates the synth; the context is made lazily on first play. */
export function createSfx(makeContext: () => AudioLike | null): Sfx {
  let ctx: AudioLike | null = null;
  let muted = false;
  return {
    setMuted(m) {
      muted = m;
    },
    play(cue) {
      if (muted) return;
      ctx ??= makeContext();
      if (!ctx) return;
      void ctx.resume().catch(() => undefined);
      const t0 = ctx.currentTime;
      for (const n of RECIPES[cue]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = n.type;
        osc.frequency.setValueAtTime(n.from, t0 + n.at);
        osc.frequency.exponentialRampToValueAtTime(n.to, t0 + n.at + n.dur);
        gain.gain.setValueAtTime(0.0001, t0 + n.at);
        gain.gain.exponentialRampToValueAtTime((n.vol ?? BASE_LEVEL) * SFX_BOOST, t0 + n.at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
        osc.connect(gain);
        gain.connect(outputFor(ctx));
        osc.start(t0 + n.at);
        osc.stop(t0 + n.at + n.dur + 0.02);
      }
    },
  };
}

/** Creates a real AudioContext when the browser supports one. */
export function browserAudio(): AudioLike | null {
  const Ctor = (globalThis as { AudioContext?: new () => AudioLike }).AudioContext;
  return Ctor ? new Ctor() : null;
}
