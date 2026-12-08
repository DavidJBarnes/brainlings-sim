import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  FAILURE_TEXT,
  type AccountApi,
  type BrainlingIq,
  type Failure,
  type Family,
  type Profile,
} from './api';
import { CODE_LENGTH, PICTURES, PROFILE_COLOURS } from './pictures';
import QRCode from 'qrcode';
import { downloadText } from '../ui/download';
import { SKILLS, skillStars } from '../state/skills';

/** The kid playing, and a way to hand the device to someone else. */
export interface Account {
  /** The kid playing. */
  profile: Profile;
  /** Back to "Who's playing?". */
  switchPlayer: () => void;
  /** This is a grown-up's device (signed in by email), not a kid's tablet. */
  grownUp: boolean;
  /** Ends the kid's game and opens Grown-ups (grown-up devices only). */
  toGrownUps: () => void;
}

/** The account of the kid playing (null outside the gate, e.g. in tests of game parts). */
export const AccountContext = createContext<Account | null>(null);

/** The kid playing, if any. */
export function useAccount(): Account | null {
  return useContext(AccountContext);
}

type Screen =
  | { at: 'loading' }
  | { at: 'signed-out' }
  | { at: 'sent'; email: string }
  | { at: 'confirm'; token: string }
  | { at: 'picker'; family: Family }
  | { at: 'grown-ups'; family: Family }
  | { at: 'playing'; profile: Profile; grownUp: boolean }
  | { at: 'pair'; code: string }
  | { at: 'enter-code' }
  | { at: 'offline' };

const CARD = 'w-full max-w-md rounded-3xl bg-white/95 p-6 text-center shadow-2xl ring-4 ring-sky-200';
const BIG =
  'w-full rounded-2xl bg-sky-500 px-4 py-3 text-lg font-extrabold text-white shadow active:scale-95 disabled:opacity-50';
const LINK = 'text-sm font-bold text-sky-700 underline';

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-full items-center justify-center bg-sky-100 p-4 font-display">
      <section className={CARD} aria-label={title}>
        <h1 className="mb-3 text-3xl font-extrabold text-sky-900">🧠 Brainlings</h1>
        <h2 className="mb-4 text-xl font-bold text-sky-800">{title}</h2>
        {children}
      </section>
    </main>
  );
}

function Problem({ why }: { why: Failure | null }) {
  return why ? (
    <p role="alert" className="mb-3 rounded-xl bg-red-50 p-2 text-sm font-bold text-red-700">
      {FAILURE_TEXT[why]}
    </p>
  ) : null;
}

/** A parent enters their email to get a sign-in link. */
function SignIn({
  api,
  onSent,
  onCode,
}: {
  api: AccountApi;
  onSent: (email: string) => void;
  onCode: () => void;
}) {
  const [email, setEmail] = useState('');
  const [why, setWhy] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Shell title="Grown-ups: sign in">
      <p className="mb-4 text-slate-700">
        Enter your email. We'll send you a link to sign this device in. No password.
      </p>
      <Problem why={why} />
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void api.requestLink(email).then((r) => {
            setBusy(false);
            if (r.ok) onSent(email.trim());
            else setWhy(r.why);
          });
        }}
      >
        <input
          type="email"
          aria-label="Email"
          className="rounded-xl border-2 border-sky-300 px-3 py-2 text-lg"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
          }}
        />
        <button type="submit" className={BIG} disabled={busy || !email.trim()}>
          ✉️ Email me a link
        </button>
      </form>
      <button type="button" className={`${LINK} mt-4`} onClick={onCode}>
        🔢 Kid's tablet? Enter a family code
      </button>
      <p className="mt-4 text-sm text-slate-600">
        We keep as little as we can: your email and your kids' nicknames.{' '}
        <a className={LINK} href={PRIVACY_URL} target="_blank" rel="noreferrer">
          Privacy
        </a>
      </p>
    </Shell>
  );
}

