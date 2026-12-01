import { describe, expect, it } from 'vitest';
import { frameFromWorld, type Frame } from '../sim/types';
import { argmax, fromThree, gazeAngle, lerpAngle, lerpPose, moved, toThree } from './coords';

const frame = (
  x: number,
  z: number,
  heading = 0,
  saliency: number[] = new Array<number>(16).fill(0),
): Frame => ({
  ...frameFromWorld({
    objects: [],
    brainling: { x, z, heading, holding: null, last_action: 'wait' },
    avatar: { x: 1, z: 1, heading: 0 },
    next_id: 1,
    progress: 0,
  }),
  saliency,
});

describe('coords', () => {
  it('maps between sim and three space', () => {
    expect(toThree(0, 0)).toEqual([-10, 10]);
    expect(fromThree(...toThree(3, 7))).toEqual([3, 7]);
  });

  it('interpolates along the short arc', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(-3, 3, 0.5)).toBeCloseTo(-Math.PI, 1);
    expect(lerpAngle(0, 1, 0.5)).toBeCloseTo(0.5);
    expect(lerpPose({ x: 0, z: 0, heading: 0 }, { x: 2, z: 4, heading: 1 }, 0.5)).toEqual({
      x: 1,
      z: 2,
      heading: 0.5,
    });
  });

  it('detects movement and picks gaze targets', () => {
    const a = frame(5, 5);
    const b = frame(6, 5);
    expect(moved(a, b)).toBe(true);
    expect(moved(a, a)).toBe(false);
    expect(argmax([0.1, 0.9, 0.3])).toBe(1);
    const sal = new Array<number>(16).fill(0);
    sal[4] = 1;
    expect(gazeAngle(frame(5, 5, 0, sal), 'try', a)).toBeCloseTo(Math.PI / 2);
    expect(gazeAngle(frame(5, 6, 0), 'teach', a)).toBeCloseTo(Math.PI / 2);
    expect(gazeAngle(a, 'try', a)).toBe(0);
  });
});
