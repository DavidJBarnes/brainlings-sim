import { z } from 'zod';

/** Longest course name. */
export const MAX_COURSE_NAME = 24;

/** A course the kid saved: its layout and goal, as the sim's world JSON. */
export const CourseSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(MAX_COURSE_NAME),
  layout: z.string(),
  savedAt: z.string(),
  /** Who in the family made it (courses from the account; #146). */
  by: z.string().optional(),
  /** False when another kid in the family made it: only the maker can rename or delete a course. */
  mine: z.boolean().optional(),
  /** Its Try time limit in ticks (10 per second); 60 s when not set. */
  tryTicks: z.number().int().positive().optional(),
  /** The IQ a Brainling usually needs to complete it (#189); unknown until estimated. */
  suggestedIq: z.number().int().nonnegative().optional(),
  /** Even the strongest reference Brainling couldn't: "IQ {suggestedIq}+". */
  suggestedPlus: z.boolean().optional(),
});
/** A saved course. */
export type Course = z.infer<typeof CourseSchema>;

/** Built-in courses, always in the library (they can be loaded, not changed). */
export const STARTERS: Course[] = [
  {
    id: 'starter-fetch',
    name: 'Fetch',
    savedAt: '',
    layout:
      '{"objects": [{"id": 1, "kind": "ball", "x": 14.5, "z": 6.5}, {"id": 2, "kind": "home_pad", "x": 5.5, "z": 14.5}, {"id": 3, "kind": "wall", "x": 10.5, "z": 12.5}, {"id": 4, "kind": "wall", "x": 11.5, "z": 12.5}, {"id": 5, "kind": "wall", "x": 9.5, "z": 12.5}], "brainling": {"x": 10.0, "z": 10.0, "heading": 0.0, "holding": null, "last_action": "wait"}, "avatar": {"x": 3.0, "z": 17.0, "heading": 0.0}, "next_id": 6}',
  },
  {
    id: 'starter-escape',
    name: 'Escape room',
    savedAt: '',
    layout:
      '{"objects": [{"id": 1, "kind": "wall", "x": 1.5, "z": 1.5}, {"id": 2, "kind": "wall", "x": 1.5, "z": 7.5}, {"id": 3, "kind": "wall", "x": 7.5, "z": 1.5}, {"id": 4, "kind": "wall", "x": 2.5, "z": 1.5}, {"id": 5, "kind": "wall", "x": 2.5, "z": 7.5}, {"id": 6, "kind": "wall", "x": 1.5, "z": 2.5}, {"id": 7, "kind": "wall", "x": 7.5, "z": 2.5}, {"id": 8, "kind": "wall", "x": 3.5, "z": 1.5}, {"id": 9, "kind": "wall", "x": 3.5, "z": 7.5}, {"id": 10, "kind": "wall", "x": 1.5, "z": 3.5}, {"id": 11, "kind": "wall", "x": 7.5, "z": 3.5}, {"id": 12, "kind": "wall", "x": 4.5, "z": 1.5}, {"id": 13, "kind": "wall", "x": 4.5, "z": 7.5}, {"id": 14, "kind": "wall", "x": 1.5, "z": 4.5}, {"id": 15, "kind": "wall", "x": 5.5, "z": 1.5}, {"id": 16, "kind": "wall", "x": 5.5, "z": 7.5}, {"id": 17, "kind": "wall", "x": 1.5, "z": 5.5}, {"id": 18, "kind": "wall", "x": 7.5, "z": 5.5}, {"id": 19, "kind": "wall", "x": 6.5, "z": 1.5}, {"id": 20, "kind": "wall", "x": 6.5, "z": 7.5}, {"id": 21, "kind": "wall", "x": 1.5, "z": 6.5}, {"id": 22, "kind": "wall", "x": 7.5, "z": 6.5}, {"id": 23, "kind": "wall", "x": 7.5, "z": 7.5}, {"id": 24, "kind": "door", "x": 7.5, "z": 4.5}, {"id": 25, "kind": "home_pad", "x": 3.5, "z": 3.5}, {"id": 26, "kind": "ball", "x": 5.5, "z": 5.5}, {"id": 27, "kind": "home_pad", "x": 15.5, "z": 15.5, "symbol": "moon"}, {"id": 28, "kind": "ball", "x": 12.5, "z": 9.5, "colour": "blue"}], "brainling": {"x": 4.5, "z": 5.0, "heading": 0.0, "holding": null, "last_action": "wait"}, "avatar": {"x": 3.0, "z": 17.0, "heading": 0.0}, "next_id": 29, "goal": {"rules": [{"when": [{"type": "ball_on_pad", "colour": "red", "symbol": "star"}], "then": {"type": "open_door", "door": 24}}, {"when": [{"type": "ball_on_pad", "colour": "blue", "symbol": "moon"}], "then": {"type": "complete"}}]}}',
  },
];