/** The page the email link opens: one tap to sign this device in. */
function Confirm({ api, token, onDone }: { api: AccountApi; token: string; onDone: () => void }) {
  const [why, setWhy] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Shell title="Sign in on this device?">
      <p className="mb-4 text-slate-700">
        This device will stay signed in to your family until you sign it out.
      </p>
      <Problem why={why} />
      <button
        type="button"
        className={BIG}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void api.verify(token).then((r) => {
            setBusy(false);
            if (r.ok) onDone();
            else setWhy(r.why);
          });
        }}
      >
        ✅ Sign in
      </button>
    </Shell>
  );
}

/** Three pictures, tapped in order. */
function CodePad({ label, onCode }: { label: string; onCode: (code: number[]) => void }) {
  const [code, setCode] = useState<number[]>([]);
  return (
    <div>
      <div
        className="mb-3 flex justify-center gap-2"
        aria-label={`${label}: ${code.length} of ${CODE_LENGTH}`}
      >
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <span
            key={i}
            className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-50 text-3xl ring-2 ring-sky-200"
          >
            {code[i] === undefined ? '' : PICTURES[code[i]]?.icon}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label={label}>
        {PICTURES.map((p, i) => (
          <button
            key={p.label}
            type="button"
            aria-label={p.label}
            className="rounded-2xl bg-white py-3 text-4xl shadow ring-2 ring-sky-100 active:scale-95"
            onClick={() => {
              const next = [...code, i];
              if (next.length === CODE_LENGTH) {
                setCode([]);
                onCode(next);
              } else {
                setCode(next);
              }
            }}
          >
            {p.icon}
          </button>
        ))}
      </div>
    </div>
  );
}

