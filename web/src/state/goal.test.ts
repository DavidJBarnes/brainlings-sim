import { describe, expect, it } from 'vitest';
import type { Condition, Goal } from '../sim/types';
import { DEFAULT_GOAL, cycleDoor, describeCondition, goalIcons, joinWithNext, removeCondition } from './goal';

const on = (colour: Condition['colour'], symbol: Condition['symbol']): Condition => ({
  type: 'ball_on_pad',
  colour,
  symbol,
});
const escape: Goal = {
  rules: [
    { when: [on('red', 'star')], then: { type: 'open_door', door: 7 } },
    { when: [on('blue', 'moon'), on('green', 'sun')], then: { type: 'complete' } },
  ],
};

describe('goal words', () => {
  it('describes conditions and whole goals', () => {
    expect(describeCondition(on('blue', 'moon'))).toBe('🔵 Blue ball on the 🌙 Moon home');
    expect(describeCondition(on('purple' as never, 'cloud' as never))).toBe(
      '⚪ purple ball on the ⬜ cloud home',
    );
    expect(goalIcons(DEFAULT_GOAL)).toBe('🔴→⭐ 🏆');
    expect(goalIcons(escape)).toBe('🔴→⭐ 🚪 · 🔵→🌙 + 🟢→☀️ 🏆');
  });
});

describe('goal edits', () => {
  it('removes conditions, dropping empty rules and keeping the last rule a win', () => {
    expect(removeCondition(escape, 1, 0)?.rules[1]?.when).toEqual([on('green', 'sun')]);
    // Removing the whole last rule makes the door step the win.
    const fewer = removeCondition(escape, 1, 0) ?? escape;
    const shorter = removeCondition(fewer, 1, 0) ?? escape;
    expect(shorter).toEqual({ rules: [{ when: [on('red', 'star')], then: { type: 'complete' } }] });
    expect(removeCondition(shorter, 0, 0)).toBeNull();
  });

  it('cycles the door a step opens', () => {
    expect(cycleDoor(escape, 0, [3, 7, 9]).rules[0]?.then).toEqual({ type: 'open_door', door: 9 });
    expect(cycleDoor(escape, 0, [3, 7]).rules[0]?.then).toEqual({ type: 'open_door', door: 3 });
    expect(cycleDoor(escape, 0, [])).toEqual(escape);
    expect(cycleDoor(escape, 1, [3, 7])).toEqual(escape); // the win has no door
  });

  it('joins a step with the next when there is no door between them', () => {
    const joined = joinWithNext(escape, 0);
    expect(joined.rules).toEqual([
      { when: [on('red', 'star'), on('blue', 'moon'), on('green', 'sun')], then: { type: 'complete' } },
    ]);
    // Repeats merge, and a rule holds at most three conditions.
    const four: Goal = {
      rules: [
        { when: [on('red', 'star'), on('blue', 'moon')], then: { type: 'open_door', door: 1 } },
        { when: [on('blue', 'moon'), on('green', 'sun'), on('yellow', 'heart')], then: { type: 'complete' } },
      ],
    };
    expect(joinWithNext(four, 0).rules[0]?.when).toEqual([
      on('red', 'star'),
      on('blue', 'moon'),
      on('green', 'sun'),
    ]);
    expect(joinWithNext(escape, 1)).toBe(escape);
  });
});
