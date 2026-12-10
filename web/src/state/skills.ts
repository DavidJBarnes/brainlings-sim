import { STEADY_TESTS } from '../storage/brainlingFile';

/** Courses per IQ level (sim/src/iq.rs). */
const COURSES = 6;

/** The skills the IQ test measures, one per level (#217), with a hint for teaching each. */
export const SKILLS = [
  { pic: '🟩', name: 'Open field', hint: 'fetch the ball on an open field' },
  { pic: '🧱', name: 'Walls', hint: 'walk around a wall or two' },
  { pic: '👻', name: 'Traps', hint: 'steer clear of the spooky blocks' },
  { pic: '🎨', name: 'Colours', hint: 'take the right colour ball to the right pad' },
  { pic: '🚪', name: 'Doors', hint: 'open a door, then finish behind it' },
  { pic: '📦', name: 'Boxes', hint: 'find the way out of a box' },
  // Learned by exploring, not by being shown the way (#218, #223).
  {
    pic: '🔀',
    name: 'Forks',
    hint: 'explore: try one way, and if it is a dead end, come back and try the other',
  },
  // Learned from a steady habit, not from the shortest way (#230, #232).
  { pic: '🔁', name: 'Loops', hint: 'always go round the same way until the way out shows up' },
] as const;

/** 0-3 stars for each skill: the average courses completed at its level over the latest tests
 *  (steady, like the IQ). Levels a test didn't have (older tests) don't count against it. */
export function skillStars(levelsRecent: number[][]): number[] {
  const recent = levelsRecent.slice(-STEADY_TESTS);
  return SKILLS.map((_, level) => {
    const seen = recent.map((t) => t[level]).filter((v): v is number => v !== undefined);
    const avg = seen.length > 0 ? seen.reduce((a, b) => a + b, 0) / seen.length : 0;
    // 6 courses a level: 5-6 ⭐⭐⭐, 3-4 ⭐⭐, 1-2 ⭐, none ☆.
    return Math.max(0, Math.min(3, Math.ceil((avg / COURSES) * 3 - 1e-9)));
  });
}

/** The skill to teach next: the one with fewest stars (the easier one on a tie), or none when all
 *  have three. */
export function weakestSkill(stars: number[]): number | null {
  let best: number | null = null;
  stars.forEach((s, i) => {
    if (s < 3 && (best === null || s < (stars[best] ?? 3))) best = i;
  });
  return best;
}