/** "Who's playing?": the family's kids; tap yours and enter your picture code. */
function Picker({
  api,
  family,
  onPlay,
  onGrownUps,
}: {
  api: AccountApi;
  family: Family;
  onPlay: (p: Profile) => void;
  onGrownUps: () => void;
}) {
  const [picked, setPicked] = useState<Profile | null>(null);
  const [why, setWhy] = useState<Failure | null>(null);
  return (
    <Shell title={picked ? `Hi ${picked.name}! Your picture code:` : "Who's playing?"}>
      <Problem why={why} />
      {picked ? (
        <>
          <CodePad
            label="Picture code"
            onCode={(code) => {
              void api.unlock(picked.id, code).then((r) => {
                if (r.ok) onPlay(picked);
                else setWhy(r.why);
              });
            }}
          />
          <button
            type="button"
            className={`${LINK} mt-4`}
            onClick={() => {
              setPicked(null);
              setWhy(null);
            }}
          >
            Not me
          </button>
        </>
      ) : family.profiles.length === 0 ? (
        family.grown_up ? (
          <>
            <p className="mb-4 text-slate-700">No players yet. Add one to start playing.</p>
            <button type="button" className={`${BIG} mb-4`} onClick={onGrownUps}>
              ➕ Add a player
            </button>
          </>
        ) : (
          <p className="mb-4 text-slate-700">No players yet. Ask a grown-up to add you.</p>
        )
      ) : (
        <div className="mb-4 grid grid-cols-2 gap-3">
          {family.profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              className="rounded-2xl p-4 text-xl font-extrabold text-white shadow active:scale-95"
              style={{ background: p.colour }}
              onClick={() => {
                setPicked(p);
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
      {!picked && family.grown_up && family.profiles.length > 0 && (
        <button type="button" className={LINK} onClick={onGrownUps}>
          Grown-ups
        </button>
      )}
    </Shell>
  );
}

/** Grown-ups: add, rename, recode and remove kids; sign this device out. */
/** A tiny line of IQ over time. */
function Sparkline({ values }: { values: number[] }) {
  const w = 80;
  const h = 22;
  const top = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  const points = values.map((v, i) => `${String(i * step)},${String(h - 2 - (v / top) * (h - 4))}`).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${String(w)} ${String(h)}`} aria-hidden className="shrink-0">
      <polyline points={points} fill="none" stroke="#0284c7" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

/** Each of a kid's Brainlings: its IQ now and over time (#188). */
function BrainlingIqs({ list }: { list: BrainlingIq[] }) {
  if (list.length === 0) return null;
  return (
    <ul aria-label="IQ" className="mt-1 flex flex-col gap-1 pl-8">
      {list.map((b, i) => {
        const now = b.history.at(-1)?.iq;
        return (
          <li key={i} className="flex items-center gap-2 text-sm text-slate-700">
            <span className="h-3 w-3 rounded-full" style={{ background: b.colour }} aria-hidden />
            <span className="font-bold">{b.name}</span>
            <span>{now === undefined ? 'IQ not tested yet' : `🧠 IQ ${String(now)}`}</span>
            {b.history.length > 1 && <Sparkline values={b.history.map((p) => p.iq)} />}
            {now !== undefined && (
              <span className="text-xs" aria-label={`${b.name}'s skills`}>
                {skillStars(b.history.slice(-3).map((p) => p.levels ?? []))
                  .map((n, i) => `${SKILLS[i]?.pic ?? ''}${'⭐'.repeat(n) || '☆'}`)
                  .join(' ')}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function GrownUps({
  api,
  family,
  onChanged,
  onDone,
  onSignedOut,
  onPlay,
}: {
  api: AccountApi;
  family: Family;
  onChanged: () => void;
  onDone: () => void;
  onSignedOut: () => void;
  onPlay: (p: Profile) => void;
}) {
  const [why, setWhy] = useState<Failure | null>(null);
  const [tablet, setTablet] = useState<Profile | 'shared' | null>(null);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [colour, setColour] = useState(PROFILE_COLOURS[0] ?? '#3fa7ff');
  const [coding, setCoding] = useState<Profile | 'new' | null>(null);
  const [iqs, setIqs] = useState<BrainlingIq[]>([]);
  useEffect(() => {
    let live = true;
    void api.familyIq().then((r) => {
      if (live && r.ok) setIqs(r.value);
    });
    return () => {
      live = false;
    };
  }, [api]);
  const done = (r: { ok: boolean; why?: Failure }) => {
    setWhy(r.ok ? null : (r.why ?? 'offline'));
    if (r.ok) onChanged();
  };
  if (coding) {
    return (
      <Shell title={coding === 'new' ? `Pick ${name}'s picture code` : `New picture code for ${coding.name}`}>
        <Problem why={why} />
        <CodePad
          label="Picture code"
          onCode={(code) => {
            const call =
              coding === 'new'
                ? api.addProfile(name.trim(), colour, code)
                : api.editProfile(coding.id, { code });
            void call.then((r) => {
              setCoding(null);
              if (r.ok && coding === 'new') {
                setName('');
                // The usual next step: set up the new kid's tablet.
                if (r.value) setTablet(r.value);
              }
              done(r);
            });
          }}
        />
        <button
          type="button"
          className={`${LINK} mt-4`}
          onClick={() => {
            setCoding(null);
          }}
        >
          Cancel
        </button>
      </Shell>
    );
  }
  if (tablet) {
    return (
      <TabletSetup
        api={api}
        profile={tablet === 'shared' ? null : tablet}
        onPlay={onPlay}
        onDone={() => {
          setTablet(null);
        }}
      />
    );
  }
  return (
    <Shell title="Grown-ups">
      <p className="mb-3 text-sm text-slate-600">Signed in as {family.email}</p>
      <p className="mb-3 text-sm text-slate-600">
        Each kid plays on their own tablet: tap 📱 to set one up (scan the QR code with the tablet), or ▶️ to
        play as them here. ⚙️ chooses what each kid can use (Try is always on).
      </p>
      <Problem why={why} />
      <ul className="mb-4 flex flex-col gap-2 text-left">
        {family.profiles.map((p) => (
          <li key={p.id} className="rounded-2xl bg-sky-50 p-2">
            <div className="flex items-center gap-2">
              <span className="h-6 w-6 rounded-full" style={{ background: p.colour }} aria-hidden />
              <input
                aria-label={`Name for ${p.name}`}
                className="min-w-0 flex-1 rounded-lg border-2 border-sky-200 px-2"
                defaultValue={p.name}
                maxLength={24}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== p.name) void api.editProfile(p.id, { name: v }).then(done);
                }}
              />
              <button
                type="button"
                aria-label={`What can ${p.name} use?`}
                aria-expanded={settingsFor === p.id}
                className="text-lg"
                onClick={() => {
                  setSettingsFor(settingsFor === p.id ? null : p.id);
                }}
              >
                ⚙️
              </button>
              <button
                type="button"
                aria-label={`Set up ${p.name}'s tablet`}
                className="text-lg"
                onClick={() => {
                  setTablet(p);
                }}
              >
                📱
              </button>
              <button
                type="button"
                aria-label={`Play as ${p.name}`}
                className="text-lg"
                onClick={() => {
                  onPlay(p);
                }}
              >
                ▶️
              </button>
              <button
                type="button"
                className={LINK}
                onClick={() => {
                  setCoding(p);
                }}
              >
                New code
              </button>
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                className="text-lg"
                onClick={() => {
                  if (window.confirm(`Remove ${p.name} and all their Brainlings and courses?`)) {
                    void api.removeProfile(p.id).then(done);
                  }
                }}
              >
                🗑️
              </button>
            </div>
            <BrainlingIqs list={iqs.filter((b) => b.profile === p.id)} />
            {settingsFor === p.id && (
              <KidSwitches
                profile={p}
                onChange={(change) => {
                  void api.editProfile(p.id, change).then(done);
                }}
              />
            )}
          </li>
        ))}
      </ul>
      <form
        className="mb-4 flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setCoding('new');
        }}
      >
        <input
          aria-label="New player's name"
          className="rounded-xl border-2 border-sky-300 px-3 py-2"
          placeholder="Name or nickname"
          maxLength={24}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <div className="flex justify-center gap-2" role="radiogroup" aria-label="Colour">
          {PROFILE_COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={c === colour}
              aria-label={c}
              className={`h-8 w-8 rounded-full border-4 ${c === colour ? 'border-sky-900' : 'border-white'}`}
              style={{ background: c }}
              onClick={() => {
                setColour(c);
              }}
            />
          ))}
        </div>
        <button type="submit" className={BIG} disabled={!name.trim()}>
          ➕ Add player
        </button>
      </form>
      <div className="flex justify-between">
        <button type="button" className={LINK} onClick={onDone}>
          Done
        </button>
        <button
          type="button"
          className={LINK}
          onClick={() => {
            void api.signOut().then(onSignedOut);
          }}
        >
          Sign this device out
        </button>
      </div>
      <button
        type="button"
        className={`${LINK} mb-3 block`}
        onClick={() => {
          setTablet('shared');
        }}
      >
        📱 Set up a shared tablet (kids pick themselves)
      </button>
      <FamilyData api={api} email={family.email ?? ''} onDeleted={onSignedOut} />
    </Shell>
  );
}

