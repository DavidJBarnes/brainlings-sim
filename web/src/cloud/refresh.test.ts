import { describe, expect, it } from 'vitest';
import { makeHandle } from '../test/harness';

describe('Refreshing the course library (#178)', () => {
  it("brings in other devices' courses without saving them back, and keeps unsaved ones", async () => {
    const h = await makeHandle();
    // This tablet saves a course.
    h.game.saveCourse('Mine');
    await h.saved();
    const play = h.env.play;
    const mineHere = h.store.getState().courses[0];
    const mineThere = [...play.courses.keys()][0];
    if (!mineHere || !mineThere) throw new Error('not saved');
    // Meanwhile another tablet adds one, and renames this one.
    play.courses.set('c-other', { name: 'Theirs', layout: mineHere.layout, tryTicks: 300 });
    const saved = play.courses.get(mineThere);
    if (saved) play.courses.set(mineThere, { ...saved, name: 'Renamed' });
    const writes = () => play.calls.filter(([n]) => n !== 'listCourses' && n.includes('Course')).length;
    const before = writes();
    expect(await h.refreshCourses?.()).toBe(true);
    const courses = h.store.getState().courses;
    expect(courses.map((c) => c.name)).toEqual(['Renamed', 'Theirs']);
    // The same course keeps its id on this tablet; nothing was saved back.
    expect(courses[0]?.id).toBe(mineHere.id);
    await h.saved();
    expect(writes()).toBe(before);
    // Nothing new: the list is left as it is.
    expect(await h.refreshCourses?.()).toBe(true);
    expect(h.store.getState().courses).toBe(courses);

    // Another tablet deletes "Theirs"; a course made here but not yet saved stays.
    play.courses.delete('c-other');
    // The server refuses the new course: it stays on this tablet, unsaved.
    play.failWith = 'refused';
    play.failures = 1;
    h.game.saveCourse('Not yet');
    await h.saved();
    // Can't reach the server: nothing changes.
    play.failWith = 'offline';
    play.failures = 1;
    expect(await h.refreshCourses?.()).toBe(false);
    play.failWith = null;
    expect(await h.refreshCourses?.()).toBe(true);
    expect(h.store.getState().courses.map((c) => c.name)).toEqual(['Renamed', 'Not yet']);
  });
});
