import { describe, expect, it, vi } from 'vitest';
import { makeHandle } from '../test/harness';
import { goalPossible } from './goal';

type Handle = Awaited<ReturnType<typeof makeHandle>>;
const session = (h: Handle) =>
  (h.game as unknown as { d: { session: { load_world(j: string): void } } }).d.session;
const reload = (h: Handle, json: string) => {
  session(h).load_world(json);
  (h.game as unknown as { refreshWorld(u: boolean): void }).refreshWorld(true);
};

/** Escape room: red ball onto the star pad opens door 3, then blue onto the moon pad wins. */
const room = (red: [number, number], blue: [number, number]) =>
  JSON.stringify({
    objects: [
      { id: 1, kind: 'home_pad', x: 3.5, z: 3.5 },
      { id: 2, kind: 'home_pad', x: 15.5, z: 15.5, symbol: 'moon' },
      { id: 3, kind: 'door', x: 9.5, z: 3.5 },
      { id: 4, kind: 'ball', x: red[0], z: red[1] },
      { id: 5, kind: 'ball', x: blue[0], z: blue[1], colour: 'blue' },
    ],
    brainling: { x: 10, z: 10, heading: 0, holding: null, last_action: 'wait' },
    avatar: { x: 3, z: 17, heading: 0 },
    next_id: 6,
    goal: {
      rules: [
        {
          when: [{ type: 'ball_on_pad', colour: 'red', symbol: 'star' }],
          then: { type: 'open_door', door: 3 },
        },
        { when: [{ type: 'ball_on_pad', colour: 'blue', symbol: 'moon' }], then: { type: 'complete' } },
      ],
    },
  });

describe('Try uses the course goal', () => {
  it('asks for a goal when the course lacks what the goal needs', async () => {
    const h = await makeHandle();
    expect(goalPossible(h.store.getState().world)).toBe(false); // an empty course
    h.game.setMode('try');
    expect(h.store.getState()).toMatchObject({ mode: 'try', tryActive: false, needsGoal: true });
    expect(h.log.all().some((e) => e.type === 'goal_missing')).toBe(true);
    // A blue ball and a moon pad don't meet the default red-on-star goal either.
    h.store.setState({ needsGoal: false });
    h.game.setMode('build');
    reload(
      h,
      JSON.stringify({
        objects: [
          { id: 1, kind: 'home_pad', x: 3.5, z: 3.5, symbol: 'moon' },
          { id: 2, kind: 'ball', x: 8.5, z: 8.5, colour: 'blue' },
        ],
        brainling: { x: 10, z: 10, heading: 0, holding: null, last_action: 'wait' },
        avatar: { x: 3, z: 17, heading: 0 },
        next_id: 3,
      }),
    );
    expect(goalPossible(h.store.getState().world)).toBe(false);
  });

  it('opens doors and counts steps as rules fire, and wins only on the last', async () => {
    const h = await makeHandle();
    const play = vi.spyOn(h.sfx, 'play');
    reload(h, room([6.5, 14.5], [14.5, 6.5]));
    h.game.setMode('try');
    expect(h.store.getState().tryActive).toBe(true);
    // Some of the Try's time goes by.
    for (let i = 0; i < 30; i++) h.game.tick();
    const { tryLimit } = h.store.getState();
    expect(h.store.getState().ticksLeft).toBeLessThan(tryLimit);
    // Step 1: the red ball reaches the star pad: the door opens, one step done.
    session(h).load_world(room([3.5, 3.5], [14.5, 6.5]));
    h.game.tick();
    expect(h.store.getState().goalProgress).toBe(1);
    // ...and the next step gets the full time again (#141).
    expect(h.store.getState()).toMatchObject({ ticksLeft: tryLimit, timeBonus: 1 });
    expect(h.store.getState().madeIt).toBe(false);
    expect(play).toHaveBeenCalledWith('door');
    expect(play).toHaveBeenCalledWith('goal-step');
    expect(play).not.toHaveBeenCalledWith('goal-complete');
    expect(h.log.all().filter((e) => e.type === 'goal_step')).toHaveLength(1);
    // Stopping now reports one of two steps, and the course is back to how it was built.
    h.game.stopTry(true);
    expect(h.store.getState().result).toMatchObject({
      delivered: false,
      steps: 1,
      totalSteps: 2,
      timeUp: true,
    });
    expect(h.store.getState().goalProgress).toBe(0);
    // Both steps: made it.
    h.game.startTry();
    session(h).load_world(room([3.5, 3.5], [15.5, 15.5]));
    h.game.tick();
    expect(h.store.getState()).toMatchObject({ goalProgress: 2, madeIt: true });
    // The last step ends the Try: no more time.
    expect(h.store.getState().timeBonus).toBe(1);
    expect(play).toHaveBeenCalledWith('goal-complete');
  });

  it('applauds when the goal is completed in Teach', async () => {
    const h = await makeHandle();
    const play = vi.spyOn(h.sfx, 'play');
    reload(h, room([6.5, 14.5], [14.5, 6.5]));
    h.game.setMode('teach');
    session(h).load_world(room([3.5, 3.5], [15.5, 15.5]));
    h.game.tick();
    expect(play).toHaveBeenCalledWith('goal-complete');
    expect(play).not.toHaveBeenCalledWith('goal-step');
  });
});
