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
  | 'door'
  | 'goal-step'
  | 'goal-complete';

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
  /** Samples per second (noise buffers); absent in some fakes. */
  readonly sampleRate?: number;
  /** Creates a sample buffer (noise); absent in some fakes, which then skip noise. */
  createBuffer?(channels: number, length: number, sampleRate: number): AudioBuffer;
  /** Plays a sample buffer. */
  createBufferSource?(): AudioBufferSourceNode;
  /** Shapes noise into a clap or a click. */
  createBiquadFilter?(): BiquadFilterNode;
}

/** One note: frequency glide, start offset and duration (seconds). A `noise` note is filtered
 *  noise (claps, clicks): `from` is the band's centre frequency, `to` is unused. */
interface Note {
  from: number;
  to: number;
  at: number;
  dur: number;
  type: OscillatorType | 'noise';
  /** Peak level (default 0.18); character noises are much quieter. */
  vol?: number;
}

/** Default peak level of a note. */
export const BASE_LEVEL = 0.18;
/** Overall effects boost: about 3× the original level (≈ +10 dB, roughly twice as loud).
 *  Playtests found +40% (≈ +3 dB) barely noticeable. */
export const SFX_BOOST = 3;

/** A fixed pseudo-random sequence (sounds must be the same every time, and tests deterministic). */
function wobble(n: number): number[] {
  let x = 7;
  return Array.from({ length: n }, () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  });
}

/** Applause: two dozen claps at varied times and pitches, thinning out at the end. */
const CLAPS: Note[] = wobble(48)
  .reduce<number[][]>((pairs, v, i, all) => (i % 2 === 0 ? [...pairs, [v, all[i + 1] ?? 0]] : pairs), [])
  .map(([t = 0, f = 0]) => ({
    from: 1100 + f * 1800,
    to: 0,
    at: t * t * 1.6,
    dur: 0.035,
    type: 'noise' as const,
    vol: 0.11,
  }));

/** Note recipes per cue. */
export const RECIPES: Record<Cue, Note[]> = {
  // Cash register: a metallic "ch", then a bright two-tone "ching".
  'goal-step': [
    { from: 6000, to: 0, at: 0, dur: 0.05, type: 'noise', vol: 0.09 },
    { from: 1319, to: 1319, at: 0.03, dur: 0.12, type: 'triangle', vol: 0.12 },
    { from: 2637, to: 2637, at: 0.09, dur: 0.4, type: 'triangle', vol: 0.12 },
    { from: 3951, to: 3951, at: 0.09, dur: 0.3, type: 'sine', vol: 0.05 },
  ],
  // The whole goal: applause and a little crowd cheering "yay!".
  'goal-complete': [
    ...CLAPS,
    { from: 330, to: 560, at: 0.05, dur: 0.5, type: 'sawtooth', vol: 0.035 },
    { from: 420, to: 700, at: 0.1, dur: 0.55, type: 'sawtooth', vol: 0.03 },
    { from: 520, to: 860, at: 0.55, dur: 0.7, type: 'triangle', vol: 0.05 },
    { from: 660, to: 990, at: 0.6, dur: 0.65, type: 'triangle', vol: 0.04 },
  ],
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

/** Plays a burst of band-passed noise (skipped when the audio context can't make buffers). */
function playNoise(ctx: AudioLike, n: Note, t0: number): void {
  if (!ctx.createBuffer || !ctx.createBufferSource || !ctx.createBiquadFilter) return;
  const rate = ctx.sampleRate ?? 44100;
  const buffer = ctx.createBuffer(1, Math.max(1, Math.floor(rate * n.dur)), rate);
  const data = buffer.getChannelData(0);
  const r = wobble(data.length);
  for (let i = 0; i < data.length; i++) data[i] = (r[i] ?? 0) * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(n.from, t0 + n.at);
  filter.Q.setValueAtTime(1.2, t0 + n.at);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime((n.vol ?? BASE_LEVEL) * SFX_BOOST, t0 + n.at);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(outputFor(ctx));
  src.start(t0 + n.at);
  src.stop(t0 + n.at + n.dur + 0.01);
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
        if (n.type === 'noise') {
          playNoise(ctx, n, t0);
          continue;
        }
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
