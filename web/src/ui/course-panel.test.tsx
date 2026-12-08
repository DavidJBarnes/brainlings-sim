import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { CoursePanel, suggestedIqText } from './CoursePanel';
import { TopBar } from './TopBar';

describe('CoursePanel', () => {
  it('opens from the top bar, saves, renames, deletes and loads courses', async () => {
    const h = await makeHandle();
    render(withGame(h, <TopBar />));
    render(withGame(h, <CoursePanel />));
    expect(screen.queryByRole('dialog', { name: 'Courses' })).toBeNull();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Courses' }));
    });
    expect(screen.getByRole('dialog', { name: 'Courses' })).toBeTruthy();
    expect(screen.getByText(/None yet/)).toBeTruthy();
    expect(screen.getByText('⭐ Fetch')).toBeTruthy();
    expect(screen.getByText('⭐ Escape room')).toBeTruthy();
    expect(screen.getByText('🎯 🔴→⭐ 🚪 · 🔵→🌙 🏆')).toBeTruthy();
    // Save is off until there is a name.
    const save = screen.getByRole('button', { name: '💾 Save' });
    expect(save).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Course name'), { target: { value: 'Maze' } });
    act(() => {
      fireEvent.click(save);
    });
    expect(screen.getByText('Maze')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Course name').value).toBe('');
    // Rename.
    fireEvent.click(screen.getByRole('button', { name: 'Rename Maze' }));
    fireEvent.change(screen.getByLabelText('New name for Maze'), { target: { value: 'Big maze' } });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    });
    expect(screen.getByText('Big maze')).toBeTruthy();
    // Load a starter: the panel closes and the course is current.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Load Escape room' }));
    });
    expect(screen.queryByRole('dialog', { name: 'Courses' })).toBeNull();
    expect(h.store.getState().world.goal?.rules).toHaveLength(2);
    // Delete, then close with ✖ and by tapping outside.
    act(() => {
      h.store.setState({ coursesOpen: true });
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete Big maze' }));
    });
    expect(screen.queryByText('Big maze')).toBeNull();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    });
    expect(h.store.getState().coursesOpen).toBe(false);
    act(() => {
      h.store.setState({ coursesOpen: true });
    });
    fireEvent.click(screen.getByRole('dialog', { name: 'Courses' }));
    expect(h.store.getState().coursesOpen).toBe(true);
    act(() => {
      fireEvent.click(screen.getByRole('dialog', { name: 'Courses' }).parentElement as HTMLElement);
    });
    expect(h.store.getState().coursesOpen).toBe(false);
  });

  it('says when a saved course cannot be loaded or read', async () => {
    const h = await makeHandle();
    act(() => {
      h.store.setState({
        coursesOpen: true,
        courses: [{ id: 'bad', name: 'Broken', layout: '{', savedAt: '' }],
      });
    });
    render(withGame(h, <CoursePanel />));
    expect(screen.getByText('🎯')).toBeTruthy(); // no goal to show
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Load Broken' }));
    });
    expect(screen.getByText('This course can’t be loaded.')).toBeTruthy();
  });
});

describe('Family courses', () => {
  it("shows who made a sibling's course, and only lets its maker rename or delete it", async () => {
    const h = await makeHandle();
    const layout = h.store.getState().layout;
    const leos = { id: 'leo-1', name: 'Leo maze', layout, savedAt: '', by: 'Leo', mine: false };
    act(() => {
      h.store.setState({ courses: [leos], coursesOpen: true });
    });
    render(withGame(h, <CoursePanel />));
    expect(screen.getByText('by Leo')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rename Leo maze' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Leo maze' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Load Leo maze' })).toBeTruthy();
    // The game refuses too, and saving under Leo's name makes this kid's own course.
    h.game.renameCourse('leo-1', 'Mine');
    h.game.deleteCourse('leo-1');
    h.game.saveCourse('Leo maze');
    const courses = h.store.getState().courses;
    expect(courses.map((c) => [c.name, c.mine ?? true])).toEqual([
      ['Leo maze', false],
      ['Leo maze', true],
    ]);
  });
});

describe('Time control', () => {
  it('shows the course time in seconds with − and +, stopping at the limits', async () => {
    const h = await makeHandle();
    const { ActionBar } = await import('./ActionBar');
    render(withGame(h, <ActionBar />));
    expect(screen.getByRole('group', { name: 'Try time' }).textContent).toContain('⏱️ 60 s');
    fireEvent.click(screen.getByRole('button', { name: 'More time' }));
    expect(screen.getByRole('group', { name: 'Try time' }).textContent).toContain('⏱️ 75 s');
    for (let i = 0; i < 20; i++) fireEvent.click(screen.getByRole('button', { name: 'Less time' }));
    expect(screen.getByRole('button', { name: 'Less time' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('group', { name: 'Try time' }).textContent).toContain('⏱️ 15 s');
  });

  it("shows each course's suggested IQ, and a hint when the Brainling needs more training (#189)", async () => {
    const h = await makeHandle();
    const layout = h.store.getState().layout;
    const slot = h.store.getState().slots[0];
    if (!slot) throw new Error('no slot');
    h.store.setState({
      slots: [{ ...slot, iq: 50 }, null, null],
      courses: [
        { id: 'a', name: 'Easy', layout, savedAt: '', suggestedIq: 34, suggestedPlus: false },
        { id: 'b', name: 'Hard', layout, savedAt: '', suggestedIq: 73, suggestedPlus: false },
        { id: 'c', name: 'Hardest', layout, savedAt: '', suggestedIq: 102, suggestedPlus: true },
        { id: 'd', name: 'New', layout, savedAt: '' },
      ],
      coursesOpen: true,
    });
    render(withGame(h, <CoursePanel />));
    expect(screen.getByLabelText('Needs IQ 34').textContent).toBe('🧠 34');
    expect(screen.getByLabelText('Needs IQ 102+').textContent).toBe('🧠 102+');
    // Blip (IQ 50) gets a friendly hint on the two harder courses only.
    expect(screen.getAllByText(`${slot.name} might need more training for this one!`)).toHaveLength(2);
    expect(suggestedIqText({ id: 'd', name: 'New', layout, savedAt: '' })).toBeNull();
  });
});
