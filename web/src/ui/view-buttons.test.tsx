import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VIEW,
  ROTATE_STEP,
  TOP_PITCH,
  clampView,
  isTopView,
  rotateView,
  toggleTopView,
} from '../scene/view';
import { makeHandle, withGame } from '../test/harness';
import { TopBar } from './TopBar';

describe('View helpers', () => {
  it("turn by eighths, and switch to a bird's-eye view and back, keeping turn and zoom", () => {
    const turned = rotateView(rotateView(DEFAULT_VIEW, 1), 1);
    expect(turned.yaw).toBeCloseTo(2 * ROTATE_STEP);
    expect(rotateView(turned, -1).yaw).toBeCloseTo(ROTATE_STEP);
    const top = toggleTopView({ ...turned, zoom: 0.8 });
    expect([top.pitch, top.yaw, top.zoom]).toEqual([TOP_PITCH, turned.yaw, 0.8]);
    expect(isTopView(top)).toBe(true);
    expect(isTopView(DEFAULT_VIEW)).toBe(false);
    expect(toggleTopView(top).pitch).toBe(DEFAULT_VIEW.pitch);
    // Gestures can reach the top view too, but no further.
    expect(clampView({ ...DEFAULT_VIEW, pitch: 3 }).pitch).toBe(TOP_PITCH);
  });
});

describe('View buttons', () => {
  it("turn the view and toggle the bird's-eye view", async () => {
    const h = await makeHandle();
    render(withGame(h, <TopBar />));
    // One Camera button holds them all.
    expect(screen.queryByRole('button', { name: 'Turn view left' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn view left' }));
    expect(h.store.getState().view.yaw).toBeCloseTo(ROTATE_STEP);
    fireEvent.click(screen.getByRole('button', { name: 'Turn view right' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn view right' }));
    expect(h.store.getState().view.yaw).toBeCloseTo(-ROTATE_STEP);
    fireEvent.click(screen.getByRole('button', { name: "Bird's-eye view" }));
    expect(isTopView(h.store.getState().view)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the side view' }));
    expect(isTopView(h.store.getState().view)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(screen.queryByRole('menu', { name: 'Camera' })).toBeNull();
  });
});
