import { describe, expect, it, vi } from 'vitest';
import { makeHandle } from '../test/harness';
import { Action, frameFromWorld, type Frame } from '../sim/types';
import { CONFUSED_AFTER, CONFUSED_GAP, GRUNT_GAP, Reactions, STEP_EVERY } from './reactions';

const at = (x: number, z: number, holding: number | null = null): Frame => ({
  ...frameFromWorld({
    objects: [],
    brainling: { x, z, heading: 0, holding, last_action: 'wait' },
    avatar: { x: 1, z: 1, heading: 0 },
    next_id: 1,
    progress: 0,
  }),
});
const info = (action: number, autonomous = false, grabbed = false, dropped = false) => ({
  action,
  grabbed,
  dropped,
  autonomous,
});

describe('Reactions', () => {
  it('bumps once per contact with a wall', () => {
    const r = new Reactions();
    const here = at(5, 5);
    expect(r.observe(here, here, info(Action.Forward))).toEqual(['bump']);
    expect(r.observe(here, here, info(Action.Forward))).toEqual([]); // still pushing
    expect(r.observe(here, here, info(Action.TurnLeft))).toEqual([]);
    expect(r.observe(here, here, info(Action.Forward))).toEqual(['bump']); // a new contact
  });

  it('patters footsteps while walking', () => {
    const r = new Reactions();
    const cues = Array.from({ length: STEP_EVERY * 2 }, (_, i) =>
      r.observe(at(5 + i * 0.15, 5), at(5 + (i + 1) * 0.15, 5), info(Action.Forward)),
    ).flat();
    expect(cues.filter((c) => c === 'step')).toHaveLength(2);
  });

  it('grunts at failed grabs and drops, rate-limited', () => {
    const r = new Reactions();
    const here = at(5, 5);
    expect(r.observe(here, here, info(Action.Grab))).toEqual(['grunt']);
    expect(r.observe(here, here, info(Action.Grab))).toEqual([]); // too soon
    for (let i = 0; i < GRUNT_GAP; i++) r.observe(here, here, info(Action.Wait));
    const holding = at(5, 5, 1);
    expect(r.observe(holding, holding, info(Action.Drop))).toEqual(['grunt']);
    for (let i = 0; i < GRUNT_GAP; i++) r.observe(here, here, info(Action.Wait));
    expect(r.observe(here, here, info(Action.Grab, false, true))).toEqual([]); // it worked
    expect(r.observe(holding, holding, info(Action.Grab))).toEqual([]); // already holding
    expect(r.observe(holding, here, info(Action.Drop, false, false, true))).toEqual([]);
  });

  it('sounds confused after going nowhere on its own, then cools down', () => {
    const r = new Reactions();
    const here = at(5, 5);
    const run = (n: number, autonomous = true) =>
      Array.from({ length: n }, () => r.observe(here, here, info(Action.TurnLeft, autonomous))).flat();
    expect(run(CONFUSED_AFTER)).toEqual([]);
    expect(run(1)).toEqual(['confused']);
    expect(run(CONFUSED_GAP - 1)).not.toContain('confused');
    expect(run(1)).toEqual(['confused']);
    // Real progress resets the clock; the kid driving never counts.
    r.observe(here, at(6, 5), info(Action.Forward, true));
    expect(run(CONFUSED_AFTER - 1)).toEqual([]);
    expect(run(CONFUSED_AFTER * 3, false)).toEqual([]);
    r.reset();
    expect(run(1)).toEqual([]);
  });
});

describe('Game plays character sounds', () => {
  it('bumps into the arena wall and grunts at an empty grab', async () => {
    const h = await makeHandle();
    const play = vi.spyOn(h.sfx, 'play');
    h.game.moveBody('brainling', 19.6, 10, true); // facing +x, right at the edge (radius 0.35)
    h.controls.press('brainling', 'forward');
    h.game.tick();
    h.controls.release('brainling', 'forward');
    expect(play).toHaveBeenCalledWith('bump');
    h.controls.grab();
    h.game.tick();
    expect(play).toHaveBeenCalledWith('grunt');
  });
});
