import { describe, expect, it } from 'vitest';
import { exportFileName, exportSlot, importSlot, type Slot } from './brainlingFile';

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
