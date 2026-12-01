import { describe, expect, it, vi } from 'vitest';
import { fakeAudio, makeHandle, seedGoal } from '../test/harness';
import { STEP_SECONDS, browserTimer, createMusic, degreeHz, type Timer } from './music';

/** A timer whose ticks the test fires by hand. */
function manualTimer() {
  let fn: (() => void) | null = null;
  const timer: Timer = {
    every: (f) => {
      fn = f;
      return 7;
    },
    cancel: vi.fn(() => {
      fn = null;
    }),
  };
  return { timer, fire: () => fn?.(), running: () => fn !== null };
}

describe('music', () => {
  it('maps pentatonic degrees to rising pitches', () => {
    expect(degreeHz(0)).toBeCloseTo(261.63);
    expect(degreeHz(5)).toBeCloseTo(523.26);
    expect(degreeHz(3)).toBeGreaterThan(degreeHz(2));
  });

  it('schedules notes ahead while playing and fades out on stop', () => {
    const ctx = fakeAudio();
    const t = manualTimer();
    const m = createMusic(() => ctx, t.timer);
    expect(m.audible).toBe(false);
    m.start();
    expect(m.audible).toBe(true);
    const first = ctx.oscillators;
    expect(first).toBeGreaterThan(0); // the first lookahead window is filled at once
    m.start(); // already playing: no second scheduler
    (ctx as { currentTime: number }).currentTime = STEP_SECONDS * 40;
    t.fire();
    expect(ctx.oscillators).toBeGreaterThan(first);
    m.stop();
    expect(m.audible).toBe(false);
    expect(t.running()).toBe(false);
    m.stop(); // already stopped
  });

  it('mute silences at once and unmute resumes only during a Try', () => {
    const ctx = fakeAudio();
    const t = manualTimer();
    const m = createMusic(() => ctx, t.timer);
    m.setMuted(true);
    m.start();
    expect(m.audible).toBe(false);
    m.setMuted(false);
    expect(m.audible).toBe(true);
    m.setMuted(true);
    expect(m.audible).toBe(false);
    m.stop();
    m.setMuted(false);
    expect(m.audible).toBe(false);
  });

  it('does nothing without audio and survives resume failures', () => {
    const t = manualTimer();
    const silent = createMusic(() => null, t.timer);
    silent.start();
    expect(silent.audible).toBe(false);
    t.fire();
    const ctx = { ...fakeAudio(), resume: () => Promise.reject(new Error('blocked')) };
    createMusic(() => ctx, t.timer).start();
  });

  it('uses setInterval in the browser', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const h = browserTimer.every(fn, 100);
    vi.advanceTimersByTime(250);
    expect(fn).toHaveBeenCalledTimes(2);
    browserTimer.cancel(h);
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('plays during Try and follows the speaker toggle', async () => {
    const h = await makeHandle();
    seedGoal(h);
    expect(h.music.audible).toBe(false);
    h.game.setMode('try');
    expect(h.music.audible).toBe(true);
    h.store.setState({ muted: true });
    expect(h.music.audible).toBe(false);
    h.store.setState({ muted: false });
    expect(h.music.audible).toBe(true);
    h.game.stopTry();
    expect(h.music.audible).toBe(false);
  });
});
