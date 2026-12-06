import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountContext, type Account } from '../account/Gate';
import { makeHandle, seedGoal, withGame } from '../test/harness';
import { CoursePanel } from './CoursePanel';
import { NeedsGoal } from './Goal';
import { ActionBar } from './ActionBar';
import { TopBar, allowedMode } from './TopBar';

const kid = (can_build: boolean, can_teach: boolean): Account => ({
  profile: {
    id: 'p1',
    name: 'Ava',
    colour: '#3fa7ff',
    can_build,
    can_teach,
    can_stop: false,
    can_camera: false,
    can_sound: false,
    joystick_right: false,
  },
  switchPlayer: vi.fn(),
  grownUp: false,
  toGrownUps: vi.fn(),
});

const modes = () =>
  Array.from(screen.queryByRole('navigation', { name: 'Modes' })?.querySelectorAll('button') ?? []).map((b) =>
    b.getAttribute('aria-label'),
  );

describe('Per-kid switches', () => {
  it('allow Try always, and Build and Teach only when turned on', () => {
    expect(allowedMode(null, 'build')).toBe(true);
    expect(allowedMode(kid(false, false), 'try')).toBe(true);
    expect(allowedMode(kid(false, false), 'build')).toBe(false);
    expect(allowedMode(kid(true, false), 'build')).toBe(true);
    expect(allowedMode(kid(true, false), 'teach')).toBe(false);
    expect(allowedMode(kid(false, true), 'teach')).toBe(true);
  });

  it('show only the allowed modes (none at all with Try only)', async () => {
    const h = await makeHandle();
    const { unmount } = render(
      <AccountContext.Provider value={kid(false, false)}>{withGame(h, <TopBar />)}</AccountContext.Provider>,
    );
    expect(modes()).toEqual([]);
    unmount();
    render(
      <AccountContext.Provider value={kid(true, false)}>{withGame(h, <TopBar />)}</AccountContext.Provider>,
    );
    expect(modes()).toEqual(['Build', 'Try']);
  });

  it('a kid who can only Try picks courses: no saving or new courses, and a course picker instead of "set a goal"', async () => {
    const h = await makeHandle();
    act(() => {
      h.store.setState({ coursesOpen: true });
    });
    render(
      <AccountContext.Provider value={kid(false, false)}>
        {withGame(
          h,
          <>
            <CoursePanel />
            <NeedsGoal />
          </>,
        )}
      </AccountContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: '💾 Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: /New course/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Load Fetch' })).toBeTruthy();
    act(() => {
      h.store.setState({ coursesOpen: false, needsGoal: true });
    });
    fireEvent.click(screen.getByRole('button', { name: '🗺️ Courses' }));
    expect(h.store.getState()).toMatchObject({ needsGoal: false, coursesOpen: true });
  });
});

describe('Stop, Camera and Sound switches (#161)', () => {
  const kidWith = (on: boolean): Account => ({
    profile: {
      id: 'p1',
      name: 'Dylan',
      colour: '#3fa7ff',
      can_build: false,
      can_teach: false,
      can_stop: on,
      can_camera: on,
      can_sound: on,
      joystick_right: false,
    },
    switchPlayer: vi.fn(),
    grownUp: false,
    toGrownUps: vi.fn(),
  });

  it("hide the buttons a grown-up switched off, and show the stars as a number on the kid's icon", async () => {
    const h = await makeHandle();
    seedGoal(h);
    h.game.setMode('try');
    const { unmount } = render(
      <AccountContext.Provider value={kidWith(false)}>
        {withGame(
          h,
          <>
            <TopBar />
            <ActionBar />
          </>,
        )}
      </AccountContext.Provider>,
    );
    expect(h.store.getState().tryActive).toBe(true);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Camera' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Mute|Sound on/ })).toBeNull();
    const stars = screen.getByRole('img', { name: 'Blip has 0 stars' });
    expect(stars.textContent).toBe('0');
    expect(screen.getByRole('button', { name: 'Switch player (Dylan)' }).contains(stars)).toBe(true);
    unmount();
    render(
      <AccountContext.Provider value={kidWith(true)}>
        {withGame(
          h,
          <>
            <TopBar />
            <ActionBar />
          </>,
        )}
      </AccountContext.Provider>,
    );
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Camera' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mute' })).toBeTruthy();
  });
});
