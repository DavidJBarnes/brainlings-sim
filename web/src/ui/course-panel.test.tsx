import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { CoursePanel } from './CoursePanel';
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
