import { z } from 'zod';

/** A kid's profile as the family sees it. */
export const ProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  colour: z.string(),
  /** The kid can build courses (Build mode). */
  can_build: z.boolean().default(false),
  /** The kid can use Teach (Try is always on). */
  can_teach: z.boolean().default(false),
  /** The kid sees the Stop button in Try. */
  can_stop: z.boolean().default(false),
  /** The kid sees the Camera button. */
  can_camera: z.boolean().default(false),
  /** The kid sees the Sound button. */
  can_sound: z.boolean().default(false),
  /** The kid's joystick sits on the right of the screen (left otherwise). */
  joystick_right: z.boolean().default(false),
});
/** A kid's profile. */
export type Profile = z.infer<typeof ProfileSchema>;

const FamilySchema = z.object({
  /** The parent's email (only on a grown-up's device). */
  email: z.string().nullable(),
  /** A grown-up's device (signed in by email), not a kid's tablet (joined with a code). */
  grown_up: z.boolean(),
  profiles: z.array(ProfileSchema),
});
/** The family a device is signed in to. */
export type Family = z.infer<typeof FamilySchema>;

const MeSchema = z.object({
  email: z.string().nullable(),
  grown_up: z.boolean(),
  profile: ProfileSchema.nullable(),
});
const BrainlingIqSchema = z.object({
  profile: z.string(),
  name: z.string(),
  colour: z.string(),
  history: z.array(
    z.object({ iq: z.number(), lessons: z.number(), at: z.string(), levels: z.array(z.number()).optional() }),
  ),
});
/** A Brainling's IQ over time. */
export type BrainlingIq = z.infer<typeof BrainlingIqSchema>;

/** Who is here: the family's email and the kid playing, if any. */
export type Me = z.infer<typeof MeSchema>;

/** The answer to "who is here?": signed out, or signed in (with or without a kid playing). */
export type Who = { signedIn: false } | ({ signedIn: true } & Me);

/** Why an account call failed, in words the screens can show. */
export type Failure =
  | 'bad-email'
  | 'too-many'
  | 'bad-link'
  | 'taken'
  | 'wrong-code'
  | 'not-found'
  | 'wrong-email'
  | 'bad-code'
  | 'mail-failed'
  | 'offline';

/** A result: the value, or why it failed. */
export type Result<T> = { ok: true; value: T } | { ok: false; why: Failure };

/** The subset of `fetch` the client needs. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T>(why: Failure): Result<T> => ({ ok: false, why });

/** Talks to the server's account API (`/api/...`). Cookies carry the device and kid sessions. */
export class AccountApi {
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

  /** Who is here. */
  async me(): Promise<Result<Who>> {
    const r = await this.call('GET', '/me');
    if (!r) return fail('offline');
    if (r.status === 401) return ok({ signedIn: false });
    if (!r.ok) return fail('offline');
    return ok({ signedIn: true, ...MeSchema.parse(await r.json()) });
  }

  /** The family's parent email and kids. */
  async family(): Promise<Result<Family>> {
    const r = await this.call('GET', '/family');
    if (!r?.ok) return fail(r?.status === 401 ? 'not-found' : 'offline');
    return ok(FamilySchema.parse(await r.json()));
  }

  /** Emails the parent a sign-in link. */
  async requestLink(email: string): Promise<Result<null>> {
    const r = await this.call('POST', '/auth/request', { email });
    if (!r) return fail('offline');
    if (r.status === 400) return fail('bad-email');
    if (r.status === 429) return fail('too-many');
    // The email couldn't be sent: the site is fine (#127).
    if (r.status === 503) return fail('mail-failed');
    return r.ok ? ok(null) : fail('offline');
  }

  /** Uses a sign-in link's token: this device is now signed in. */
  async verify(token: string): Promise<Result<null>> {
    const r = await this.call('POST', '/auth/verify', { token });
    if (!r) return fail('offline');
    if (r.status === 400) return fail('bad-link');
    return r.ok ? ok(null) : fail('offline');
  }

  /** Signs this device out. */
  async signOut(): Promise<Result<null>> {
    const r = await this.call('POST', '/auth/sign-out');
    return r?.ok ? ok(null) : fail('offline');
  }

  /** Adds a kid with a picture code. */
  async addProfile(name: string, colour: string, code: number[]): Promise<Result<Profile>> {
    const r = await this.call('POST', '/profiles', { name, colour, picture_code: code });
    if (!r) return fail('offline');
    if (r.status === 409) return fail('taken');
    if (!r.ok) return fail('offline');
    return ok(ProfileSchema.parse(await r.json()));
  }

