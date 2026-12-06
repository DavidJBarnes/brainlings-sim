import { describe, expect, it } from 'vitest';
import { makeHandle, seedGoal } from '../test/harness';
import { Race, fresh_brain, race_winner } from '../sim/wasm';
import { RaceRunner } from './runner';

/** A course with the default goal (red ball on the star pad), as the sim's JSON. */
async function course(ballOnPad = false): Promise<string> {
  const h = await makeHandle();
  seedGoal(h);
  const world = JSON.parse(h.store.getState().layout) as {
    objects: { id: number; kind: string; x: number; z: number }[];
    brainling: Record<string, unknown>;
  };
  if (ballOnPad) {
    // The Brainling stands on the pad carrying the ball: a pad catches a carried ball.
    const pad = world.objects.find((o) => o.kind === 'home_pad');
    const ball = world.objects.find((o) => o.kind === 'ball');
    if (pad && ball) {
      Object.assign(ball, { x: pad.x, z: pad.z });
      Object.assign(world.brainling, { x: pad.x, z: pad.z, holding: ball.id });
    }
  }
  return JSON.stringify(world);
}

describe('RaceRunner (#169)', () => {
  it("plays out exactly as the server's official run, in step with the clock", async () => {
    const world = await course();
    for (const seed of [1, 2, 3]) {
      const brain = fresh_brain(seed);
      const official = new Race(world, brain, 77, 150).run();
      const runner = new RaceRunner(world, brain, 77, 150, '#ff4f6d');
      expect(runner.store.getState()).toMatchObject({ mode: 'try' });
      // Half a tick in: nothing run yet, drawn halfway to the first tick.
      runner.advanceTo(50);
      expect([runner.ticks, runner.alpha]).toEqual([0, 0.5]);
      runner.advanceTo(1250);
      expect([runner.ticks, runner.alpha]).toEqual([12, 0.5]);
      expect(runner.prev).not.toBe(runner.curr);
      runner.advanceTo(10 * 60_000);
      expect(runner.done).toBe(true);
      expect(runner.alpha).toBe(1);
      expect(runner.outcome).toEqual({
        complete: official.complete,
        trapped: official.trapped,
        ticks: official.ticks,
        progress: official.progress,
      });
      runner.advanceTo(20 * 60_000); // over: nothing more happens
      expect(runner.ticks).toBe(official.ticks);
      runner.dispose();
    }
    const race = () => new Race(world, fresh_brain(1), 5, 100).run();
    expect(race_winner(race(), race())).toBe(2); // the same Brainling twice: a tie
  });

  it('shows goal steps as they are done (doors open), and ignores Build calls', async () => {
    const runner = new RaceRunner(await course(true), fresh_brain(4), 1, 100, '#3fa7ff');
    runner.advanceTo(100);
    expect(runner.outcome).toMatchObject({ complete: true, progress: 1, ticks: 1 });
    expect(runner.store.getState().goalProgress).toBe(1);
    expect(runner.done).toBe(true);
    runner.tapCell();
    runner.paintStart();
    runner.paintTo();
    runner.paintEnd();
    runner.moveBody();
    runner.dispose();
  });

  it("refuses a course or brain it can't read", () => {
    expect(() => new RaceRunner('{', 'AAAA', 1, 10, '#000000')).toThrow();
  });
});