/** What a kid can use, as grown-up switches: Build and Teach modes, and the Stop, Camera and Sound
 *  buttons (#149, #161). */
const SWITCHES = [
  { key: 'can_build', change: 'canBuild', label: 'Build courses', aria: 'can build courses' },
  { key: 'can_teach', change: 'canTeach', label: 'Teach mode', aria: 'can use Teach' },
  { key: 'can_stop', change: 'canStop', label: 'Stop button', aria: 'sees the Stop button' },
  { key: 'can_camera', change: 'canCamera', label: 'Camera button', aria: 'sees the Camera button' },
  { key: 'can_sound', change: 'canSound', label: 'Sound button', aria: 'sees the Sound button' },
] as const;

function KidSwitches({
  profile,
  onChange,
}: {
  profile: Profile;
  onChange: (change: Partial<Record<(typeof SWITCHES)[number]['change'] | 'joystickRight', boolean>>) => void;
}) {
  return (
    <ul aria-label={`What can ${profile.name} use?`} className="mt-2 flex flex-col gap-1 pl-8">
      <li className="text-xs font-bold text-slate-500">Try is always on.</li>
      {SWITCHES.map((s) => (
        <li key={s.key}>
          <button
            type="button"
            aria-label={`${profile.name} ${s.aria}`}
            aria-pressed={profile[s.key]}
            className="flex w-full items-center justify-between rounded-xl bg-white px-3 py-1 text-sm font-bold text-slate-700"
            onClick={() => {
              onChange({ [s.change]: !profile[s.key] });
            }}
          >
            {s.label}
            <span
              className={`rounded-full px-2 ${profile[s.key] ? 'bg-emerald-200 text-emerald-900' : 'bg-slate-200'}`}
            >
              {profile[s.key] ? 'On' : 'Off'}
            </span>
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          aria-label={`${profile.name}'s joystick is on the ${profile.joystick_right ? 'right' : 'left'}`}
          className="flex w-full items-center justify-between rounded-xl bg-white px-3 py-1 text-sm font-bold text-slate-700"
          onClick={() => {
            onChange({ joystickRight: !profile.joystick_right });
          }}
        >
          Joystick side
          <span className="rounded-full bg-sky-100 px-2 text-sky-900">
            {profile.joystick_right ? 'Right ➡️' : '⬅️ Left'}
          </span>
        </button>
      </li>
    </ul>
  );
}

/** Where a tablet's QR code points: the pairing page with the code filled in. */
export function pairUrl(code: string, origin = window.location.origin): string {
  return `${origin}/pair?code=${encodeURIComponent(code)}`;
}

/** Sets up a kid's tablet: a QR code to scan with the tablet (and the code to type, as a backup),
 *  or play as the kid right here. */
function TabletSetup({
  api,
  profile,
  onPlay,
  onDone,
}: {
  api: AccountApi;
  profile: Profile | null;
  onPlay: (p: Profile) => void;
  onDone: () => void;
}) {
  const [code, setCode] = useState<{ code: string; minutes: number } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [why, setWhy] = useState<Failure | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    // Read through a function: the effect may have ended while the code was on its way.
    const run = { live: true };
    const alive = () => run.live;
    void api.tabletCode(profile?.id ?? null).then(async (r) => {
      if (!alive()) return;
      if (!r.ok) {
        setWhy(r.why);
        return;
      }
      setCode(r.value);
      const svg = await QRCode.toString(pairUrl(r.value.code), { type: 'svg', margin: 1 });
      const image = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      if (alive()) setQr(image);
    });
    return () => {
      run.live = false;
    };
  }, [api, profile, round]);
  const who = profile ? `${profile.name}'s tablet` : 'a shared tablet';
  return (
    <Shell title={`Set up ${who}`}>
      <Problem why={why} />
      <p className="mb-3 text-slate-700">Open the camera on the tablet and point it at this code.</p>
      {qr && <img src={qr} alt={`QR code to set up ${who}`} className="mx-auto mb-3 h-56 w-56" />}
      {code && (
        <p className="mb-1 text-slate-700">
          Or open brainlings on the tablet, tap <strong>Enter a family code</strong>, and type:
          <span
            aria-label="Family code"
            className="mt-1 block font-mono text-3xl font-extrabold tracking-widest text-sky-900"
          >
            {code.code}
          </span>
        </p>
      )}
      {code && <p className="mb-4 text-xs text-slate-500">Works once, for {code.minutes} minutes.</p>}
      {profile && (
        <button
          type="button"
          className={`${BIG} mb-3`}
          onClick={() => {
            onPlay(profile);
          }}
        >
          ▶️ Play now as {profile.name} (on this device)
        </button>
      )}
      <div className="flex justify-between">
        <button
          type="button"
          className={LINK}
          onClick={() => {
            setWhy(null);
            setRound((n) => n + 1);
          }}
        >
          🔄 New code
        </button>
        <button type="button" className={LINK} onClick={onDone}>
          Done
        </button>
      </div>
    </Shell>
  );
}

/** A kid's tablet joins the family with a code: typed here, or filled in from the QR code. */
function JoinWithCode({
  api,
  initial,
  onJoined,
  onBack,
}: {
  api: AccountApi;
  initial: string;
  onJoined: () => void;
  onBack: () => void;
}) {
  const [code, setCode] = useState(initial);
  const [why, setWhy] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Shell title="Join your family">
      <p className="mb-4 text-slate-700">
        {initial ? 'Tap Join to set this tablet up.' : "Type the code from the grown-up's screen."}
      </p>
      <Problem why={why} />
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void api.claimCode(code).then((r) => {
            setBusy(false);
            if (r.ok) onJoined();
            else setWhy(r.why);
          });
        }}
      >
        <input
          aria-label="Family code"
          autoCapitalize="characters"
          autoComplete="off"
          className="rounded-xl border-2 border-sky-300 px-3 py-2 text-center font-mono text-2xl uppercase tracking-widest"
          placeholder="ABC-123"
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
          }}
        />
        <button type="submit" className={BIG} disabled={busy || !code.trim()}>
          🚀 Join
        </button>
      </form>
      <button type="button" className={`${LINK} mt-4`} onClick={onBack}>
        Back
      </button>
    </Shell>
  );
}

