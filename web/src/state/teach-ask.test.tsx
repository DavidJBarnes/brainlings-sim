import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, seedGoal, withGame } from '../test/harness';
import { TeachAsk } from '../ui/TeachAsk';
import { TEACH_ASK_IDLE_TICKS } from './game';

type Handle = Awaited<ReturnType<typeof makeHandle>>;

const session = (h: Handle) =>
  (h.game as unknown as { d: { session: { load_world(j: string): void } } }).d.session;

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

/** The kid drives forward for `ticks` ticks, then lets go. */
function drive(h: Handle, ticks: number) {
  h.controls.keyDown('ArrowUp', false);
  for (let i = 0; i < ticks; i++) h.game.tick();
  h.controls.keyUp('ArrowUp');
}

describe('Teach: "Did you show it?" (#148)', () => {
  it('asks once the kid stops driving, freezes the game, and "Learn it!" trains', async () => {
    const h = await makeHandle();
    seedGoal(h);
    h.game.setMode('teach');
    drive(h, 5);
    for (let i = 0; i < TEACH_ASK_IDLE_TICKS - 1; i++) h.game.tick();
    expect(h.store.getState().teachAsk).toBe(false);
    h.game.tick();
    expect(h.store.getState().teachAsk).toBe(true);
    // Waiting for the answer: driving does nothing.
    const before = { ...h.game.curr.brainling };
    drive(h, 5);
    expect(h.game.curr.brainling).toEqual(before);
    render(withGame(h, <TeachAsk />));
    const teaches = h.store.getState().slots[0]?.teaches ?? 0;
    fireEvent.click(screen.getByRole('button', { name: '✅ Learn it!' }));
    expect(h.store.getState()).toMatchObject({ teachAsk: false, recording: false, training: true });
    expect(h.store.getState().slots[0]?.teaches).toBe(teaches + 1);
  });

  it('"Show again" throws the demonstration away and starts a fresh round', async () => {
    const h = await makeHandle();
    seedGoal(h);
    h.game.setMode('teach');
    drive(h, 3);
    for (let i = 0; i < TEACH_ASK_IDLE_TICKS; i++) h.game.tick();
    render(withGame(h, <TeachAsk />));
    expect(screen.getByRole('dialog', { name: 'Did you show it?' }).textContent).toContain('Did you show');
    const teaches = h.store.getState().slots[0]?.teaches ?? 0;
    fireEvent.click(screen.getByRole('button', { name: '🔄 Show again' }));
    expect(h.store.getState()).toMatchObject({ teachAsk: false, recording: false });
    expect(h.store.getState().slots[0]?.teaches).toBe(teaches);
    expect(h.log.all().some((e) => e.type === 'teach_again')).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    // Nothing to throw away: nothing happens.
    h.game.teachAgain();
    expect(h.store.getState().recording).toBe(false);
  });

  it('asks as soon as the demonstration reaches the goal, but not while setting a goal', async () => {
    const h = await makeHandle();
    seedGoal(h);
    h.game.setMode('teach');
    drive(h, 2);
    expect(h.store.getState().recording).toBe(true);
    // Both balls are on their pads: the demonstration has reached the goal.
    session(h).load_world(room([3.5, 3.5], [15.5, 15.5]));
    h.game.tick();
    expect(h.store.getState().teachAsk).toBe(true);
    // Setting a goal has its own "That's the goal": no pop-up however long the kid waits.
    const g = await makeHandle();
    seedGoal(g);
    g.game.startGoal();
    drive(g, 3);
    for (let i = 0; i < TEACH_ASK_IDLE_TICKS * 2; i++) g.game.tick();
    expect(g.store.getState().teachAsk).toBe(false);
  });
});
