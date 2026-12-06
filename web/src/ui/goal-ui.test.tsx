import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import type { Goal } from '../sim/types';
import { ActionBar } from './ActionBar';
import { GoalChip, GoalReview, NeedsGoal } from './Goal';

const goal: Goal = {
  rules: [
    { when: [{ type: 'ball_on_pad', colour: 'red', symbol: 'star' }], then: { type: 'open_door', door: 5 } },
    { when: [{ type: 'ball_on_pad', colour: 'blue', symbol: 'moon' }], then: { type: 'complete' } },
  ],
};

describe('Set goal controls', () => {
  it('starts from Build and shows the demonstration bar in Teach', async () => {
    const h = await makeHandle();
    const done = vi.spyOn(h.game, 'goalDone').mockImplementation(() => undefined);
    render(withGame(h, <ActionBar />));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Set goal' }));
    });
    expect(h.store.getState().goalSetting).toBe(true);
    expect(screen.getByText(/Show the goal/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "That's the goal" }));
    expect(done).toHaveBeenCalled();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel goal' }));
    });
    expect(h.store.getState().mode).toBe('build');
  });

  it('shows the course goal as a chip while building only', async () => {
    const h = await makeHandle();
    render(withGame(h, <GoalChip />));
    // A course without its own goal says so while building (only).
    expect(screen.getByLabelText('Course goal').textContent).toBe(
      '🎯 🔴→⭐ 🏆 (default goal: tap 🎯 Set goal to change it)',
    );
    // Hidden while playing: the kids ignored it (#177).
    act(() => {
      h.store.setState({ mode: 'teach' });
    });
    expect(screen.queryByLabelText('Course goal')).toBeNull();
    act(() => {
      h.store.setState({ mode: 'build', world: { ...h.store.getState().world, goal } });
    });
    expect(screen.getByLabelText('Course goal').textContent).toBe('🎯 🔴→⭐ 🚪 · 🔵→🌙 🏆');
  });
});

describe('GoalReview', () => {
  it('lists steps in words and edits, saves, redoes or cancels', async () => {
    const h = await makeHandle();
    const world = h.store.getState().world;
    const door = (id: number) => ({
      id,
      kind: 'door' as const,
      x: id + 0.5,
      z: 1.5,
      colour: 'red' as const,
      symbol: 'star' as const,
      open: false,
    });
    h.store.setState({ world: { ...world, objects: [door(4), door(5)] }, goalReview: { goal } });
    const save = vi.spyOn(h.game, 'saveGoal').mockImplementation(() => undefined);
    const again = vi.spyOn(h.game, 'startGoal').mockImplementation(() => undefined);
    render(withGame(h, <GoalReview />));
    expect(screen.getByRole('dialog', { name: 'Your goal' })).toBeTruthy();
    expect(screen.getByText('🔴 Red ball on the ⭐ Star home')).toBeTruthy();
    expect(screen.getByText('→ 🚪 opens door 2')).toBeTruthy();
    expect(screen.getByText('→ 🏆 You win!')).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'another door' }));
    });
    expect(screen.getByText('→ 🚪 opens door 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '✅ Save goal' }));
    expect(save).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '🔁 Show it again' }));
    expect(again).toHaveBeenCalled();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'no door' }));
    });
    expect(screen.queryByText(/opens door/)).toBeNull();
    expect(screen.getAllByText(/Step/)).toHaveLength(1);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove 🔴 Red ball on the ⭐ Star home' }));
    });
    expect(screen.queryByText('🔴 Red ball on the ⭐ Star home')).toBeNull();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove 🔵 Blue ball on the 🌙 Moon home' }));
    });
    // Nothing left: the review says so and offers to show it again.
    expect(screen.getByText(/Nothing landed on a home/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '✅ Save goal' })).toBeNull();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers no door choice with a single door', async () => {
    const h = await makeHandle();
    const world = h.store.getState().world;
    h.store.setState({
      world: {
        ...world,
        objects: [{ id: 5, kind: 'door', x: 1.5, z: 1.5, colour: 'red', symbol: 'star', open: false }],
      },
      goalReview: { goal },
    });
    render(withGame(h, <GoalReview />));
    expect(screen.getByText('→ 🚪 opens door 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'another door' })).toBeNull();
  });
});

describe('NeedsGoal and step progress', () => {
  it('offers to set a goal or go back to Build', async () => {
    const h = await makeHandle();
    const start = vi.spyOn(h.game, 'startGoal').mockImplementation(() => undefined);
    render(withGame(h, <NeedsGoal />));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      h.game.setMode('try');
    });
    expect(screen.getByRole('dialog', { name: 'Set a goal first' })).toBeTruthy();
    expect(screen.getByText(/Show Blip what to do here/)).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '🎯 Set goal' }));
    });
    expect(start).toHaveBeenCalled();
    expect(h.store.getState()).toMatchObject({ needsGoal: false, mode: 'build' });
    act(() => {
      h.game.setMode('try');
    });
    act(() => {
      h.store.setState({ slots: [null, null, null] });
    });
    expect(screen.getByText(/Show your Brainling what to do here/)).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Back to Build' }));
    });
    expect(h.store.getState()).toMatchObject({ needsGoal: false, mode: 'build' });
  });

  it('ticks off done steps on the goal chip', async () => {
    const h = await makeHandle();
    act(() => {
      h.store.setState({ world: { ...h.store.getState().world, goal }, goalProgress: 1 });
    });
    render(withGame(h, <GoalChip />));
    expect(screen.getByLabelText('Course goal').textContent).toBe('🎯 ✅🔴→⭐ 🚪 · 🔵→🌙 🏆');
  });
});
