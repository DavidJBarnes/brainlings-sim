import { z } from 'zod';
import type { FetchLike } from '../account/api';
import type { Course } from '../storage/courses';
import { DEFAULT_LOOK, LookSchema, type Slot } from '../storage/brainlingFile';

/** Why a save or load failed: no connection (try again), signed out, or refused as invalid. */
export type PlayFailure = 'offline' | 'signed-out' | 'refused';

/** A result: the value, or why it failed. */
export type PlayResult<T> = { ok: true; value: T } | { ok: false; why: PlayFailure };

/** Settings the kid's account keeps, and which Brainling is active. */
export interface PlaySettings {
  muted: boolean;
  glow: boolean;
  pads: boolean;
  /** Server id of the active Brainling. */
  activeBrainling: string | null;
}

/** A course as stored: name, world JSON and Try time limit. */
export interface CourseData {
  name: string;
  layout: string;
  tryTicks: number;
}

/** Everything a kid has, as loaded when they start playing. */
export interface Loaded {
  /** Their Brainlings, oldest first, with server ids. */
  brainlings: { id: string; slot: Slot }[];
  /** Their course library (ids are server ids). */
  courses: Course[];
  settings: PlaySettings;
  /** The course on the arena, if one was saved. */
  current: { layout: string; tryTicks: number } | null;
}

/** Changes to a Brainling's details or brain. */
export type BrainlingChange = Partial<
  Pick<Slot, 'name' | 'color' | 'brain' | 'stars' | 'teaches' | 'practiced' | 'look'>
>;

/** Where a kid's things are kept: the server in the app, memory in tests. */
export interface PlayBackend {
  load(): Promise<PlayResult<Loaded>>;
  /** The family's course library as it is on the server now (#178). */
  listCourses(): Promise<PlayResult<Course[]>>;
  createBrainling(slot: Slot): Promise<PlayResult<string>>;
  changeBrainling(id: string, change: BrainlingChange): Promise<PlayResult<null>>;
  /** Appends lessons (dataset base64), or replaces them all. */
  writeLessons(id: string, lessons: string, replace: boolean): Promise<PlayResult<null>>;
  deleteBrainling(id: string): Promise<PlayResult<null>>;
  createCourse(course: CourseData): Promise<PlayResult<string>>;
  updateCourse(id: string, course: CourseData): Promise<PlayResult<null>>;
  deleteCourse(id: string): Promise<PlayResult<null>>;
  putSettings(settings: PlaySettings): Promise<PlayResult<null>>;
  putCurrentCourse(course: CourseData): Promise<PlayResult<null>>;
}

const Id = z.object({ id: z.string() });
const BrainlingJson = z.object({
  id: z.string(),
  name: z.string(),
  colour: z.string(),
  brain: z.string(),
  lessons: z.string(),
  stars: z.number(),
  teaches: z.number(),
  practiced: z.number(),
  /** Its steady IQ, tested by the server (#187, #198); null before its first test. */
  iq: z.number().nullable().optional(),
  /** Its IQ tests, oldest first. */
  iq_history: z.array(z.object({ iq: z.number(), levels: z.array(z.number()).optional() })).optional(),
  /** Its look (#206). */
  body: z.string().optional(),
  eyes: z.string().optional(),
  hat: z.string().optional(),
});
const CourseListJson = z.object({
  id: z.string(),
  by: z.string(),
  mine: z.boolean(),
  suggested_iq: z.number().nullable().optional(),
  suggested_plus: z.boolean().optional(),
});
const CourseJson = z.object({ id: z.string(), name: z.string(), try_ticks: z.number(), world: z.string() });
const CurrentJson = z.object({
  settings: z.object({
    muted: z.boolean(),
    glow: z.boolean(),
    pads: z.boolean(),
    active_brainling: z.string().nullable(),
  }),
  course: CourseJson.nullable(),
});

const ok = <T>(value: T): PlayResult<T> => ({ ok: true, value });
const fail = <T>(why: PlayFailure): PlayResult<T> => ({ ok: false, why });

function failure(status: number): PlayFailure {
  if (status === 401) return 'signed-out';
  if (status === 400 || status === 404 || status === 413 || status === 422) return 'refused';
  return 'offline';
}

function courseBody(c: CourseData) {
  return { name: c.name, try_ticks: c.tryTicks, world: c.layout };
}

/** The server's play API (`/api/brainlings`, `/api/courses`, `/api/current`), for the kid playing. */
/** A Brainling's latest raw IQ tests (#198): from its history, or just its IQ without one. */
function recentIq(iq: number, history: { iq: number }[] = []): number[] {
  return (history.length > 0 ? history.map((t) => t.iq) : [iq]).slice(-3);
}

/** A loaded Brainling's IQ: the steady IQ and its latest raw tests and skills (none before its
 *  first test). */
