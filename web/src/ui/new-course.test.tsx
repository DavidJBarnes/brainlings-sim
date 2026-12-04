import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { BLANK_COURSE } from '../state/game';
import { courseKey } from '../state/goal';
import { STARTERS } from '../storage/courses';
import { ActionBar } from './ActionBar';
import { CoursePanel } from './CoursePanel';
import { NewCourseDialog } from './NewCourse';

describe('Course identity', () => {
  it("ignores where characters stand and how the JSON is spelled, and can't read junk", () => {
    const moved = JSON.stringify({
      ...JSON.parse(BLANK_COURSE),
      brainling: { x: 3, z: 4, heading: 1, holding: null, last_action: 'wait' },
    });
    expect(courseKey(moved)).toBe(courseKey(BLANK_COURSE));
    expect(courseKey(STARTERS[0]?.layout ?? '')).not.toBe(courseKey(BLANK_COURSE));
    expect(courseKey('{')).toBeNull();
  });
});

describe('New course', () => {
  it('starts at once when nothing would be lost, from Build or the Courses panel', async () => {
    const h = await makeHandle();
    h.game.loadCourse(STARTERS[1]?.id ?? '');
    expect(h.game.arenaSaved()).toBe(true); // a starter, as loaded
    h.store.setState({ tryLimit: 300 });
    render(withGame(h, <ActionBar />));
    fireEvent.click(screen.getByRole('button', { name: 'New course' }));
    const s = h.store.getState();
    expect([s.world.objects.length, s.world.goal, s.tryLimit, s.mode, s.newCourseOpen]).toEqual([
      0,
      undefined,
      600,
      'build',
      false,
    ]);
    expect(h.log.all().some((e) => e.type === 'course_new')).toBe(true);
    expect(h.game.arenaSaved()).toBe(true); // blank
    // From the Courses panel too.
    h.game.loadCourse(STARTERS[0]?.id ?? '');
    act(() => {
      h.store.setState({ coursesOpen: true });
    });
    render(withGame(h, <CoursePanel />));
    fireEvent.click(screen.getByRole('button', { name: '🆕 New course (an empty field)' }));
    expect(h.store.getState().world.objects).toHaveLength(0);
    expect(h.store.getState().coursesOpen).toBe(false);
  });

  it('asks first when the course is not saved: keep building, save it, or drop it', async () => {
    const h = await makeHandle();
    h.game.loadCourse(STARTERS[0]?.id ?? '');
    act(() => {
      h.store.setState({ palette: 'wall' });
      h.game.tapCell(2, 2);
    });
    expect(h.game.arenaSaved()).toBe(false);
    render(withGame(h, <NewCourseDialog />));
    act(() => {
      h.game.askNewCourse();
    });
    expect(screen.getByRole('dialog', { name: 'Start a new course?' })).toBeTruthy();
    const objects = h.store.getState().world.objects.length;
    fireEvent.click(screen.getByRole('button', { name: 'Keep building' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h.store.getState().world.objects).toHaveLength(objects);
    // Save it first: it goes to the library, then the field is cleared.
    act(() => {
      h.game.askNewCourse();
    });
    expect(screen.getByRole('button', { name: '💾 Save' })).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Name for this course'), { target: { value: 'My maze' } });
    fireEvent.click(screen.getByRole('button', { name: '💾 Save' }));
    expect(h.store.getState().courses.map((c) => c.name)).toEqual(['My maze']);
    expect(h.store.getState().world.objects).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    // Saved courses count as saved; a changed one doesn't, and can be dropped.
    h.game.loadCourse(h.store.getState().courses[0]?.id ?? '');
    expect(h.game.arenaSaved()).toBe(true);
    act(() => {
      h.game.tapCell(3, 3);
      h.game.askNewCourse();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start new without saving' }));
    expect(h.store.getState().world.objects).toHaveLength(0);
    expect(h.store.getState().courses).toHaveLength(1);
  });
});
