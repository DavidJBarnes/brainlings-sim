import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { limitHint } from '../state/game';
import { makeHandle, withGame } from '../test/harness';
import { ActionBar, HINT_MS } from './ActionBar';

describe('Course limits', () => {
  it('fits 200 walls, then says the course is full (and the message goes away)', async () => {
    const h = await makeHandle();
    h.store.setState({ palette: 'wall' });
    // Rows 0 to 9: 200 cells, with the Brainling moved clear (its body reaches into row 9).
    h.game.moveBody('brainling', 10, 15, true);
    for (let z = 0; z < 10; z++) for (let x = 0; x < 20; x++) h.game.tapCell(x, z);
    expect(h.store.getState().world.objects.filter((o) => o.kind === 'wall')).toHaveLength(200);
    expect(h.store.getState().buildHint).toBeNull();
    vi.useFakeTimers();
    render(withGame(h, <ActionBar />));
    act(() => {
      h.game.paintStart(0, 12);
      h.game.paintEnd();
    });
    expect(screen.getByRole('status').textContent).toBe(
      "✋ That's as many walls as a course can have (200).",
    );
    act(() => {
      vi.advanceTimersByTime(HINT_MS);
    });
    expect(screen.queryByRole('status')).toBeNull();
    vi.useRealTimers();
    // A wall on the Brainling is refused quietly.
    h.game.tapCell(0, 0); // make room for one more
    h.game.tapCell(10, 15);
    expect(h.store.getState().buildHint).toBeNull();
  });

  it('names every limit', () => {
    expect(['Ball', 'HomePad', 'Door', 'Spooky', 'Mystery'].map(limitHint)).toEqual([
      "That's as many balls as a course can have (3).",
      "That's as many homes as a course can have (3).",
      "That's as many doors as a course can have (6).",
      "That's as many spooky blocks as a course can have (5).",
      "That's as many of those as a course can have (0).",
    ]);
  });
});
