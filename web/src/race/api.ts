import { createContext, useContext } from 'react';
import { z } from 'zod';
import type { FetchLike } from '../account/api';

/** A brother or sister to race: another kid in the family. */
export interface Sibling {
  id: string;
  name: string;
  colour: string;
}

const SummarySchema = z.object({
  id: z.string(),
  /** "waiting" for an answer, or "racing" (accepted and run). */
  status: z.string(),
  /** The kid playing sent the challenge. */
  mine: z.boolean(),
  challenger: z.string(),
  challenger_colour: z.string(),
  opponent: z.string(),
  opponent_colour: z.string(),
  course: z.string(),
  starts_in_ms: z.number().nullable(),
});
/** The race a kid is in right now, at a glance. */
export type RaceSummary = z.infer<typeof SummarySchema>;

const OutcomeSchema = z.object({
  complete: z.boolean(),
  trapped: z.boolean(),
  ticks: z.number(),
  progress: z.number(),
});
/** How one Brainling's race went. */
export type Outcome = z.infer<typeof OutcomeSchema>;

const RacerSchema = z.object({
  /** 0: the challenger, 1: the challenged kid. */
  side: z.number(),
  profile: z.string(),
  name: z.string(),
  colour: z.string(),
  brainling: z.string().nullable(),
  brainling_colour: z.string().nullable(),
  /** Its look (#206), frozen with it. */
  brainling_body: z.string().nullish(),
  brainling_eyes: z.string().nullish(),
  brainling_hat: z.string().nullish(),
  /** The frozen brain (base64). */
  brain: z.string().nullable(),
  outcome: OutcomeSchema.nullable(),
});
/** One racer. */
export type Racer = z.infer<typeof RacerSchema>;

const ViewSchema = z.object({
  id: z.string(),
  status: z.string(),
  seed: z.number(),
  limit_ticks: z.number(),
  course: z.object({ name: z.string(), try_ticks: z.number(), world: z.string() }).nullable(),
  course_name: z.string(),
  racers: z.array(RacerSchema).length(2),
  /** 0 or 1: that side won; 2: a tie. */
  winner: z.number().nullable(),
  /** Milliseconds until the start, when it was sent. */
  starts_in_ms: z.number().nullable(),
});
/** Everything to play a race back, and its official result. */
export type RaceView = z.infer<typeof ViewSchema>;

const PlaceSchema = z.object({
  brainling: z.string(),
  brainling_colour: z.string(),
  kid: z.string(),
  kid_colour: z.string(),
  ticks: z.number(),
  /** The kid playing's own Brainling. */
  mine: z.boolean(),
});
/** A place on a course's family board: one Brainling's best finish. */
export type Place = z.infer<typeof PlaceSchema>;

const TrialSchema = z.object({
  course: z.object({ name: z.string(), try_ticks: z.number(), world: z.string() }),
  seed: z.number(),
  limit_ticks: z.number(),
  runner: z.object({
    name: z.string(),
    colour: z.string(),
    body: z.string(),
    eyes: z.string(),
    hat: z.string(),
  }),
  brain: z.string(),
  outcome: OutcomeSchema,
  /** The fastest finish the family has on the course. */
  family_best: z.boolean(),
  /** Each Brainling's best finish, fastest first. */
  board: z.array(PlaceSchema),
});
/** A time trial's official result (#235), with everything to play it back. */
export type Trial = z.infer<typeof TrialSchema>;

const NoticeSchema = z.object({
  id: z.string(),
  /** The course (its id on the server). */
  course: z.string(),
  course_name: z.string(),
  /** The brother or sister who beat the kid's time, and with which Brainling. */
  by: z.string(),
  by_colour: z.string(),
  brainling: z.string(),
  ticks: z.number(),
});
/** "Ava beat your time!" (#243). */
export type Notice = z.infer<typeof NoticeSchema>;

/** Accepting failed because the kid has no Brainling to race with. */
export const NO_BRAINLING = 'no-brainling';

/** A kid's races so far. */
export interface RaceRecord {
  races: number;
  wins: number;
}

/** A rematch asked for: the new challenge (waiting for the other kid), or the other kid's own
 *  rematch, which this started. */
export interface Rematch {
  id: string;
  started: boolean;
}