/** Where to read how Brainlings handles a family's data. */
export const PRIVACY_URL = '/privacy.html';

/** The family's data: read how it's handled, download it all, or delete it all for good. */
function FamilyData({ api, email, onDeleted }: { api: AccountApi; email: string; onDeleted: () => void }) {
  const [why, setWhy] = useState<Failure | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section aria-label="Your family's data" className="mt-5 border-t-2 border-sky-100 pt-3 text-left">
      <h3 className="mb-2 font-bold text-sky-900">Your family's data</h3>
      <Problem why={why} />
      <div className="flex flex-wrap gap-3">
        <a className={LINK} href={PRIVACY_URL} target="_blank" rel="noreferrer">
          How we handle it
        </a>
        <button
          type="button"
          className={LINK}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void api.exportFamily().then((r) => {
              setBusy(false);
              if (r.ok) downloadText('brainlings-family-data.json', r.value);
              else setWhy(r.why);
            });
          }}
        >
          ⬇️ Download everything
        </button>
        <button
          type="button"
          className="text-sm font-bold text-red-700 underline"
          onClick={() => {
            setDeleting(true);
          }}
        >
          Delete our family…
        </button>
      </div>
      {deleting && (
        <form
          aria-label="Delete the family"
          className="mt-3 flex flex-col gap-2 rounded-2xl bg-red-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            void api.deleteFamily(typed).then((r) => {
              setBusy(false);
              if (r.ok) onDeleted();
              else setWhy(r.why);
            });
          }}
        >
          <p className="text-sm font-bold text-red-800">
            This deletes every player, Brainling, lesson and course in this family, on every device, right
            now. It can't be undone. Backups are gone within 14 days.
          </p>
          <input
            type="email"
            aria-label="Type the family's email to confirm"
            placeholder={email}
            className="rounded-xl border-2 border-red-300 px-3 py-2"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
            }}
          />
          <div className="flex justify-between">
            <button
              type="button"
              className={LINK}
              onClick={() => {
                setDeleting(false);
                setTyped('');
                setWhy(null);
              }}
            >
              Keep everything
            </button>
            <button
              type="submit"
              className="rounded-xl bg-red-600 px-3 py-2 font-bold text-white disabled:opacity-50"
              disabled={busy || !typed.trim()}
            >
              Delete forever
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Where the browser is, and how to tidy the address bar (injectable for tests). */
export interface Place {
  /** Current path, e.g. `/sign-in`. */
  pathname: string;
  /** Current query string, e.g. `?token=abc`. */
  search: string;
  /** Replaces the address without reloading. */
  replace: (url: string) => void;
}

