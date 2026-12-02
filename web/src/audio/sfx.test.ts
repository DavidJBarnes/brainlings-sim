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
      expected += RECIPES[cue].filter((n) => n.type !== 'noise').length;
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

  it('plays noise (claps, clicks) when the audio context can make buffers', () => {
    const ctx = fakeAudio();
    const made = { buffers: 0, sources: 0, filters: 0, started: 0 };
    const node = () => ({ connect: () => undefined });
    const param = () => ({ setValueAtTime: () => undefined });
    const noisy = Object.assign(ctx, {
      sampleRate: 1000,
      createBuffer: (_c: number, length: number) => {
        made.buffers += 1;
        const data = new Float32Array(length);
        return { getChannelData: () => data } as unknown as AudioBuffer;
      },
      createBufferSource: () => {
        made.sources += 1;
        return {
          ...node(),
          buffer: null,
          start: () => (made.started += 1),
          stop: () => undefined,
        } as unknown as AudioBufferSourceNode;
      },
      createBiquadFilter: () => {
        made.filters += 1;
        return { ...node(), type: 'lowpass', frequency: param(), Q: param() } as unknown as BiquadFilterNode;
      },
    });
    const sfx = createSfx(() => noisy);
    sfx.play('goal-complete');
    const claps = RECIPES['goal-complete'].filter((n) => n.type === 'noise').length;
    expect(claps).toBeGreaterThanOrEqual(20);
    expect(made).toEqual({ buffers: claps, sources: claps, filters: claps, started: claps });
    sfx.play('goal-step');
    expect(made.buffers).toBe(claps + 1);
  });

  it('claps are spread over the applause and the same every time', () => {
    const claps = RECIPES['goal-complete'].filter((n) => n.type === 'noise');
    const times = claps.map((n) => n.at);
    expect(Math.max(...times)).toBeGreaterThan(0.8);
    expect(new Set(times.map((t) => t.toFixed(2))).size).toBeGreaterThan(15);
    expect(RECIPES['goal-complete']).toEqual(RECIPES['goal-complete']);
  });
});
