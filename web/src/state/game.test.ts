import { describe, expect, it, vi } from 'vitest';
import { makeHandle, seedGoal, until } from '../test/harness';
import { Action } from '../sim/types';
import { dataset_len } from '../sim/wasm';
import { CHEER_TICKS, Game, TRY_TICKS, WHEEL_TICKS, scoreTry, toFrame, type TickLike } from './game';

const types = (h: Awaited<ReturnType<typeof makeHandle>>) => h.log.all().map((e) => e.type);
const count = (h: Awaited<ReturnType<typeof makeHandle>>, t: string) =>
  types(h).filter((x) => x === t).length;
const ticks = (g: Game, n: number) => {
  for (let i = 0; i < n; i++) g.tick();
};

describe('Game: build', () => {
  it('places and removes objects by tapping cells', async () => {
    const h = await makeHandle();
    const { game, store } = h;
    game.tapCell(3, 4);
    expect(store.getState().world.objects).toMatchObject([{ kind: 'ball', x: 3.5, z: 4.5 }]);
    expect(store.getState().layout).toContain('"ball"');
    expect(game.curr.balls).toHaveLength(1);
    game.tapCell(3, 4);
    expect(store.getState().world.objects).toHaveLength(0);
    store.setState({ palette: 'wall' });
    game.tapCell(10, 10); // the Brainling stands there: rejected
    expect(count(h, 'world_edit')).toBe(2);
    store.setState({ palette: 'home_pad' });
    game.tapCell(15, 15);
    expect(store.getState().world.objects[0]?.kind).toBe('home_pad');
  });

  it('drags characters, logging only the final position', async () => {
    const h = await makeHandle();
    h.game.moveBody('brainling', 5, 5, false);
    expect(h.game.curr.brainling).toMatchObject({ x: 5, z: 5 });
    h.game.moveBody('avatar', 6, 8, true);
    h.game.moveBody('avatar', -3, 8, true);
    expect(count(h, 'world_edit')).toBe(1);
    h.game.setMode('teach');
    const x = h.game.curr.brainling.x;
    h.game.moveBody('brainling', 7, 7, true);
    h.game.tapCell(1, 1);
    expect(h.game.curr.brainling.x).toBe(x);
  });

  it('runs ticks from real time and interpolates', async () => {
    const { game, controls } = await makeHandle();
    controls.press('brainling', 'forward');
    game.advance(150);
    expect(game.alpha).toBeCloseTo(0.5);
    expect(game.curr.brainling.x).toBeCloseTo(10.15);
    game.advance(10_000); // clamped to 250 ms
    expect(game.curr.brainling.x).toBeCloseTo(10.6);
  });

  it('plays grab and drop cues', async () => {
    const h = await makeHandle();
    const play = vi.spyOn(h.sfx, 'play');
    h.game.tapCell(10, 9); // ball at (10.5, 9.5)
    h.game.moveBody('brainling', 10, 10.1, true);
    h.store.setState({ mode: 'build' });
    // Face the ball (about −50°) by turning right 3 × 15°.
    for (let i = 0; i < 3; i++) {
      h.controls.press('brainling', 'right');
      h.controls.release('brainling', 'right');
      h.game.tick();
    }
    h.controls.grab();
    h.game.tick();
    expect(play).toHaveBeenCalledWith('grab');
    expect(h.game.curr.holding).not.toBeNull();
    h.controls.grab();
    h.game.tick();
    expect(play).toHaveBeenCalledWith('drop');
  });
});

