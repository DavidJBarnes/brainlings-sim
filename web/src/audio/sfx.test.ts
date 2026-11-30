import { describe, expect, it, vi } from 'vitest';
import { fakeAudio } from '../test/harness';
import { RECIPES, browserAudio, createSfx, type Cue } from './sfx';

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
