import { describe, expect, it, vi } from 'vitest';
import { makeHandle, seedGoal, until } from '../test/harness';

const TRAP_WORLD = JSON.stringify({
  objects: [
    { id: 1, kind: 'spooky', x: 11.5, z: 9.5 },
    { id: 2, kind: 'home_pad', x: 3.5, z: 3.5 },
    { id: 3, kind: 'ball', x: 15.5, z: 15.5 },
  ],
  brainling: { x: 10.58, z: 9.5, heading: 0, holding: null, last_action: 'wait' },
  avatar: { x: 3, z: 17, heading: 0 },
  next_id: 4,
});

describe('Practice mode', () => {
  it('practises in chunks, improving the saved brain, until stopped', async () => {
    const h = await makeHandle({ practiceChunk: 8 });
    const { game, store } = h;
    const before = store.getState().slots[0]?.brain;
    game.setMode('practice');
    expect(store.getState().practicing).toBe(true);
    game.startPractice(); // already practising
    await until(() => store.getState().practiceChunks.length >= 2, 30_000);
    const slot = store.getState().slots[0];
    expect(slot?.practiced).toBeGreaterThanOrEqual(16);
    expect(slot?.brain).not.toBe(before);
    const chunk = store.getState().practiceChunks[0];
    expect(chunk?.runs).toBe(8);
    expect(chunk?.success).toBeGreaterThanOrEqual(0);
    game.setMode('build');
    expect(store.getState().practicing).toBe(false);
    game.stopPractice(); // already stopped
    const types = h.log.all().map((e) => e.type);
    expect(types).toContain('practice_start');
    expect(types).toContain('practice_chunk');
    expect(types).toContain('practice_end');
    await new Promise((r) => setTimeout(r, 300)); // the in-flight chunk lands harmlessly
  }, 60_000);

  it('waits for pending lessons, follows slot switches, and stops without a slot', async () => {
    const h = await makeHandle({ practiceChunk: 8 });
    const { game, store } = h;
    game.createSlot(1, 'Two', '#3fa7ff');
    game.switchSlot(0);
    store.setState({ training: true });
    game.setMode('practice');
    await new Promise((r) => setTimeout(r, 120));
    expect(store.getState().practiceChunks).toHaveLength(0); // waiting for the lesson
    store.setState({ training: false });
    await until(() => h.env.worker.posted.some((m) => (m as { type: string }).type === 'practice'), 10_000);
    game.switchSlot(1); // the chunk in flight still belongs to slot 0
    await until(() => (store.getState().slots[0]?.practiced ?? 0) > 0, 30_000);
    expect(store.getState().slots[1]?.practiced).toBe(0);
    store.setState({ slots: [null, null, null] });
    await until(() => !store.getState().practicing, 30_000);
  }, 60_000);

  it('stops when practice fails', async () => {
    const h = await makeHandle({ practiceChunk: 8 });
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const slot = h.store.getState().slots[0];
    h.store.setState({ slots: [slot ? { ...slot, brain: 'garbage' } : null, null, null] });
    h.game.setMode('practice');
    await until(() => !h.store.getState().practicing, 10_000);
    expect(err).toHaveBeenCalledWith('practice failed', expect.any(Error));
    err.mockRestore();
  });
});

describe('Traps in Try', () => {
  it('touching a spooky block ends the Try with an Ouch result', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const play = vi.spyOn(h.sfx, 'play');
    h.game.setMode('try');
    h.game['d'].session.load_world(TRAP_WORLD);
    h.game.tick();
    expect(h.store.getState().tryActive).toBe(false);
    expect(h.store.getState().result).toMatchObject({ trapped: true, delivered: false, stars: 0 });
    expect(play).toHaveBeenCalledWith('bump');
    expect(h.log.all().find((e) => e.type === 'try_end')?.data).toMatchObject({ trapped: true });
  });
});