describe('Game: teach', () => {
  it('tidies a demonstration that wanders off and comes back (#250)', async () => {
    const h = await makeHandle();
    const { game, store, controls } = h;
    game.setMode('teach');
    // Out a few steps, turn right round, and back to where it started, then a little further on.
    controls.press('brainling', 'forward');
    ticks(game, 15);
    controls.release('brainling', 'forward');
    controls.press('brainling', 'left');
    ticks(game, 12);
    controls.release('brainling', 'left');
    controls.press('brainling', 'forward');
    ticks(game, 20);
    controls.release('brainling', 'forward');
    game.teachDone();
    const end = h.log.all().find((e) => e.type === 'teach_end')?.data as { frames: number; tidied: number };
    expect(end.tidied).toBeGreaterThan(20);
    expect(dataset_len(store.getState().slots[0]?.dataset ?? '')).toBe(end.frames);
    await until(() => !store.getState().training);
  });

  it('records from the first input, trims idle ticks, trains on Done and reshuffles', async () => {
    const h = await makeHandle();
    const { game, store, controls } = h;
    game.tapCell(13, 10);
    const layout = store.getState().layout;
    game.setMode('teach');
    // Each round starts from a shuffled copy of the layout; the saved layout is untouched.
    const firstStart = { ...game.curr.brainling };
    expect(firstStart.x).not.toBe(10);
    expect(store.getState().world.objects[0]?.x).not.toBe(13.5);
    expect(store.getState().layout).toBe(layout);
    game.teachDone(); // not recording: nothing
    ticks(game, 3);
    expect(store.getState().recording).toBe(false);
    controls.press('brainling', 'forward');
    ticks(game, 5);
    controls.release('brainling', 'forward');
    ticks(game, 2);
    expect(store.getState().recording).toBe(true);
    const before = store.getState().slots[0]?.brain;
    game.teachDone();
    expect(store.getState().recording).toBe(false);
    // 5 forward ticks kept; the 2 idle ticks before Done are trimmed.
    expect(dataset_len(store.getState().slots[0]?.dataset ?? '')).toBe(5);
    expect(store.getState().slots[0]?.teaches).toBe(1);
    expect(h.log.all().find((e) => e.type === 'teach_end')?.data).toEqual({ ticks: 7, frames: 5, tidied: 0 });
    expect(game.curr.brainling).not.toEqual(firstStart);
    expect(store.getState().layout).toBe(layout);
    expect(store.getState().training).toBe(true);
    await until(() => !store.getState().training);
    expect(count(h, 'train_complete')).toBe(1);
    expect(store.getState().slots[0]?.brain).not.toBe(before);
    expect(store.getState().lastLoss).toBeGreaterThan(0);
    // Leaving Teach restores the exact layout, and a later Try snapshots that layout.
    game.setMode('build');
    expect(store.getState().world.objects[0]).toMatchObject({ x: 13.5, z: 10.5 });
    expect(game.curr.brainling).toMatchObject({ x: 10, z: 10 });
    game.tapCell(2, 2);
    game.setMode('try');
    game.stopTry();
    expect(store.getState().world.objects).toHaveLength(2);
  });

  it('discards a recording when leaving Teach', async () => {
    const h = await makeHandle();
    h.game.setMode('teach');
    h.controls.press('brainling', 'forward');
    ticks(h.game, 4);
    h.game.setMode('build');
    expect(h.store.getState().recording).toBe(false);
    expect(h.game.curr.brainling.x).toBe(10);
    expect(count(h, 'teach_end')).toBe(0);
    h.game.setMode('build');
    expect(count(h, 'mode_change')).toBe(2);
  });
});

describe('Game: try', () => {
  it('shuffles, acts, takes the wheel and retrains on corrections', async () => {
    const h = await makeHandle();
    const { game, store, controls } = h;
    const play = vi.spyOn(h.sfx, 'play');
    game.tapCell(13, 10);
    seedGoal(h);
    game.setMode('try');
    game.startTry(); // already active
    expect(store.getState().tryActive).toBe(true);
    expect(count(h, 'try_start')).toBe(1);
    ticks(game, 5);
    expect(store.getState().praiseFrames).toBe(5);
    controls.press('brainling', 'left');
    game.tick();
    controls.release('brainling', 'left');
    expect(store.getState().wheel).toBe(true);
    expect(play).toHaveBeenCalledWith('take-wheel');
    controls.press('brainling', 'left');
    game.tick();
    controls.release('brainling', 'left');
    ticks(game, WHEEL_TICKS - 1);
    expect(store.getState().wheel).toBe(true);
    game.tick();
    expect(store.getState().wheel).toBe(false);
    expect(count(h, 'take_wheel')).toBe(1);
    game.stopTry();
    game.stopTry();
    const end = h.log.all().find((e) => e.type === 'try_end');
    expect(end?.data).toEqual({
      ticks: 6 + WHEEL_TICKS + 1,
      corrections: 2, // the two real moves; the 1.5 s hand-back is not a correction
      autonomousFrames: 6,
      delivered: false,
      stars: 0,
      timeUp: false,
      trapped: false,
    });
    expect(store.getState().world.objects[0]).toMatchObject({ x: 13.5, z: 10.5 });
    await until(() => !store.getState().training);
    expect(count(h, 'train_complete')).toBe(1);
    expect(store.getState().praiseFrames).toBe(6);
  });

  it('Good job! adds autonomous frames and queues training', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const { game, store } = h;
    game.goodJob(); // nothing yet
    game.setMode('try');
    ticks(game, 4);
    game.goodJob();
    expect(store.getState().celebrate).toBe(1);
    expect(store.getState().praiseFrames).toBe(0);
    ticks(game, 3);
    game.goodJob(); // queued behind the running training
    await until(() => count(h, 'train_complete') === 2 && !store.getState().training);
    expect(count(h, 'good_job')).toBe(2);
    expect(dataset_len(store.getState().slots[0]?.dataset ?? '')).toBe(7);
  });

  it('ends after 600 ticks and when leaving Try', async () => {
    const h = await makeHandle();
    seedGoal(h);
    h.game.setMode('try');
    ticks(h.game, TRY_TICKS);
    expect(h.store.getState().tryActive).toBe(false);
    expect(h.log.all().find((e) => e.type === 'try_end')?.data).toMatchObject({
      ticks: TRY_TICKS,
      corrections: 0,
    });
    h.game.tick(); // inactive Try behaves like Build
    h.game.startTry();
    h.game.setMode('build');
    expect(count(h, 'try_end')).toBe(2);
    expect(count(h, 'train_complete')).toBe(0);
  });
});

