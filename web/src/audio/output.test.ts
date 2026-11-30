import { describe, expect, it, vi } from 'vitest';
import { fakeAudio } from '../test/harness';
import { CLIP_KNEE, outputFor, softClipCurve } from './output';

describe('outputFor', () => {
  it('puts one shared soft clipper in front of the speakers', () => {
    const connect = vi.fn();
    const shaper = { curve: null, oversample: 'none', connect } as unknown as WaveShaperNode;
    const ctx = { ...fakeAudio(), createWaveShaper: vi.fn(() => shaper) };
    expect(outputFor(ctx)).toBe(shaper);
    expect(outputFor(ctx)).toBe(shaper);
    expect(ctx.createWaveShaper).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith(ctx.destination);
    expect(shaper.curve).toHaveLength(2049);
    expect(shaper.oversample).toBe('2x');
  });

  it('falls back to the speakers without a waveshaper', () => {
    const ctx = fakeAudio();
    expect(outputFor(ctx)).toBe(ctx.destination);
  });

  it('is linear below the knee and stays under 1 above it', () => {
    const c = softClipCurve();
    const at = (x: number) => c[Math.round(((x + 1) / 2) * (c.length - 1))] ?? NaN;
    expect(at(0.5)).toBeCloseTo(0.5, 2);
    expect(at(-CLIP_KNEE)).toBeCloseTo(-CLIP_KNEE, 2);
    expect(at(1)).toBeLessThan(1);
    expect(at(1)).toBeGreaterThan(0.85);
    expect(at(-1)).toBeCloseTo(-at(1), 5);
  });
});