const browserPlace = (): Place => ({
  pathname: window.location.pathname,
  search: window.location.search,
  replace: (url) => {
    window.history.replaceState(null, '', url);
  },
});

/** Signs the family in, lets a kid pick their profile, then shows the game. */
export function AccountGate({
  api,
  place = browserPlace(),
  children,
}: {
  api: AccountApi;
  place?: Place;
  children: ReactNode;
}) {
  const query = new URLSearchParams(place.search);
  const token = place.pathname === '/sign-in' ? query.get('token') : null;
  const pairing = place.pathname === '/pair' ? (query.get('code') ?? '') : null;
  const [screen, setScreen] = useState<Screen>(
    token ? { at: 'confirm', token } : pairing !== null ? { at: 'pair', code: pairing } : { at: 'loading' },
  );

  /** Works out where to be. `landing` is opening Brainlings: a grown-up's device then always
   *  opens on Grown-ups, ending any kid's game left on it (kids' tablets go straight to their
   *  kid's game). */
  const load = useCallback(
    (landing = false) => {
      void api.me().then(async (me) => {
        if (!me.ok) {
          setScreen({ at: 'offline' });
          return;
        }
        if (!me.value.signedIn) {
          setScreen({ at: 'signed-out' });
          return;
        }
        const grownUp = me.value.grown_up;
        if (me.value.profile && !(landing && grownUp)) {
          setScreen({ at: 'playing', profile: me.value.profile, grownUp });
          return;
        }
        if (me.value.profile) await api.lock();
        const family = await api.family();
        if (!family.ok) setScreen({ at: 'offline' });
        else if (landing && grownUp) setScreen({ at: 'grown-ups', family: family.value });
        else setScreen({ at: 'picker', family: family.value });
      });
    },
    [api],
  );

  useEffect(() => {
    if (!token && pairing === null) load(true);
  }, [token, pairing, load]);

  const playAs = (p: Profile) => {
    void api.playAs(p.id).then((r) => {
      if (r.ok) setScreen({ at: 'playing', profile: p, grownUp: true });
      else load();
    });
  };

  const toGrownUps = () => {
    void api.family().then((f) => {
      setScreen(f.ok ? { at: 'grown-ups', family: f.value } : { at: 'offline' });
    });
  };

  switch (screen.at) {
    case 'loading':
      return <Shell title="Loading…">{null}</Shell>;
    case 'offline':
      return (
        <Shell title="Can't connect">
          <Problem why="offline" />
          <button
            type="button"
            className={BIG}
            onClick={() => {
              load(true);
            }}
          >
            🔄 Try again
          </button>
        </Shell>
      );
    case 'signed-out':
      return (
        <SignIn
          api={api}
          onSent={(email) => {
            setScreen({ at: 'sent', email });
          }}
          onCode={() => {
            setScreen({ at: 'enter-code' });
          }}
        />
      );
    case 'sent':
      return (
        <Shell title="Check your email">
          <p className="text-slate-700">
            We sent a sign-in link to <strong>{screen.email}</strong>. It works for 15 minutes.
          </p>
        </Shell>
      );
    case 'confirm':
      return (
        <Confirm
          api={api}
          token={screen.token}
          onDone={() => {
            place.replace('/');
            load(true);
          }}
        />
      );
    case 'picker':
      return (
        <Picker
          api={api}
          family={screen.family}
          onPlay={(profile) => {
            setScreen({ at: 'playing', profile, grownUp: screen.family.grown_up });
          }}
          onGrownUps={toGrownUps}
        />
      );
    case 'pair':
    case 'enter-code':
      return (
        <JoinWithCode
          api={api}
          initial={screen.at === 'pair' ? screen.code : ''}
          onJoined={() => {
            place.replace('/');
            load();
          }}
          onBack={() => {
            place.replace('/');
            load();
          }}
        />
      );
    case 'grown-ups':
      return (
        <GrownUps
          api={api}
          family={screen.family}
          onChanged={toGrownUps}
          onDone={() => {
            load();
          }}
          onSignedOut={() => {
            setScreen({ at: 'signed-out' });
          }}
          onPlay={playAs}
        />
      );
    case 'playing':
      return (
        <AccountContext.Provider
          value={{
            profile: screen.profile,
            grownUp: screen.grownUp,
            switchPlayer: () => {
              void api.lock().then(() => {
                load();
              });
            },
            toGrownUps: () => {
              void api.lock().then(toGrownUps);
            },
          }}
        >
          {children}
        </AccountContext.Provider>
      );
  }
}