  /** Changes a kid's name, colour or picture code. */
  async editProfile(
    id: string,
    change: {
      name?: string;
      colour?: string;
      code?: number[];
      canBuild?: boolean;
      canTeach?: boolean;
      canStop?: boolean;
      canCamera?: boolean;
      canSound?: boolean;
      joystickRight?: boolean;
    },
  ): Promise<Result<null>> {
    const r = await this.call('PATCH', `/profiles/${id}`, {
      name: change.name,
      colour: change.colour,
      picture_code: change.code,
      can_build: change.canBuild,
      can_teach: change.canTeach,
      can_stop: change.canStop,
      can_camera: change.canCamera,
      can_sound: change.canSound,
      joystick_right: change.joystickRight,
    });
    if (!r) return fail('offline');
    if (r.status === 404) return fail('taken');
    return r.ok ? ok(null) : fail('offline');
  }

  /** Removes a kid and everything they own. */
  async removeProfile(id: string): Promise<Result<null>> {
    const r = await this.call('DELETE', `/profiles/${id}`);
    if (!r) return fail('offline');
    if (r.status === 404) return fail('not-found');
    return r.ok ? ok(null) : fail('offline');
  }

  /** A kid picks their profile with their picture code. */
  async unlock(id: string, code: number[]): Promise<Result<null>> {
    const r = await this.call('POST', `/profiles/${id}/unlock`, { picture_code: code });
    if (!r) return fail('offline');
    if (r.status === 401) return fail('wrong-code');
    return r.ok ? ok(null) : fail('offline');
  }

  /** Everything stored about the family, as JSON text (for the parent to download). */
  /** Every Brainling in the family with its IQ over time (grown-ups only, #188). */
  async familyIq(): Promise<Result<BrainlingIq[]>> {
    const r = await this.call('GET', '/family/iq');
    if (!r?.ok) return fail('offline');
    const parsed = z.array(BrainlingIqSchema).safeParse(await r.json().catch(() => undefined));
    return parsed.success ? ok(parsed.data) : fail('offline');
  }

  async exportFamily(): Promise<Result<string>> {
    const r = await this.call('GET', '/family/export');
    if (!r?.ok) return fail('offline');
    return ok(await r.text());
  }

  /** Permanently deletes the family and everything in it; `email` must be the family's. */
  async deleteFamily(email: string): Promise<Result<null>> {
    const r = await this.call('POST', '/family/delete', { email });
    if (!r) return fail('offline');
    if (r.status === 400) return fail('wrong-email');
    return r.ok ? ok(null) : fail('offline');
  }

  /** A one-time code (and how many minutes it works) to set up a kid's tablet: for one kid, or
   *  `null` for a shared tablet. */
  async tabletCode(profileId: string | null): Promise<Result<{ code: string; minutes: number }>> {
    const r = await this.call('POST', '/pairings', profileId ? { profile_id: profileId } : {});
    if (!r) return fail('offline');
    if (r.status === 404) return fail('not-found');
    if (!r.ok) return fail('offline');
    return ok(z.object({ code: z.string(), minutes: z.number() }).parse(await r.json()));
  }

  /** A tablet uses a code: it joins the family as a kid's device. */
  async claimCode(code: string): Promise<Result<null>> {
    const r = await this.call('POST', '/pairings/claim', { code });
    if (!r) return fail('offline');
    if (r.status === 400) return fail('bad-code');
    if (r.status === 429) return fail('too-many');
    return r.ok ? ok(null) : fail('offline');
  }

  /** A grown-up plays as one of their kids on this device (no picture code). */
  async playAs(profileId: string): Promise<Result<null>> {
    const r = await this.call('POST', `/profiles/${profileId}/play`);
    if (!r) return fail('offline');
    if (r.status === 404) return fail('not-found');
    return r.ok ? ok(null) : fail('offline');
  }

  /** The kid stops playing (back to the picker). */
  async lock(): Promise<Result<null>> {
    const r = await this.call('POST', '/profiles/lock');
    return r?.ok ? ok(null) : fail('offline');
  }
}

/** What to tell the kid or parent when something fails. */
export const FAILURE_TEXT: Record<Failure, string> = {
  'bad-email': "That doesn't look like an email address.",
  'too-many': 'Too many sign-in emails. Please wait an hour and try again.',
  'bad-link': 'This sign-in link has expired or was already used. Ask for a new one.',
  taken: 'That name is already in your family.',
  'wrong-code': "That's not the right picture code. Try again!",
  'not-found': 'That profile is gone.',
  'wrong-email': "That isn't the email this family signed in with.",
  'bad-code': "That code didn't work. Codes work once, for 10 minutes: ask for a new one.",
  'mail-failed': "We couldn't send the email just now. Please try again in a few minutes.",
  offline: "Can't reach Brainlings right now. Check the connection and try again.",
};