/** The race server, or a fake in tests. Every call resolves (null when it failed). */
export interface RaceBackend {
  /** The other kids in the family. */
  siblings(me: string): Promise<Sibling[] | null>;
  /** Challenges `opponent` on library course `course`: the race id. */
  challenge(opponent: string, course: string): Promise<string | null>;
  /** The race the kid is in right now (null: none; undefined: couldn't ask). */
  current(): Promise<RaceSummary | null | undefined>;
  accept(id: string): Promise<RaceView | typeof NO_BRAINLING | null>;
  /** Declines (or, for the challenger, cancels) a waiting challenge. */
  decline(id: string): Promise<boolean>;
  race(id: string): Promise<RaceView | null>;
  /** Asks for a rematch of race `id` (same opponent, same course). */
  rematch(id: string): Promise<Rematch | typeof NO_BRAINLING | null>;
  /** The kid's races and wins. */
  record(): Promise<RaceRecord | null>;
  /** Runs the kid's Brainling on library course `course` against the clock (#236). */
  trial(course: string): Promise<Trial | typeof NO_BRAINLING | null>;
  /** When brothers or sisters beat the kid's top times (#243), newest first. */
  notices(): Promise<Notice[] | null>;
  /** The kid has seen the notices on course `course`. */
  seen(course: string): Promise<boolean>;
}

/** The race server over HTTP. */
export class RaceApi implements RaceBackend {
  constructor(private readonly fetcher: FetchLike) {}

  private async call(method: string, path: string, body?: unknown): Promise<Response | null> {
    try {
      return await this.fetcher(`/api${path}`, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      return null;
    }
  }

  private async read<T>(res: Response | null, schema: z.ZodType<T>): Promise<T | null> {
    if (!res?.ok) return null;
    const parsed = schema.safeParse(await res.json().catch(() => undefined));
    return parsed.success ? parsed.data : null;
  }

  async siblings(me: string): Promise<Sibling[] | null> {
    const family = await this.read(
      await this.call('GET', '/family'),
      z.object({ profiles: z.array(z.object({ id: z.string(), name: z.string(), colour: z.string() })) }),
    );
    return family && family.profiles.filter((p) => p.id !== me);
  }

  async challenge(opponent: string, course: string): Promise<string | null> {
    const made = await this.read(
      await this.call('POST', '/races', { opponent, course }),
      z.object({ id: z.string() }),
    );
    return made?.id ?? null;
  }

  async current(): Promise<RaceSummary | null | undefined> {
    const res = await this.call('GET', '/races/current');
    if (!res?.ok) return undefined;
    const parsed = SummarySchema.nullable().safeParse(await res.json().catch(() => undefined));
    return parsed.success ? parsed.data : undefined;
  }

  async accept(id: string): Promise<RaceView | typeof NO_BRAINLING | null> {
    const res = await this.call('POST', `/races/${id}/accept`);
    if (res?.status === 409) return NO_BRAINLING;
    return this.read(res, ViewSchema);
  }

  async decline(id: string): Promise<boolean> {
    return (await this.call('POST', `/races/${id}/decline`))?.ok ?? false;
  }

  async race(id: string): Promise<RaceView | null> {
    return this.read(await this.call('GET', `/races/${id}`), ViewSchema);
  }

  async rematch(id: string): Promise<Rematch | typeof NO_BRAINLING | null> {
    const res = await this.call('POST', `/races/${id}/rematch`);
    if (res?.status === 409) return NO_BRAINLING;
    return this.read(res, z.object({ id: z.string(), started: z.boolean() }));
  }

  async trial(course: string): Promise<Trial | typeof NO_BRAINLING | null> {
    const res = await this.call('POST', '/trials', { course });
    if (res?.status === 409) return NO_BRAINLING;
    return this.read(res, TrialSchema);
  }

  async notices(): Promise<Notice[] | null> {
    return this.read(await this.call('GET', '/trials/notices'), z.array(NoticeSchema));
  }

  async seen(course: string): Promise<boolean> {
    return (await this.call('POST', '/trials/notices/seen', { course }))?.ok ?? false;
  }

  async record(): Promise<RaceRecord | null> {
    return this.read(
      await this.call('GET', '/races/record'),
      z.object({ races: z.number(), wins: z.number() }),
    );
  }
}

/** The race server for this app (null where there is none, e.g. tests of other parts). */
export const RaceContext = createContext<RaceBackend | null>(null);

/** The race server, if any. */
export function useRaceBackend(): RaceBackend | null {
  return useContext(RaceContext);
}
