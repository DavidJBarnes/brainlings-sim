import { describe, expect, it } from 'vitest';
import { makeHandle } from '../test/harness';
import { roomCourse } from '../test/rooms';
import { checkCourse, warningCells, warningText } from './courseCheck';

describe('Course check', () => {
  it('finds a leaky door and shows the way around it, and is quiet for a closed room', async () => {
    await makeHandle(); // loads the simulation
    expect(checkCourse(roomCourse(false))).toEqual([]);
    const warnings = checkCourse(roomCourse(true));
    expect(warnings.map((w) => w.kind)).toEqual(['leaky_door']);
    expect(warnings.map(warningText).join()).toContain("doesn't lock anything in");
    const cells = warningCells(warnings);
    expect(cells[0]).toEqual([9, 16]);
    expect(cells).toContainEqual([3, 16]);
    expect(warningCells([{ kind: 'shared_symbol', symbol: 'star', pads: 2 }])).toEqual([]);
  });

  it('says what is missing, unreachable or shared, in plain words', async () => {
    await makeHandle();
    const world = roomCourse(false);
    // No green ball, and the moon home walled in on every side.
    const walls = [
      [15, 5],
      [17, 5],
      [16, 4],
      [16, 6],
    ].map(([x = 0, z = 0], i) => ({
      id: 150 + i,
      kind: 'wall' as const,
      x: x + 0.5,
      z: z + 0.5,
      colour: 'red' as const,
      symbol: 'star' as const,
      open: false,
    }));
    const broken = { ...world, objects: [...world.objects.filter((o) => o.id !== 3), ...walls] };
    const texts = checkCourse(broken).map(warningText);
    expect(texts).toEqual([
      "Step 2 needs a 🟢 Green ball, but there isn't one on the course.",
      "Step 2 needs a 🌙 Moon home, but your Brainling can't get to it, even with the doors open.",
    ]);
    expect(warningText({ kind: 'shared_symbol', symbol: 'star', pads: 2 })).toBe(
      "There are 2 ⭐ Star homes, so a ball on either one counts. Give them different symbols if that's not what you want.",
    );
    // A course the simulation can't read has nothing to say.
    expect(checkCourse({ ...world, next_id: 1 })).toEqual([]);
  });
});
