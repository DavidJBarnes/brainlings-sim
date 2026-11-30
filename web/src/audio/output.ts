import type { AudioLike } from './sfx';

/** Below this level the soft clipper passes audio through unchanged. */
export const CLIP_KNEE = 0.6;
/** Curve resolution. */
const CURVE_POINTS = 2049;

/** Soft-clip transfer curve: linear up to the knee, then a smooth tanh shoulder that never exceeds 1. */
export function softClipCurve(): Float32Array {
  const curve = new Float32Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) {
    const x = (i / (CURVE_POINTS - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= CLIP_KNEE ? a : CLIP_KNEE + (1 - CLIP_KNEE) * Math.tanh((a - CLIP_KNEE) / (1 - CLIP_KNEE));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

const outputs = new WeakMap<AudioLike, AudioNode>();

/**
 * Returns the shared output for a context: a soft clipper in front of the speakers. Normal levels
 * pass untouched, and peaks from overlapping sounds are rounded off instead of distorting. A
 * waveshaper reacts instantly; a compressor was tried and squashed short effects. Falls back to the
 * speakers when the context has no waveshaper.
 */
export function outputFor(ctx: AudioLike): AudioNode {
  const known = outputs.get(ctx);
  if (known) return known;
  let out: AudioNode = ctx.destination;
  if (ctx.createWaveShaper) {
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClipCurve();
    shaper.oversample = '2x';
    shaper.connect(ctx.destination);
    out = shaper;
  }
  outputs.set(ctx, out);
  return out;
}
