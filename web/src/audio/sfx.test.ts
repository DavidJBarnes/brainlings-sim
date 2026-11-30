import { describe, expect, it, vi } from 'vitest';
import { fakeAudio } from '../test/harness';
import { BASE_LEVEL, RECIPES, SFX_BOOST, browserAudio, createSfx, type Cue } from './sfx';

describe('sfx', () => {
  it('plays every cue unless muted', () => {
    const ctx = fakeAudio();
    const make = vi.fn(() => ctx);
    const sfx = createSfx(make);
    sfx.setMuted(true);
    sfx.play('grab');
    expect(make).not.toHaveBeenCalled();
    sfx.setMuted(false);
    let expected = 0;
    for (const cue of Object.keys(RECIPES) as Cue[]) {
      sfx.play(cue);
      expected += RECIPES[cue].length;
    }
    expect(ctx.oscillators).toBe(expected);
    expect(make).toHaveBeenCalledTimes(1);
  });

  it('does nothing without audio and tolerates resume failures', () => {
    createSfx(() => null).play('drop');
    const ctx = { ...fakeAudio(), resume: () => Promise.reject(new Error('blocked')) };
    createSfx(() => ctx).play('drop');
  });

  it('creates a browser context only when supported', () => {
    expect(browserAudio()).toBeNull();
    vi.stubGlobal('AudioContext', vi.fn());
    expect(browserAudio()).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe('levels', () => {
  it('boosts every cue by the same factor, keeping their balance', () => {
    const peaks: number[] = [];
    const gainParam = {
      setValueAtTime: () => undefined,
      exponentialRampToValueAtTime: (v: number) => {
        peaks.push(v);
      },
    };
    const freqParam = { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined };
    const ctx = {
      currentTime: 0,
      destination: {} as AudioNode,
      resume: () => Promise.resolve(),
      createOscillator: () =>
        ({
          type: 'sine',
          frequency: freqParam,
          connect: () => undefined,
          start: () => undefined,
          stop: () => undefined,
        }) as unknown as OscillatorNode,
      createGain: () => ({ gain: gainParam, connect: () => undefined }) as unknown as GainNode,
    };
    createSfx(() => ctx).play('grab');
    expect(Math.max(...peaks)).toBeCloseTo(BASE_LEVEL * SFX_BOOST);
    peaks.length = 0;
    createSfx(() => ctx).play('step');
    expect(Math.max(...peaks)).toBeCloseTo(0.025 * SFX_BOOST);
    expect(SFX_BOOST).toBeGreaterThan(1);
  });
});
