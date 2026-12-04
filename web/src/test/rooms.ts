import type { Goal, World } from '../sim/types';

/** A walled room (x 4..12, z 13..18) with door 6 in its top wall, a red ball and star home inside,
 *  a green ball and moon home outside; `gap` leaves one cell of its left wall open. */
export function roomCourse(gap: boolean): World {
  const objects: World['objects'] = [];
  let id = 100;
  const wall = (x: number, z: number) => {
    objects.push({
      id: ++id,
      kind: 'wall',
      x: x + 0.5,
      z: z + 0.5,
      colour: 'red',
      symbol: 'star',
      open: false,
    });
  };
  for (let x = 3; x <= 13; x++) {
    if (x !== 8) wall(x, 12);
    wall(x, 19);
  }
  for (let z = 13; z <= 18; z++) {
    if (!(gap && z === 16)) wall(3, z);
    wall(13, z);
  }
  const at = (v: number) => v + 0.5;
  objects.push(
    { id: 6, kind: 'door', x: at(8), z: at(12), colour: 'red', symbol: 'star', open: false },
    { id: 1, kind: 'ball', x: at(6), z: at(15), colour: 'red', symbol: 'star', open: false },
    { id: 2, kind: 'home_pad', x: at(5), z: at(14), colour: 'red', symbol: 'star', open: false },
    { id: 3, kind: 'ball', x: at(12), z: at(5), colour: 'green', symbol: 'star', open: false },
    { id: 4, kind: 'home_pad', x: at(16), z: at(5), colour: 'red', symbol: 'moon', open: false },
  );
  return {
    objects,
    brainling: { x: 9.5, z: 16.5, heading: 0, holding: null, last_action: 'wait' },
    avatar: { x: 1, z: 1, heading: 0 },
    next_id: 200,
    goal: roomGoal,
    progress: 0,
  } as unknown as World;
}

export const roomGoal: Goal = {
  rules: [
    { when: [{ type: 'ball_on_pad', colour: 'red', symbol: 'star' }], then: { type: 'open_door', door: 6 } },
    { when: [{ type: 'ball_on_pad', colour: 'green', symbol: 'moon' }], then: { type: 'complete' } },
  ],
};