/** A world where the Brainling holds the ball just short of the home pad. */
const READY_TO_DROP = JSON.stringify({
  objects: [
    { id: 1, kind: 'home_pad', x: 15.5, z: 10.5 },
    { id: 2, kind: 'ball', x: 14.7, z: 10.5 },
  ],
  brainling: { x: 14.2, z: 10.5, heading: 0, holding: 2, last_action: 'wait' },
  avatar: { x: 3, z: 17, heading: 0 },
  next_id: 3,
});

describe('Game: delivery and Good job rules', () => {
  it('ends the Try shortly after a delivery and blocks Good job after helping', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const { game, store, controls } = h;
    const play = vi.spyOn(h.sfx, 'play');
    game.setMode('try');
    ticks(game, 3);
    game['d'].session.load_world(READY_TO_DROP);
    game.curr = { ...game.curr, holding: 2 }; // the frame the grab button reads
    controls.grab(); // holding, so this drops onto the pad (and takes the wheel)
    game.tick();
    expect(store.getState()).toMatchObject({ madeIt: true, helped: true, wheel: false, tryActive: true });
    expect(play).toHaveBeenCalledWith('goal-complete');
    const pose = { ...game.curr.brainling };
    controls.press('brainling', 'forward');
    ticks(game, CHEER_TICKS - 1);
    expect(game.curr.brainling).toEqual(pose); // holds still while cheering
    expect(store.getState().tryActive).toBe(true);
    game.tick();
    controls.release('brainling', 'forward');
    expect(store.getState().tryActive).toBe(false);
    expect(h.log.all().find((e) => e.type === 'try_end')?.data).toMatchObject({
      delivered: true,
      corrections: 1,
      stars: 2,
    });
    // 3 of 4 moves were the Brainling's own: 2 stars, added to the slot's total.
    expect(store.getState().result).toEqual({
      delivered: true,
      helped: true,
      autonomy: 0.75,
      stars: 2,
      total: 2,
      timeUp: false,
      trapped: false,
      steps: 1,
      totalSteps: 1,
    });
    expect(store.getState().slots[0]?.stars).toBe(2);
    // Good job! is not available after the kid helped.
    expect(store.getState().praiseFrames).toBe(3);
    game.goodJob();
    expect(store.getState().celebrate).toBe(0);
    // A new Try clears the flags.
    game.startTry();
    expect(store.getState()).toMatchObject({ madeIt: false, helped: false });
    await until(() => !store.getState().training);
  });
});

describe('Game: Try results and stars', () => {
  it('scores deliveries by how much the Brainling did alone', () => {
    expect(scoreTry(false, 10, 0)).toBe(0);
    expect(scoreTry(true, 10, 0)).toBe(3);
    expect(scoreTry(true, 10, 5)).toBe(2);
    expect(scoreTry(true, 2, 10)).toBe(1);
  });

  it('ends every Try with a result', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const { game, store, controls } = h;
    game.setMode('try');
    ticks(game, 3);
    game.stopTry();
    // Even a plain stop ends in the modal ("Not quite yet").
    expect(store.getState().result).toMatchObject({ delivered: false, helped: false, stars: 0 });

    game.startTry();
    ticks(game, 3);
    store.setState({ madeIt: true });
    game.stopTry();
    expect(store.getState().result).toEqual({
      delivered: true,
      helped: false,
      autonomy: 1,
      stars: 3,
      total: 3,
      timeUp: false,
      trapped: false,
      steps: 1,
      totalSteps: 1,
    });
    game.startTry();
    expect(store.getState().result).toBeNull();
    game.stopTry();

    game.startTry();
    controls.press('brainling', 'left');
    game.tick();
    controls.release('brainling', 'left');
    game.stopTry();
    expect(store.getState().result).toMatchObject({ delivered: false, helped: true, stars: 0, total: 3 });
    game.setMode('build');
    expect(store.getState().result).toBeNull();
    await until(() => !store.getState().training);
  });

  it('reports a zero total when the slot is gone and autonomy 1 for an empty Try', async () => {
    const h = await makeHandle();
    seedGoal(h);
    h.game.setMode('try');
    h.store.setState({ madeIt: true, slots: [null, null, null] });
    h.game.stopTry();
    expect(h.store.getState().result).toMatchObject({ autonomy: 1, stars: 3, total: 0 });
  });
});

