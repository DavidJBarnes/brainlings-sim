import { describe, expect, it } from 'vitest';
import { MemoryKV } from '../test/harness';
import { exportFileName, exportSlot, importSlot, type Slot } from './brainlingFile';
import { idbKV } from './kv';
import { loadState, saveState, type SavedState } from './persist';

const slot: Slot = {
  name: 'Zip',
  color: '#ff7a59',
  brain: 'AAAA',
  dataset: '',
  createdAt: '2026-01-01T00:00:00Z',
  teaches: 2,
  stars: 4,
  practiced: 0,
};

describe('.brainling files', () => {
  it('round-trips a slot exactly (except the teach counter)', () => {
    const text = exportSlot(slot);
    expect(JSON.parse(text)).toMatchObject({ format: 'brainling', version: 1, name: 'Zip' });
    const back = importSlot(text);
    expect(back).toEqual({ ok: true, slot: { ...slot, teaches: 0, stars: 0, practiced: 0 } });
  });

  it('rejects junk', () => {
    expect(importSlot('{')).toEqual({ ok: false, error: 'not a Brainling file' });
    expect(importSlot(JSON.stringify({ format: 'brainling', version: 2 }))).toMatchObject({ ok: false });
  });

  it('builds safe file names', () => {
    expect(exportFileName({ ...slot, name: 'Mr. Bot!' })).toBe('Mr_Bot_.brainling');
    expect(exportFileName({ ...slot, name: '' })).toBe('brainling.brainling');
  });
});

describe('persistence', () => {
  const state: SavedState = {
    slots: [slot, null, null],
    activeSlot: 0,
    world: '{}',
    courses: [{ id: 'c1', name: 'Maze', layout: '{}', savedAt: '2026-12-01T00:00:00Z' }],
    settings: { muted: true, glow: false, pads: true, tryTicks: 300 },
  };

  it('saves and loads', async () => {
    const kv = new MemoryKV();
    expect(await loadState(kv)).toBeNull();
    expect(await saveState(kv, state)).toBe(true);
    expect(await loadState(kv)).toEqual(state);
    kv.data.set('brainlings-state-v1', { slots: [] });
    expect(await loadState(kv)).toBeNull();
  });

  it('survives storage failures', async () => {
    const kv = new MemoryKV();
    kv.fail = true;
    expect(await saveState(kv, state)).toBe(false);
    expect(await loadState(kv)).toBeNull();
  });

  it('works with IndexedDB', async () => {
    expect(await saveState(idbKV, state)).toBe(true);
    expect(await loadState(idbKV)).toEqual(state);
    await idbKV.del('brainlings-state-v1');
    expect(await loadState(idbKV)).toBeNull();
  });
});
