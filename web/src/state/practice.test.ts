import { describe, expect, it, vi } from 'vitest';
import { makeHandle, seedGoal, until } from '../test/harness';
import { ATTEMPT_TICKS, WHEEL_TICKS } from './game';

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
    seedGoal(h);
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
    seedGoal(h);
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
    seedGoal(h);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const slot = h.store.getState().slots[0];
    h.store.setState({ slots: [slot ? { ...slot, brain: 'garbage' } : null, null, null] });
    h.game.setMode('practice');
    await until(() => !h.store.getState().practicing, 10_000);
    expect(err).toHaveBeenCalledWith('practice failed', expect.any(Error));
    err.mockRestore();
  });
});

describe('Train mode', () => {
  it('asks for a goal when the course lacks what it needs', async () => {
    const h = await makeHandle({ practiceChunk: 8 });
    h.game.setMode('practice');
    expect(h.store.getState()).toMatchObject({ practicing: false, needsGoal: true });
  });

  it('trains on this course plus saved ones, with lessons, while attempts play live', async () => {
    const h = await makeHandle({ practiceChunk: 8 });
    seedGoal(h);
    const { game, store } = h;
    game.saveCourse('Fetch here');
    store.setState({
      courses: [
        ...store.getState().courses,
        { id: 'x', name: 'Broken', layout: '{', savedAt: '' },
        {
          id: 'y',
          name: 'Empty',
          layout: JSON.stringify({ ...store.getState().world, objects: [] }),
          savedAt: '',
        },
      ],
    });
    const play = vi.spyOn(h.sfx, 'play');
    game.setMode('practice');
    await until(() => h.env.worker.posted.some((m) => (m as { type: string }).type === 'practice'), 10_000);
    const req = h.env.worker.posted.find((m) => (m as { type: string }).type === 'practice') as {
      courses: string[];
      shake: number;
      dataset: string;
    };
    // Only this course: the saved copy is the same layout, and broken or goal-less courses are skipped.
    expect(req.courses).toEqual([store.getState().layout]);
    expect(req.shake).toBe(2);
    expect(typeof req.dataset).toBe('string');
    // Live attempts on shaken-up copies; one ends at the latest after ATTEMPT_TICKS.
    for (let i = 0; i < ATTEMPT_TICKS + 5; i++) game.tick();
    expect(store.getState().liveAttempts.attempts).toBeGreaterThanOrEqual(1);
    // A won attempt cheers; a ghost touch says ouch.
    const g = game as unknown as { endAttempt(win: boolean, ghost: boolean): void; attempting: boolean };
    g.attempting = true;
    g.endAttempt(true, false);
    g.attempting = true;
    g.endAttempt(false, true);
    expect(play).toHaveBeenCalledWith('good-job');
    expect(play).toHaveBeenCalledWith('bump');
    expect(store.getState().liveAttempts.wins).toBeGreaterThanOrEqual(1);
    // Stopping mid-attempt puts the course back as built.
    game.tick();
    game.setMode('build');
    expect(store.getState().world).toEqual(JSON.parse(JSON.stringify(store.getState().world)));
    expect(store.getState().layout).toBe(game['d'].session.world_json());
  }, 60_000);
});

describe('Corrections during training', () => {
  it('records what the kid steers, adds it to the lessons, and sends them with the next batch', async () => {
    const h = await makeHandle({ practiceChunk: 8 });
    seedGoal(h);
    const { game, store, controls } = h;
    const play = vi.spyOn(h.sfx, 'play');
    game.setMode('practice');
    game.tick();
    // Take the wheel: a few steered moves, a pause, then hands off.
    controls.press('brainling', 'left');
    game.tick();
    game.tick();
    controls.release('brainling', 'left');
    expect(store.getState().wheel).toBe(true);
    expect(play).toHaveBeenCalledWith('take-wheel');
    for (let i = 0; i < WHEEL_TICKS + 1; i++) game.tick();
    expect(store.getState().wheel).toBe(false);
    expect(store.getState().trainHelp).toBe(2);
    expect(play).toHaveBeenCalledWith('learn-done');
    const dataset = store.getState().slots[0]?.dataset ?? '';
    expect(dataset.length).toBeGreaterThan(0);
    expect(h.log.all().find((e) => e.type === 'train_correction')?.data).toEqual({ moves: 2 });
    // The next batch carries the new lessons.
    await until(
      () =>
        h.env.worker.posted.some(
          (m) =>
            (m as { type: string; dataset?: string }).type === 'practice' &&
            (m as { dataset?: string }).dataset === dataset,
        ),
      30_000,
    );
    // Letting go without steering adds nothing; stopping mid-correction keeps what was steered.
    controls.press('brainling', 'forward');
    game.tick();
    controls.release('brainling', 'forward');
    game.setMode('build');
    expect(store.getState().wheel).toBe(false);
    expect(store.getState().trainHelp).toBe(3);
    await new Promise((r) => setTimeout(r, 300));
  }, 60_000);

  it('hands back at the end of an attempt, and a wheel with no moves adds nothing', async () => {
    const h = await makeHandle({ practiceChunk: 8 });
    seedGoal(h);
    const { game, store } = h;
    game.setMode('practice');
    game.tick();
    store.setState({ wheel: true });
    const g = game as unknown as { endAttempt(win: boolean, ghost: boolean): void };
    g.endAttempt(false, false);
    expect(store.getState()).toMatchObject({ wheel: false, trainHelp: 0 });
    game.setMode('build');
    await new Promise((r) => setTimeout(r, 300));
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
