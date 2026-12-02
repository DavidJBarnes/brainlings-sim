import { describe, expect, it, vi } from 'vitest';
import { makeHandle, seedGoal } from '../test/harness';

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
