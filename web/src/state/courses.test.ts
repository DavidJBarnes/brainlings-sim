import { describe, expect, it } from 'vitest';
import { makeHandle, seedGoal } from '../test/harness';
import { parseWorld } from '../sim/types';
import { STARTERS } from '../storage/courses';
import { goalPossible } from './goal';

describe('Course library', () => {
  it('starter courses load, and their goals can be met', async () => {
    const h = await makeHandle();
    for (const starter of STARTERS) {
      expect(h.game.loadCourse(starter.id)).toBe(true);
      expect(goalPossible(h.store.getState().world)).toBe(true);
    }
    const escape = h.store.getState().world;
    expect(escape.goal?.rules).toHaveLength(2);
    expect(escape.objects.filter((o) => o.kind === 'door')).toHaveLength(1);
    expect(
      h.log
        .all()
        .filter((e) => e.type === 'course_load')
        .map((e) => e.data),
    ).toEqual([
      { name: 'Fetch', starter: true },
      { name: 'Escape room', starter: true },
    ]);
  });

  it('saves, replaces by name, renames, loads and deletes courses, which persist', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const built = h.store.getState().layout;
    h.game.saveCourse('   ');
    expect(h.store.getState().courses).toEqual([]);
    h.game.saveCourse('  My maze  ');
    const [maze] = h.store.getState().courses;
    expect(maze).toMatchObject({ name: 'My maze', layout: built });
    // Same name again: replaced, keeping its id.
    h.store.setState({ palette: 'wall' });
    h.game.tapCell(8, 8);
    h.game.saveCourse('My maze');
    expect(h.store.getState().courses).toHaveLength(1);
    expect(h.store.getState().courses[0]?.id).toBe(maze?.id);
    expect(h.store.getState().courses[0]?.layout).not.toBe(built);
    h.game.saveCourse('A'.repeat(40));
    expect(h.store.getState().courses[1]?.name).toHaveLength(24);
    // Rename (ignoring blanks and unknown ids).
    const id = maze?.id ?? '';
    h.game.renameCourse(id, 'Big maze');
    h.game.renameCourse(id, ' ');
    h.game.renameCourse('nope', 'x');
    expect(h.store.getState().courses[0]?.name).toBe('Big maze');
    // Loading switches to Build and makes it the current course.
    h.game.setMode('teach');
    h.game.loadCourse(STARTERS[0]?.id ?? '');
    expect(h.game.loadCourse(id)).toBe(true);
    expect(h.store.getState().mode).toBe('build');
    expect(parseWorld(h.store.getState().layout).objects.some((o) => o.kind === 'wall')).toBe(true);
    expect(h.game.loadCourse('nope')).toBe(false);
    // Saved courses are in the account.
    await h.saved();
    const again = await makeHandle({ play: h.env.play });
    expect(again.store.getState().courses.map((c) => c.name)).toEqual(['Big maze', 'A'.repeat(24)]);
    // Delete (ignoring unknown ids).
    h.game.deleteCourse('nope');
    h.game.deleteCourse(id);
    expect(h.store.getState().courses).toHaveLength(1);
    const types = h.log.all().map((e) => e.type);
    expect(types.filter((t) => t === 'course_save')).toHaveLength(3);
    expect(types).toEqual(expect.arrayContaining(['course_rename', 'course_delete']));
  });

  it('refuses a saved course the simulation cannot load', async () => {
    const h = await makeHandle();
    h.store.setState({ courses: [{ id: 'bad', name: 'Broken', layout: '{', savedAt: '' }] });
    expect(h.game.loadCourse('bad')).toBe(false);
  });
});

describe('Course time limit', () => {
  it('is set in Build in 15 s steps between 15 s and 5 minutes, and is saved and restored with a course', async () => {
    const h = await makeHandle();
    expect(h.store.getState().tryLimit).toBe(600);
    h.game.changeTryTime(30);
    expect(h.store.getState().tryLimit).toBe(900);
    h.game.changeTryTime(-1000);
    expect(h.store.getState().tryLimit).toBe(150);
    h.game.changeTryTime(-15); // already the shortest: nothing logged
    h.game.changeTryTime(1000);
    expect(h.store.getState().tryLimit).toBe(3000);
    expect(
      h.log
        .all()
        .filter((e) => e.type === 'course_time')
        .map((e) => e.data),
    ).toEqual([{ seconds: 90 }, { seconds: 15 }, { seconds: 300 }]);
    // Saved with the course, restored when it loads; starters are 60 s.
    h.game.changeTryTime(-210);
    h.game.saveCourse('Quick');
    const quick = h.store.getState().courses.find((c) => c.name === 'Quick');
    expect(quick?.tryTicks).toBe(900);
    h.game.loadCourse(STARTERS[0]?.id ?? '');
    expect(h.store.getState().tryLimit).toBe(600);
    h.game.loadCourse(quick?.id ?? '');
    expect(h.store.getState().tryLimit).toBe(900);
    // And it goes to the account with the course.
    await h.saved();
    expect([...h.env.play.courses.values()].find((c) => c.name === 'Quick')?.tryTicks).toBe(900);
  });
});
