import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { FAILURE_TEXT, type AccountApi, type Failure, type Family, type Profile } from './api';
import { CODE_LENGTH, PICTURES, PROFILE_COLOURS } from './pictures';
import { downloadText } from '../ui/download';

/** The kid playing, and a way to hand the device to someone else. */
export interface Account {
  /** The kid playing. */
  profile: Profile;
  /** Back to "Who's playing?". */
  switchPlayer: () => void;
}

/** The account of the kid playing (null outside the gate, e.g. in tests of game parts). */
export const AccountContext = createContext<Account | null>(null);

/** The kid playing, if any. */
export function useAccount(): Account | null {
  return useContext(AccountContext);
}

/** How long a grown-up holds the button to open the grown-ups area (kids tap; grown-ups hold). */
export const HOLD_MS = 1500;

type Screen =
  | { at: 'loading' }
  | { at: 'signed-out' }
  | { at: 'sent'; email: string }
  | { at: 'confirm'; token: string }
  | { at: 'picker'; family: Family }
  | { at: 'grown-ups'; family: Family }
  | { at: 'playing'; profile: Profile }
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
function SignIn({ api, onSent }: { api: AccountApi; onSent: (email: string) => void }) {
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

/** A button a grown-up holds (kids just tap past it). */
function HoldButton({ label, onHold }: { label: string; onHold: () => void }) {
  const timer = useRef<number | undefined>(undefined);
  const cancel = () => {
    window.clearTimeout(timer.current);
  };
  return (
    <button
      type="button"
      className={LINK}
      title="Hold to open"
      onPointerDown={() => {
        cancel();
        timer.current = window.setTimeout(onHold, HOLD_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
    >
      {label}
    </button>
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
        <p className="mb-4 text-slate-700">No players yet. A grown-up can add you.</p>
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
      {!picked && <HoldButton label="Grown-ups (hold)" onHold={onGrownUps} />}
    </Shell>
  );
}

/** Grown-ups: add, rename, recode and remove kids; sign this device out. */
function GrownUps({
  api,
  family,
  onChanged,
  onDone,
  onSignedOut,
}: {
  api: AccountApi;
  family: Family;
  onChanged: () => void;
  onDone: () => void;
  onSignedOut: () => void;
}) {
  const [why, setWhy] = useState<Failure | null>(null);
  const [name, setName] = useState('');
  const [colour, setColour] = useState(PROFILE_COLOURS[0] ?? '#3fa7ff');
  const [coding, setCoding] = useState<Profile | 'new' | null>(null);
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
              if (r.ok && coding === 'new') setName('');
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
  return (
    <Shell title="Grown-ups">
      <p className="mb-3 text-sm text-slate-600">Signed in as {family.email}</p>
      <Problem why={why} />
      <ul className="mb-4 flex flex-col gap-2 text-left">
        {family.profiles.map((p) => (
          <li key={p.id} className="flex items-center gap-2 rounded-2xl bg-sky-50 p-2">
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
      <FamilyData api={api} email={family.email} onDeleted={onSignedOut} />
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
  const token = place.pathname === '/sign-in' ? new URLSearchParams(place.search).get('token') : null;
  const [screen, setScreen] = useState<Screen>(token ? { at: 'confirm', token } : { at: 'loading' });

  const load = useCallback(() => {
    void api.me().then(async (me) => {
      if (!me.ok) {
        setScreen({ at: 'offline' });
        return;
      }
      if (!me.value.signedIn) {
        setScreen({ at: 'signed-out' });
        return;
      }
      if (me.value.profile) {
        setScreen({ at: 'playing', profile: me.value.profile });
        return;
      }
      const family = await api.family();
      setScreen(family.ok ? { at: 'picker', family: family.value } : { at: 'offline' });
    });
  }, [api]);

  useEffect(() => {
    if (!token) load();
  }, [token, load]);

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
          <button type="button" className={BIG} onClick={load}>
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
            load();
          }}
        />
      );
    case 'picker':
      return (
        <Picker
          api={api}
          family={screen.family}
          onPlay={(profile) => {
            setScreen({ at: 'playing', profile });
          }}
          onGrownUps={toGrownUps}
        />
      );
    case 'grown-ups':
      return (
        <GrownUps
          api={api}
          family={screen.family}
          onChanged={toGrownUps}
          onDone={load}
          onSignedOut={() => {
            setScreen({ at: 'signed-out' });
          }}
        />
      );
    case 'playing':
      return (
        <AccountContext.Provider
          value={{
            profile: screen.profile,
            switchPlayer: () => {
              void api.lock().then(load);
            },
          }}
        >
          {children}
        </AccountContext.Provider>
      );
  }
}