describe('Game: corrections', () => {
  it('keeps pauses between the kid’s moves but not the hand-back wait', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const { game, store, controls } = h;
    const tap = (dir: 'left' | 'right') => {
      controls.press('brainling', dir);
      game.tick();
      controls.release('brainling', dir);
    };
    game.setMode('try');
    tap('left');
    ticks(game, 3); // a deliberate pause...
    tap('right'); // ...followed by another move: the pause counts
    ticks(game, WHEEL_TICKS); // let go: the hand-back wait is dropped
    expect(store.getState().wheel).toBe(false);
    tap('left'); // take over again, then stop while still holding the wheel
    ticks(game, 2);
    game.stopTry();
    expect(h.log.all().find((e) => e.type === 'try_end')?.data).toMatchObject({ corrections: 6 });
    await until(() => !store.getState().training);
  });
});

describe('Game: Try clock', () => {
  it('counts down only while the Brainling acts alone and ends with Time is up', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const { game, store, controls } = h;
    const play = vi.spyOn(h.sfx, 'play');
    store.setState({ tryLimit: 60 });
    game.setMode('try');
    expect(store.getState().ticksLeft).toBe(60);
    ticks(game, 5);
    expect(store.getState().ticksLeft).toBe(55);
    // Helping pauses the clock: wheel ticks and the 1.5 s hand-back don't count.
    controls.press('brainling', 'left');
    game.tick();
    controls.release('brainling', 'left');
    ticks(game, WHEEL_TICKS - 1);
    expect(store.getState().ticksLeft).toBe(55);
    game.tick(); // control returns to the Brainling this tick
    expect(store.getState().ticksLeft).toBe(54);
    // The last five seconds tick audibly, once per second.
    ticks(game, 4);
    expect(play).toHaveBeenCalledWith('tick');
    expect(play.mock.calls.filter(([c]) => c === 'tick')).toHaveLength(1);
    ticks(game, 50);
    expect(store.getState().tryActive).toBe(false);
    expect(store.getState().result).toMatchObject({ timeUp: true, helped: true, delivered: false });
    expect(h.log.all().find((e) => e.type === 'try_end')?.data).toMatchObject({ timeUp: true });
    await until(() => !store.getState().training);
  });

  it('saves the limit with the course', async () => {
    const h = await makeHandle();
    expect(h.store.getState().tryLimit).toBe(TRY_TICKS);
    h.store.setState({ tryLimit: 300 });
    await h.saved();
    expect(h.env.play.current?.tryTicks).toBe(300);
  });
});

describe('Game: modal actions', () => {
  it('praises, waits for learning, then starts the next Try', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const { game, store } = h;
    game.setMode('try');
    ticks(game, 4);
    store.setState({ madeIt: true });
    game.stopTry();
    game.praiseAndRetry();
    // The tap is answered at once; the heavy part (lessons, training) follows after a paint.
    expect(store.getState()).toMatchObject({ celebrate: 1, getReady: true, result: null, training: false });
    await until(() => store.getState().training);
    game.readyToGo(); // the countdown ended while still learning
    expect(store.getState()).toMatchObject({ getReady: false, retryAfterTraining: true, tryActive: false });
    await until(() => store.getState().tryActive);
    expect(store.getState()).toMatchObject({ training: false, retryAfterTraining: false, result: null });
    expect(h.log.all().filter((e) => e.type === 'train_complete')).toHaveLength(1);
  });

  it('retries at once when nothing needs learning, and Teach more switches modes', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const { game, store } = h;
    game.setMode('try');
    game.stopTry(); // no frames: nothing to praise or learn
    game.praiseAndRetry();
    expect(store.getState()).toMatchObject({ getReady: true, celebrate: 0 });
    game.readyToGo(); // nothing to learn: straight into the next Try
    expect(store.getState().tryActive).toBe(true);
    game.stopTry();
    game.teachMore();
    expect(store.getState()).toMatchObject({ mode: 'teach', result: null });
  });

  it('cancels a pending retry when leaving Try', async () => {
    const h = await makeHandle();
    const { game, store } = h;
    game.setMode('try');
    ticks(game, 4);
    game.stopTry();
    game.praiseAndRetry();
    game.setMode('build');
    expect(store.getState().retryAfterTraining).toBe(false);
    await until(() => !store.getState().training);
    expect(store.getState().tryActive).toBe(false);
  });
});

