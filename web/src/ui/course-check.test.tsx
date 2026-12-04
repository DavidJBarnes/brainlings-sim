import ReactThreeTestRenderer from '@react-three/test-renderer';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CheckPath } from '../scene/CheckPath';
import { makeHandle, withGame } from '../test/harness';
import { roomCourse, roomGoal } from '../test/rooms';
import { CourseCheck, GoalReview } from './Goal';

describe('Course check in Build', () => {
  it('says when a goal can work, and lists what to check (with the way around shown)', async () => {
    const h = await makeHandle();
    render(withGame(h, <CourseCheck />));
    // The default goal: nothing to say (the goal chip already says it's the default).
    expect(screen.queryByText(/check|can work/)).toBeNull();
    act(() => {
      h.store.setState({ world: roomCourse(false) });
    });
    expect(screen.getByText('✅ This goal can work')).toBeTruthy();
    act(() => {
      h.store.setState({ world: roomCourse(true) });
    });
    const chip = screen.getByRole('button', { name: '⚠️ 1 thing to check' });
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(chip);
    expect(screen.getByRole('list', { name: 'Things to check' }).textContent).toContain(
      'Is there a gap in the wall?',
    );
    const scene = await ReactThreeTestRenderer.create(withGame(h, <CheckPath />));
    expect(scene.scene.findByProps({ name: 'check-path' }).children.length).toBeGreaterThan(10);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(h.store.getState().checkOpen).toBe(false);
    // Two warnings read as a count; nothing in Teach.
    const world = roomCourse(true);
    act(() => {
      h.store.setState({
        world: {
          ...world,
          objects: [
            ...world.objects,
            {
              id: 199,
              kind: 'home_pad' as const,
              x: 1.5,
              z: 1.5,
              colour: 'red' as const,
              symbol: 'star' as const,
              open: false,
            },
          ],
        },
      });
    });
    expect(screen.getByRole('button', { name: '⚠️ 2 things to check' })).toBeTruthy();
    act(() => {
      h.store.setState({ mode: 'teach' });
    });
    expect(screen.queryByRole('button', { name: /things to check/ })).toBeNull();
  });

  it('shows the same warnings, and the way around, when reviewing a demonstrated goal', async () => {
    const h = await makeHandle();
    act(() => {
      h.store.setState({ world: { ...roomCourse(true), goal: undefined } });
    });
    render(withGame(h, <GoalReview />));
    const scene = await ReactThreeTestRenderer.create(withGame(h, <CheckPath />));
    expect(scene.scene.findByProps({ name: 'check-path' }).children).toHaveLength(0);
    act(() => {
      h.store.setState({ goalReview: { goal: roomGoal } });
    });
    expect(screen.getByRole('list', { name: 'Things to check' }).textContent).toContain(
      "doesn't lock anything in",
    );
    await ReactThreeTestRenderer.act(() => Promise.resolve());
    expect(scene.scene.findByProps({ name: 'check-path' }).children.length).toBeGreaterThan(10);
  });
});
