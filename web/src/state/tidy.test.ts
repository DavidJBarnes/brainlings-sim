import { describe, expect, it } from 'vitest';
import { TIDY_MIN_FRAMES, TIDY_RADIUS, tidyFrames, type Spot } from './tidy';

/** A straight walk from (x0, 0) to (x1, 0) in `n` frames. */
const walk = (x0: number, x1: number, n: number, holding = false): Spot[] =>
  Array.from({ length: n }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / n, z: 0, holding }));
const stand = (x: number, n: number): Spot[] =>
  Array.from({ length: n }, () => ({ x, z: 0, holding: false }));

/** True when the frames come back near where they were, long after, holding the same thing. */
function comesBack(spots: Spot[]): boolean {
  return spots.some((s, j) =>
    spots
      .slice(0, Math.max(0, j - TIDY_MIN_FRAMES + 1))
      .some((t) => t.holding === s.holding && Math.hypot(t.x - s.x, t.z - s.z) < TIDY_RADIUS),
  );
}

describe('tidy lessons (#250)', () => {
  it('keeps a demonstration that never comes back', () => {
    const spots = walk(0, 10, 50);
    expect(tidyFrames(spots)).toEqual(spots.map((_, i) => i));
    expect(tidyFrames([])).toEqual([]);
  });

  it('cuts a wander off and back: what is left never comes back, and still gets there', () => {
    // Out to x = 5, off back to x = 1 and out again to 5, then on to x = 8.
    const spots = [...walk(0, 5, 25), ...walk(5, 1, 20), ...walk(1, 5, 20), ...walk(5, 8, 15)];
    expect(comesBack(spots)).toBe(true);
    const kept = tidyFrames(spots);
    const tidied = kept.map((i) => spots[i] as Spot);
    expect(comesBack(tidied)).toBe(false);
    expect(kept).toEqual([...kept].sort((a, b) => a - b));
    expect(kept.at(-1)).toBe(spots.length - 1);
    expect(kept.length).toBeLessThan(spots.length - 30);
  });

  it('keeps short stops (aiming), and fetching a ball back (holding changed)', () => {
    const aim = [...walk(0, 3, 15), ...stand(3, TIDY_MIN_FRAMES - 10), ...walk(3, 6, 15)];
    expect(tidyFrames(aim)).toHaveLength(aim.length);
    const fetch = [...walk(0, 5, 25), ...walk(5, 0, 25, true)];
    expect(tidyFrames(fetch)).toHaveLength(fetch.length);
  });

  it('shortens a long stop on the spot (it taught "stand still")', () => {
    const spots = [...walk(0, 3, 15), ...stand(3, 40), ...walk(3, 6, 15)];
    expect(tidyFrames(spots).length).toBeLessThanOrEqual(spots.length - TIDY_MIN_FRAMES);
  });
});
