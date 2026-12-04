import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountContext, type Account } from '../account/Gate';
import { makeHandle, withGame } from '../test/harness';
import { CoursePanel } from './CoursePanel';
import { NeedsGoal } from './Goal';
import { TopBar, allowedMode } from './TopBar';

const kid = (can_build: boolean, can_teach: boolean): Account => ({
  profile: { id: 'p1', name: 'Ava', colour: '#3fa7ff', can_build, can_teach },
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
