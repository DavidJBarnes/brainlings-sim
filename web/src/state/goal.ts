import {
  parseWorld,
  type Colour,
  type Condition,
  type Goal,
  type PadSymbol,
  type Rule,
  type World,
} from '../sim/types';

/** Ball colours with their icon and name, in palette order. */
export const COLOURS: { colour: Colour; icon: string; label: string }[] = [
  { colour: 'red', icon: '🔴', label: 'Red' },
  { colour: 'blue', icon: '🔵', label: 'Blue' },
  { colour: 'green', icon: '🟢', label: 'Green' },
  { colour: 'yellow', icon: '🟡', label: 'Yellow' },
];

/** Home-pad symbols with their icon and name, in palette order. */
export const SYMBOLS: { symbol: PadSymbol; icon: string; label: string }[] = [
  { symbol: 'star', icon: '⭐', label: 'Star' },
  { symbol: 'moon', icon: '🌙', label: 'Moon' },
  { symbol: 'heart', icon: '💗', label: 'Heart' },
  { symbol: 'sun', icon: '☀️', label: 'Sun' },
];

/** Most conditions a rule may hold (the sim's MAX_CONDITIONS). */
export const MAX_CONDITIONS = 3;

/** The default goal of a course without one: a red ball on the star home. */
export const DEFAULT_GOAL: Goal = {
  rules: [{ when: [{ type: 'ball_on_pad', colour: 'red', symbol: 'star' }], then: { type: 'complete' } }],
};

export const colourOf = (c: Colour) => COLOURS.find((x) => x.colour === c) ?? { icon: '⚪', label: c };
export const symbolOf = (s: PadSymbol) => SYMBOLS.find((x) => x.symbol === s) ?? { icon: '⬜', label: s };

/** "🔵 Blue ball on the 🌙 Moon home". */
export function describeCondition(c: Condition): string {
  const ball = colourOf(c.colour);
  const pad = symbolOf(c.symbol);
  return `${ball.icon} ${ball.label} ball on the ${pad.icon} ${pad.label} home`;
}

/** Compact icons for a goal, e.g. "🔴→⭐ 🚪 · 🔵→🌙 🏆". */
export function goalIcons(goal: Goal): string {
  return goal.rules
    .map((r) => {
      const when = r.when.map((c) => `${colourOf(c.colour).icon}→${symbolOf(c.symbol).icon}`).join(' + ');
      return `${when} ${r.then.type === 'complete' ? '🏆' : '🚪'}`;
    })
    .join(' · ');
}

/** The course's goal, or the default when none was set. */
export function courseGoal(world: World): Goal {
  return world.goal ?? DEFAULT_GOAL;
}

/** What makes a course the course: its objects and goal (not where the characters stand, nor
 *  how the JSON is spelled). `null` when the layout can't be read. */
export function courseKey(layout: string): string | null {
  try {
    const w = parseWorld(layout);
    const objects = w.objects.map((o) => [o.kind, o.x, o.z, o.colour, o.symbol].join(':')).sort();
    return JSON.stringify({ objects, goal: w.goal?.rules ?? null });
  } catch {
    return null;
  }
}

/** True when the course has a ball and a home pad for every condition of its goal. */
export function goalPossible(world: World): boolean {
  return courseGoal(world).rules.every((r) =>
    r.when.every(
      (c) =>
        world.objects.some((o) => o.kind === 'ball' && o.colour === c.colour) &&
        world.objects.some((o) => o.kind === 'home_pad' && o.symbol === c.symbol),
    ),
  );
}

/** The last rule always completes the course. */
function finish(rules: Rule[]): Goal | null {
  if (rules.length === 0) return null;
  const last = rules.length - 1;
  return { rules: rules.map((r, i) => (i === last ? { ...r, then: { type: 'complete' as const } } : r)) };
}

/** Removes one condition; a rule left empty goes too. `null` when nothing is left. */
export function removeCondition(goal: Goal, rule: number, condition: number): Goal | null {
  const rules = goal.rules
    .map((r, i) => (i === rule ? { ...r, when: r.when.filter((_, j) => j !== condition) } : r))
    .filter((r) => r.when.length > 0);
  return finish(rules);
}

/** Points a door-opening rule at the next door in `doors` (cycling). */
export function cycleDoor(goal: Goal, rule: number, doors: number[]): Goal {
  return {
    rules: goal.rules.map((r, i) => {
      if (i !== rule || r.then.type !== 'open_door' || doors.length === 0) return r;
      const at = doors.indexOf(r.then.door);
      return {
        ...r,
        then: { type: 'open_door' as const, door: doors[(at + 1) % doors.length] ?? r.then.door },
      };
    }),
  };
}

/** Drops the door between a rule and the next: their conditions become one rule. */
export function joinWithNext(goal: Goal, rule: number): Goal {
  const next = goal.rules[rule + 1];
  const here = goal.rules[rule];
  if (!here || !next) return goal;
  const when = [...here.when, ...next.when.filter((c) => !here.when.some((h) => same(h, c)))];
  const merged = { when: when.slice(0, MAX_CONDITIONS), then: next.then };
  return { rules: [...goal.rules.slice(0, rule), merged, ...goal.rules.slice(rule + 2)] };
}

function same(a: Condition, b: Condition): boolean {
  return a.colour === b.colour && a.symbol === b.symbol;
}
