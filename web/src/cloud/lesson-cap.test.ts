import { describe, expect, it } from 'vitest';
import { appendLessons, makeHandle } from '../test/harness';
import { dataset_append, dataset_len, loadSim } from '../sim/wasm';
import { LESSON_CHUNK, lessonsDelta, splitLessons } from './lessons';

const OBS = 299;
/** `n` distinct demonstration samples (sample k's observation is all `from + k`). */
const samples = (base: string, from: number, n: number) => {
  const obs = new Float32Array(OBS * n);
  for (let k = 0; k < n; k++) obs.fill(from + k, k * OBS, (k + 1) * OBS);
  return dataset_append(base, obs, new Uint8Array(n).fill(1), 0);
};

describe('Lessons at the cap (#174)', () => {
  it('sends only the new lessons when the cap drops old ones', async () => {
    await loadSim();
    const full = samples('', 0, 20_000);
    expect(dataset_len(full)).toBe(20_000);
    const after = samples(full, 50_000, 50); // the simulation drops the 50 oldest
    expect(dataset_len(after)).toBe(20_000);
    const d = lessonsDelta(full, after);
    if (d.kind !== 'append') throw new Error(d.kind);
    expect(dataset_len(d.lessons)).toBe(50);
    // They're exactly the last 50 of the new lessons, and small enough for one request.
    expect(splitLessons(after, 19_950)[1]).toBe(d.lessons);
    expect(d.lessons.length).toBeLessThan(2_000_000);
  });

  it('splits big uploads into chunks that put the lessons back together', async () => {
    await loadSim();
    const big = samples('', 0, 2 * LESSON_CHUNK + 100);
    const chunks = splitLessons(big);
    expect(chunks.map(dataset_len)).toEqual([LESSON_CHUNK, LESSON_CHUNK, 100]);
    expect(chunks.reduce((all, c) => appendLessons(all, c), '')).toBe(big);
    expect(splitLessons('')).toEqual(['']);
    expect(splitLessons(samples('', 0, 3))).toHaveLength(1);
    // Lessons that don't continue the old ones at all are replaced.
    expect(lessonsDelta(samples('', 0, 5), samples('', 100, 5)).kind).toBe('replace');
    expect(lessonsDelta('AAAA', samples('', 0, 5)).kind).toBe('replace');
  });

  it('a big replace goes up as one replace and then appends', async () => {
    const h = await makeHandle();
    await h.saved();
    const slot = h.store.getState().slots[0];
    if (!slot) throw new Error('no slot');
    // A Brainling whose lessons are replaced by 2,000 new ones (e.g. after a brain upgrade reset).
    h.store.setState({ slots: [{ ...slot, dataset: samples('', 7, 2000) }, null, null] });
    await h.saved();
    const writes = h.env.play.calls
      .filter(([n]) => n === 'replaceLessons' || n === 'appendLessons')
      .map(([n]) => n);
    expect(writes).toEqual(['replaceLessons', 'appendLessons', 'appendLessons']);
    const saved = [...h.env.play.brainlings.values()][0];
    expect(dataset_len(saved?.dataset ?? '')).toBe(2000);
  });
});