function iqParts(
  iq: number | null | undefined,
  history: { iq: number; levels?: number[] }[] = [],
): Partial<Slot> {
  if (iq == null) return {};
  return { iq, iqRecent: recentIq(iq, history), levelsRecent: history.slice(-3).map((t) => t.levels ?? []) };
}

export class PlayApi implements PlayBackend {
  constructor(private readonly fetcher: FetchLike) {}

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    schema?: z.ZodType<T>,
  ): Promise<PlayResult<T>> {
    let r: Response;
    try {
      r = await this.fetcher(`/api${path}`, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      return fail('offline');
    }
    if (!r.ok) return fail(failure(r.status));
    if (!schema) return ok(null as T);
    try {
      return ok(schema.parse(await r.json()));
    } catch {
      return fail('offline');
    }
  }

  async load(): Promise<PlayResult<Loaded>> {
    const list = await this.call('GET', '/brainlings', undefined, z.array(Id));
    if (!list.ok) return list;
    const brainlings: Loaded['brainlings'] = [];
    for (const { id } of list.value) {
      const b = await this.call('GET', `/brainlings/${id}`, undefined, BrainlingJson);
      if (!b.ok) return b;
      const v = b.value;
      brainlings.push({
        id,
        slot: {
          name: v.name,
          color: v.colour,
          brain: v.brain,
          dataset: v.lessons,
          createdAt: '',
          stars: v.stars,
          teaches: v.teaches,
          practiced: v.practiced,
          look: LookSchema.parse({ body: v.body, eyes: v.eyes, hat: v.hat }),
          ...iqParts(v.iq, v.iq_history),
        },
      });
    }
    const courses = await this.listCourses();
    if (!courses.ok) return courses;
    const current = await this.call('GET', '/current', undefined, CurrentJson);
    if (!current.ok) return current;
    const { settings: s, course } = current.value;
    return ok({
      brainlings,
      courses: courses.value,
      settings: { muted: s.muted, glow: s.glow, pads: s.pads, activeBrainling: s.active_brainling },
      current: course ? { layout: course.world, tryTicks: course.try_ticks } : null,
    });
  }

  async listCourses(): Promise<PlayResult<Course[]>> {
    // The family's library: each course says who made it and whether it's this kid's own.
    const list = await this.call('GET', '/courses', undefined, z.array(CourseListJson));
    if (!list.ok) return list;
    const courses: Course[] = [];
    for (const { id, by, mine, suggested_iq: iq, suggested_plus: plus } of list.value) {
      const c = await this.call('GET', `/courses/${id}`, undefined, CourseJson);
      if (!c.ok) return c;
      courses.push({
        id,
        name: c.value.name,
        layout: c.value.world,
        savedAt: '',
        by,
        mine,
        tryTicks: c.value.try_ticks,
        ...(iq == null ? {} : { suggestedIq: iq, suggestedPlus: plus ?? false }),
      });
    }
    return ok(courses);
  }

  async createBrainling(slot: Slot): Promise<PlayResult<string>> {
    const r = await this.call(
      'POST',
      '/brainlings',
      {
        name: slot.name,
        colour: slot.color,
        brain: slot.brain,
        lessons: slot.dataset,
        stars: slot.stars,
        teaches: slot.teaches,
        practiced: slot.practiced,
        ...(slot.look ?? DEFAULT_LOOK),
      },
      Id,
    );
    return r.ok ? ok(r.value.id) : r;
  }

  changeBrainling(id: string, c: BrainlingChange): Promise<PlayResult<null>> {
    const { color, look, ...rest } = c;
    return this.call('PATCH', `/brainlings/${id}`, {
      ...rest,
      ...(color === undefined ? {} : { colour: color }),
      ...(look ?? {}),
    });
  }

  writeLessons(id: string, lessons: string, replace: boolean): Promise<PlayResult<null>> {
    return this.call(replace ? 'PUT' : 'POST', `/brainlings/${id}/lessons`, { lessons });
  }

  deleteBrainling(id: string): Promise<PlayResult<null>> {
    return this.call('DELETE', `/brainlings/${id}`);
  }

  async createCourse(c: CourseData): Promise<PlayResult<string>> {
    const r = await this.call('POST', '/courses', courseBody(c), Id);
    return r.ok ? ok(r.value.id) : r;
  }

  updateCourse(id: string, c: CourseData): Promise<PlayResult<null>> {
    return this.call('PUT', `/courses/${id}`, courseBody(c));
  }

  deleteCourse(id: string): Promise<PlayResult<null>> {
    return this.call('DELETE', `/courses/${id}`);
  }

  putSettings(s: PlaySettings): Promise<PlayResult<null>> {
    return this.call('PUT', '/current/settings', {
      muted: s.muted,
      glow: s.glow,
      pads: s.pads,
      active_brainling: s.activeBrainling,
    });
  }

  putCurrentCourse(c: CourseData): Promise<PlayResult<null>> {
    return this.call('PUT', '/current/course', courseBody(c));
  }
}
