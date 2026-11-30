/** Synthesized sound cues. */
export type Cue = 'learn-done' | 'grab' | 'drop' | 'good-job' | 'take-wheel';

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
}

/** One note: frequency glide, start offset and duration (seconds). */
interface Note {
  from: number;
  to: number;
  at: number;
  dur: number;
  type: OscillatorType;
}

/** Note recipes per cue. */
export const RECIPES: Record<Cue, Note[]> = {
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
        gain.gain.exponentialRampToValueAtTime(0.18, t0 + n.at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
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
