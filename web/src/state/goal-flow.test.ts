import { describe, expect, it, vi } from 'vitest';
import { makeHandle } from '../test/harness';

type Handle = Awaited<ReturnType<typeof makeHandle>>;
const session = (h: Handle) =>
  (h.game as unknown as { d: { session: { load_world(j: string): void; world_json(): string } } }).d.session;
const types = (h: Handle) => h.log.all().map((e) => e.type);

/** A course with a star pad, a moon pad, a door, and a red and a blue ball (at `red`, `blue`). */
const course = (red: [number, number], blue: [number, number]) =>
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
  });
const BUILT = course([6.5, 14.5], [14.5, 6.5]);
const SOLVED = course([3.5, 3.5], [15.5, 15.5]);

describe('Set goal by demonstration', () => {
  it('records a demonstration, opens doors live, reviews and saves the goal', async () => {
    const h = await makeHandle();
    const play = vi.spyOn(h.sfx, 'play');
    session(h).load_world(BUILT);
    h.game.startGoal();
    let s = h.store.getState();
    expect(s.mode).toBe('teach');
    expect(s.goalSetting).toBe(true);
    // The kid drives a little (so the demonstration is also a lesson), then the balls land.
    h.controls.press('brainling', 'forward');
    h.game.tick();
    h.controls.release('brainling', 'forward');
    session(h).load_world(SOLVED);
    h.game.tick();
    expect(play).toHaveBeenCalledWith('door');
    expect(h.store.getState().world.objects.find((o) => o.id === 3)?.open).toBe(true);
    h.game.goalDone();
    s = h.store.getState();
    expect(s.mode).toBe('build');
    expect(s.goalSetting).toBe(false);
    expect(s.goalReview?.goal?.rules).toEqual([
      {
        when: [{ type: 'ball_on_pad', colour: 'red', symbol: 'star' }],
        then: { type: 'open_door', door: 3 },
      },
      { when: [{ type: 'ball_on_pad', colour: 'blue', symbol: 'moon' }], then: { type: 'complete' } },
    ]);
    expect(s.slots[0]?.teaches).toBe(1);
    h.game.saveGoal();
    s = h.store.getState();
    expect(s.goalReview).toBeNull();
    expect(s.world.goal?.rules).toHaveLength(2);
    expect(s.layout).toContain('"goal"');
    expect(types(h)).toEqual(expect.arrayContaining(['goal_start', 'goal_demo', 'goal_set', 'teach_end']));
    h.game.goalDone(); // not setting a goal: nothing happens
    expect(h.store.getState().goalReview).toBeNull();
  });

  it('proposes nothing when nothing landed, and can be redone, edited or cancelled', async () => {
    const h = await makeHandle();
    h.game.startGoal();
    h.game.tick();
    h.game.goalDone();
    expect(h.store.getState().goalReview).toEqual({ goal: null });
    h.game.saveGoal(); // nothing to save
    expect(h.store.getState().goalReview).toEqual({ goal: null });
    // Show it again from the review: back in Teach, recording.
    h.game.startGoal();
    expect(h.store.getState().goalReview).toBeNull();
    expect(h.store.getState().goalSetting).toBe(true);
    // Starting over while already demonstrating restarts the round.
    h.game.startGoal();
    expect(h.store.getState().goalSetting).toBe(true);
    // Leaving Teach cancels.
    h.game.setMode('build');
    expect(h.store.getState().goalSetting).toBe(false);
    expect(types(h).filter((t) => t === 'goal_cancel')).toHaveLength(2);
    // Edits only apply while reviewing; closing twice logs once.
    h.game.editGoal(null);
    expect(h.store.getState().goalReview).toBeNull();
    h.store.setState({ goalReview: { goal: null } });
    h.game.editGoal({ rules: [] });
    expect(h.store.getState().goalReview).toEqual({ goal: { rules: [] } });
    h.game.closeGoalReview();
    h.game.closeGoalReview();
    expect(types(h).filter((t) => t === 'goal_cancel')).toHaveLength(3);
  });

  it('keeps the review open when the simulation rejects the goal', async () => {
    const h = await makeHandle();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const bad = {
      rules: [
        {
          when: [{ type: 'ball_on_pad' as const, colour: 'red' as const, symbol: 'star' as const }],
          then: { type: 'open_door' as const, door: 99 },
        },
      ],
    };
    h.store.setState({ goalReview: { goal: bad } });
    h.game.saveGoal();
    expect(err).toHaveBeenCalledWith('goal rejected', expect.anything());
    expect(h.store.getState().goalReview?.goal).toEqual(bad);
    err.mockRestore();
  });
});