describe('Game: slots', () => {
  it('creates, switches, exports and imports slots', async () => {
    const h = await makeHandle();
    const { game, store } = h;
    game.createSlot(1, 'Zap', '#4cd28b');
    expect(store.getState().activeSlot).toBe(1);
    expect(types(h)).toEqual(expect.arrayContaining(['slot_created', 'slot_switched']));
    game.switchSlot(2); // empty
    expect(store.getState().activeSlot).toBe(1);
    expect(game.exportSlot(2)).toBeNull();
    const text = game.exportSlot(0);
    expect(JSON.parse(text ?? '')).toMatchObject({ name: 'Blip' });

    const zap = store.getState().slots[1];
    if (!zap) throw new Error('missing');
    expect(game.importSlot(2, { ...zap, brain: 'bad' })).toBe(false);
    expect(game.importSlot(2, { ...zap, dataset: '!!' })).toBe(false);
    expect(game.importSlot(2, { ...zap, name: 'Copy' })).toBe(true);
    expect(store.getState().slots[2]?.name).toBe('Copy');
    expect(game.importSlot(1, { ...zap, name: 'Zap2' })).toBe(true);
    expect(game.activeSlot()?.name).toBe('Zap2');
    expect(count(h, 'import')).toBe(2);
  });

  it('settles Teach and Try before switching', async () => {
    const h = await makeHandle();
    h.game.createSlot(1, 'Two', '#3fa7ff');
    h.game.setMode('teach');
    h.controls.press('brainling', 'forward');
    ticks(h.game, 3);
    h.game.switchSlot(0);
    expect(h.store.getState().recording).toBe(false);
    h.game.setMode('try');
    h.game.switchSlot(1);
    expect(h.store.getState().tryActive).toBe(false);
  });

  it('applies training to the slot that asked even after a switch', async () => {
    const h = await makeHandle();
    const { game, store, controls } = h;
    game.createSlot(1, 'Two', '#3fa7ff');
    game.switchSlot(0);
    game.setMode('teach');
    controls.press('brainling', 'forward');
    ticks(game, 3);
    const b0 = store.getState().slots[0]?.brain;
    game.teachDone();
    game.switchSlot(1);
    await until(() => !store.getState().training);
    expect(store.getState().slots[0]?.brain).not.toBe(b0);
  });

  it('skips training without a slot and logs training failures', async () => {
    const h = await makeHandle();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const slot = h.store.getState().slots[0];
    h.store.setState({ slots: [null, null, null] });
    h.game.requestTraining();
    h.game.setMode('teach');
    h.controls.press('brainling', 'forward');
    ticks(h.game, 2);
    h.game.teachDone(); // no slot to update
    expect(h.store.getState().training).toBe(false);
    h.store.setState({ slots: [slot ? { ...slot, brain: 'garbage' } : null, null, null] });
    h.game.requestTraining();
    await until(() => !h.store.getState().training);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('toFrame', () => {
  it('converts tick results and tolerates short ball arrays', () => {
    const r: TickLike = {
      brainling_x: 1,
      brainling_z: 2,
      brainling_heading: 0.5,
      avatar_x: 3,
      avatar_z: 4,
      avatar_heading: 0,
      ball_ids: new Uint32Array([7]),
      balls: new Float32Array([]),
      holding: undefined,
      action: Action.Wait,
      grabbed: false,
      dropped: false,
      delivered: false,
      trapped: false,
      saliency: new Float32Array(16),
      sense_saliency: new Float32Array(1),
      nose: new Float32Array([4, 5]),
      ray_distances: new Float32Array(16),
      observation: new Float32Array(119),
      goal_fired: new Uint32Array(),
      goal_progress: 0,
      goal_complete: false,
      opened_doors: new Uint32Array(),
      free: () => undefined,
    };
    expect(toFrame(r)).toMatchObject({ balls: [{ id: 7, x: 0, z: 0 }], holding: null, brainling: { x: 1 } });
    expect(toFrame(r).nose).toEqual({ x: 4, z: 5 });
    expect(toFrame({ ...r, nose: new Float32Array() }).nose).toBeNull();
  });
});
