import ReactThreeTestRenderer from '@react-three/test-renderer';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, seedGoal } from '../test/harness';
import { fresh_brain } from '../sim/wasm';
import type { RaceView } from './api';
import { view as baseView, racer } from './api.test';
import { END_PAUSE_MS, LAST_CHANCE_MS, RaceScreen, RaceWorld } from './RaceScreen';
import { RaceRunner } from './runner';

vi.mock('@react-three/fiber', async (orig) => ({
  ...(await orig<typeof import('@react-three/fiber')>()),
  Canvas: () => <div data-testid="canvas" />,
}));

/** A race on a course with the default goal: Ava (side 0) against Leo (side 1). `quick` starts
 *  the Brainlings on the pad carrying the ball: Leo's drops it there at once (done on the first
 *  tick); Ava's wanders off with it. */
async function race(quick: boolean): Promise<RaceView> {
  const h = await makeHandle();
  seedGoal(h);
  const world = JSON.parse(h.store.getState().layout) as {
    objects: { id: number; kind: string; x: number; z: number }[];
    brainling: Record<string, unknown>;
  };
  const pad = world.objects.find((o) => o.kind === 'home_pad');
  const ball = world.objects.find((o) => o.kind === 'ball');
  if (quick && pad && ball) {
    Object.assign(ball, { x: pad.x, z: pad.z });
    Object.assign(world.brainling, { x: pad.x, z: pad.z, holding: ball.id });
  }
  const json = JSON.stringify(world);
  return {
    ...baseView,
    limit_ticks: 30,
    course: { name: 'Ava maze', try_ticks: 30, world: json },
    racers: [
      { ...racer(0, 'Ava', false, 30), profile: 'ava', brain: fresh_brain(2) },
      { ...racer(1, 'Leo', true, 1), profile: 'leo', brain: fresh_brain(4) },
    ],
  };
}

describe('RaceScreen (#169)', () => {
  it("shows the kid's own Brainling on the left, the timers, and ends a moment after both finish", async () => {
    vi.useFakeTimers();
    const view = await race(true);
    let t = 0;
    const onDone = vi.fn();
    const ui = (now: number) => (
      <RaceScreen view={view} start={0} me="leo" now={now} clock={() => t} onDone={onDone} />
    );
    const { rerender } = render(ui(0));
    const sides = screen
      .getAllByRole('region')
      .filter((r) => r.getAttribute('aria-label')?.endsWith("'s race"));
    expect(sides.map((r) => r.getAttribute('aria-label'))).toEqual(["Leo's race", "Ava's race"]);
    expect(screen.getAllByTestId('canvas')).toHaveLength(2);
    expect(screen.getByLabelText("Ava's time").textContent).toBe('⏱️ 0.0 s');
    t = 1000;
    rerender(ui(t));
    expect(screen.getByLabelText("Leo's time").textContent).toBe('🏁 0.1 s');
    expect(screen.getByLabelText("Ava's time").textContent).toBe('⏱️ 1.0 s');
    t = 4000; // Ava's Brainling runs out of time (3 s)
    rerender(ui(t));
    expect(screen.getByLabelText("Ava's time").textContent).toMatch(/^(⏰ Time!|😵 Stuck|🏁 .*)$/);
    expect(onDone).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(END_PAUSE_MS);
    });
    expect(onDone).toHaveBeenCalledWith(view.id);
    vi.useRealTimers();
  });

  it("doesn't make kids wait out the clock: the other gets 5 s after the first finishes (#221)", async () => {
    vi.useFakeTimers();
    const view = { ...(await race(true)), limit_ticks: 600 };
    let t = 0;
    const onDone = vi.fn();
    const ui = (now: number) => (
      <RaceScreen view={view} start={0} me="ava" now={now} clock={() => t} onDone={onDone} />
    );
    const { rerender } = render(ui(0));
    expect(screen.queryByRole('status')).toBeNull();
    t = 1000; // Leo's finished at 0.1 s; Ava's has until 5.1 s
    rerender(ui(t));
    expect(screen.getByRole('status').textContent).toMatch(/^🏁 Leo's .* finished! 5$/);
    t = 4200;
    rerender(ui(t));
    expect(screen.getByLabelText('seconds left').textContent).toBe('1');
    act(() => {
      vi.advanceTimersByTime(END_PAUSE_MS);
    });
    expect(onDone).not.toHaveBeenCalled();
    t = 100 + LAST_CHANCE_MS; // time's up for the last chance, well before the race's 60 s
    rerender(ui(t));
    act(() => {
      vi.advanceTimersByTime(END_PAUSE_MS);
    });
    expect(onDone).toHaveBeenCalledWith(view.id);
    vi.useRealTimers();
  });

  it('goes straight to the result when a race can no longer be played back here', () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(
      <RaceScreen
        view={{ ...baseView, course: null }}
        start={0}
        me="nobody"
        now={0}
        clock={() => 0}
        onDone={onDone}
      />,
    );
    expect(screen.queryByTestId('canvas')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(END_PAUSE_MS);
    });
    expect(onDone).toHaveBeenCalledOnce();
    // A Brainling that can't be read can't race either.
    render(
      <RaceScreen
        view={{ ...baseView, course: { name: 'x', try_ticks: 1, world: '{' } }}
        start={0}
        me="nobody"
        now={0}
        clock={() => 0}
        onDone={onDone}
      />,
    );
    vi.useRealTimers();
  });
});

describe('RaceWorld (#169)', () => {
  it('runs the race every frame and follows the Brainling', async () => {
    const view = await race(false);
    const runner = new RaceRunner(view.course?.world ?? '', fresh_brain(1), 3, 30, '#ff4f6d');
    let t = 0;
    const r = await ReactThreeTestRenderer.create(<RaceWorld runner={runner} start={0} clock={() => t} />);
    t = 500;
    await ReactThreeTestRenderer.act(async () => {
      await r.advanceFrames(1, 16);
    });
    expect(runner.ticks).toBe(5);
    await r.unmount();
    runner.dispose();
  });
});
