import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AccountApi, Family, Profile, Result, Who } from './api';
import { AccountGate, PRIVACY_URL, pairUrl, useAccount } from './Gate';
import { downloadText } from '../ui/download';

vi.mock('../ui/download', () => ({ downloadText: vi.fn() }));

const ava: Profile = {
  id: 'p1',
  name: 'Ava',
  colour: '#3fa7ff',
  can_build: false,
  can_teach: false,
  can_stop: false,
  can_camera: false,
  can_sound: false,
  joystick_right: false,
};
const leo: Profile = {
  id: 'p2',
  name: 'Leo',
  colour: '#ff4f6d',
  can_build: true,
  can_teach: true,
  can_stop: false,
  can_camera: false,
  can_sound: false,
  joystick_right: false,
};
const ok = <T,>(value: T): Result<T> => ({ ok: true, value });

/** A fake API with sensible answers, each overridable. */
function fakeApi() {
  let family: Family = { email: 'mum@example.com', grown_up: true, profiles: [ava, leo] };
  const api = {
    me: vi.fn(() =>
      Promise.resolve(ok<Who>({ signedIn: true, email: family.email, grown_up: true, profile: null })),
    ),
    family: vi.fn(() => Promise.resolve(ok(family))),
    requestLink: vi.fn(() => Promise.resolve(ok(null))),
    verify: vi.fn(() => Promise.resolve(ok(null))),
    signOut: vi.fn(() => Promise.resolve(ok(null))),
    addProfile: vi.fn((name: string, colour: string) => {
      const p = {
        id: 'p3',
        name,
        colour,
        can_build: false,
        can_teach: false,
        can_stop: false,
        can_camera: false,
        can_sound: false,
        joystick_right: false,
      };
      family = { ...family, profiles: [...family.profiles, p] };
      return Promise.resolve(ok(p));
    }),
    editProfile: vi.fn(() => Promise.resolve(ok(null))),
    removeProfile: vi.fn(() => Promise.resolve(ok(null))),
    unlock: vi.fn(() => Promise.resolve(ok(null))),
    lock: vi.fn(() => Promise.resolve(ok(null))),
    tabletCode: vi.fn(() => Promise.resolve(ok({ code: 'K7M-3PX', minutes: 10 }))),
    claimCode: vi.fn(() => Promise.resolve(ok(null))),
    playAs: vi.fn(() => Promise.resolve(ok(null))),
    exportFamily: vi.fn(() => Promise.resolve(ok('{"parent_email":"mum@example.com"}'))),
    familyIq: vi.fn(() =>
      Promise.resolve(
        ok([
          {
            profile: 'p1',
            name: 'Blip',
            colour: '#3fa7ff',
            history: [
              { iq: 12, lessons: 10, at: '2026-12-07T10:00:00Z' },
              { iq: 40, lessons: 80, at: '2026-12-07T11:00:00Z', levels: [6, 5, 3, 1, 0, 0] },
            ],
          },
          { profile: 'p1', name: 'Zip', colour: '#ff4f6d', history: [] },
        ]),
      ),
    ),
    deleteFamily: vi.fn(() => Promise.resolve(ok(null))),
  };
  return { api: api as unknown as AccountApi, fake: api };
}

const place = (pathname = '/', search = '') => ({ pathname, search, replace: vi.fn() });

function Game() {
  const account = useAccount();
  return (
    <div>
      <p>Playing as {account?.profile.name}</p>
      <button type="button" onClick={account?.switchPlayer}>
        switch
      </button>
      {account?.grownUp && (
        <button type="button" onClick={account.toGrownUps}>
          to grown-ups
        </button>
      )}
    </div>
  );
}

const tap = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('AccountGate', () => {
  it('signs a parent in by email', async () => {
    const { api, fake } = fakeApi();
    fake.me.mockResolvedValue(ok<Who>({ signedIn: false }));
    render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    expect(screen.getByRole('region', { name: 'Loading…' })).toBeTruthy();
    await screen.findByRole('region', { name: 'Grown-ups: sign in' });
    expect(screen.getByRole('button', { name: '✉️ Email me a link' })).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' mum@example.com ' } });
    fake.requestLink.mockResolvedValueOnce({ ok: false, why: 'too-many' });
    tap('✉️ Email me a link');
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('Too many'),
    );
    tap('✉️ Email me a link');
    await screen.findByRole('region', { name: 'Check your email' });
    expect(screen.getByText('mum@example.com')).toBeTruthy();
  });

  it('confirms a sign-in link, then a kid picks their profile and plays', async () => {
    const { api, fake } = fakeApi();
    const at = place('/sign-in', '?token=abc');
    render(
      <AccountGate api={api} place={at}>
        <Game />
      </AccountGate>,
    );
    await screen.findByRole('region', { name: 'Sign in on this device?' });
    expect(fake.me).not.toHaveBeenCalled();
    fake.verify.mockResolvedValueOnce({ ok: false, why: 'bad-link' });
    tap('✅ Sign in');
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('expired'),
    );
    tap('✅ Sign in');
    // Signing a device in opens Grown-ups; Done goes to "Who's playing?".
    await screen.findByRole('region', { name: 'Grown-ups' });
    expect(fake.verify).toHaveBeenLastCalledWith('abc');
    expect(at.replace).toHaveBeenCalledWith('/');
    tap('Done');
    await screen.findByRole('region', { name: "Who's playing?" });
    // Ava taps her tile, gets her code wrong, changes her mind, then gets it right.
    tap('Ava');
    expect(screen.getByRole('region', { name: 'Hi Ava! Your picture code:' })).toBeTruthy();
    fake.unlock.mockResolvedValueOnce({ ok: false, why: 'wrong-code' });
    tap('Dog');
    expect(screen.getByLabelText('Picture code: 1 of 3').textContent).toContain('🐶');
    tap('Cat');
    tap('Fox');
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('picture code'),
    );
    tap('Not me');
    tap('Ava');
    for (const p of ['Frog', 'Frog', 'Lion']) tap(p);
    await screen.findByText('Playing as Ava');
    expect(fake.unlock).toHaveBeenLastCalledWith('p1', [3, 3, 8]);
    // Handing over: back to the picker.
    tap('switch');
    await screen.findByRole('region', { name: "Who's playing?" });
    expect(fake.lock).toHaveBeenCalled();
  });

  it("a kid's tablet goes straight to the game; a grown-up's device ends a leftover game and opens Grown-ups", async () => {
    const { api, fake } = fakeApi();
    fake.me.mockResolvedValue(ok<Who>({ signedIn: true, email: null, grown_up: false, profile: leo }));
    const { unmount } = render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    await screen.findByText('Playing as Leo');
    expect(fake.lock).not.toHaveBeenCalled();
    unmount();
    fake.me.mockResolvedValue(ok<Who>({ signedIn: true, email: 'm@x.y', grown_up: true, profile: leo }));
    const grown = render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    await screen.findByRole('region', { name: 'Grown-ups' });
    expect(fake.lock).toHaveBeenCalled();
    grown.unmount();
    const { api: down, fake: downFake } = fakeApi();
    downFake.me.mockResolvedValueOnce({ ok: false, why: 'offline' });
    render(
      <AccountGate api={down} place={place()}>
        <Game />
      </AccountGate>,
    );
    await screen.findByRole('region', { name: "Can't connect" });
    downFake.me.mockResolvedValueOnce(ok<Who>({ signedIn: false }));
    tap('🔄 Try again');
    await screen.findByRole('region', { name: 'Grown-ups: sign in' });
    // A failing family read is "can't connect" too.
    const { api: half, fake: halfFake } = fakeApi();
    halfFake.family.mockResolvedValue({ ok: false, why: 'offline' });
    render(
      <AccountGate api={half} place={place('/sign-in')}>
        <Game />
      </AccountGate>,
    );
    await waitFor(() => {
      expect(screen.getAllByRole('region', { name: "Can't connect" })).toHaveLength(1);
    });
  });

  it('lets a grown-up add, rename, recode and remove kids, and sign out', async () => {
    const { api, fake } = fakeApi();
    fake.family.mockResolvedValue(ok<Family>({ email: 'mum@example.com', grown_up: true, profiles: [] }));
    render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    // A grown-up's device opens on Grown-ups; "Who's playing?" with no players offers to add one.
    await screen.findByRole('region', { name: 'Grown-ups' });
    tap('Done');
    await screen.findByText('No players yet. Add one to start playing.');
    expect(screen.queryByRole('button', { name: 'Grown-ups' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '➕ Add a player' }));
    await screen.findByRole('region', { name: 'Grown-ups' });
    expect(screen.getByText('Signed in as mum@example.com')).toBeTruthy();
    // Add Ava with a colour and a code.
    fireEvent.change(screen.getByLabelText("New player's name"), { target: { value: 'Ava' } });
    fireEvent.click(screen.getByRole('radio', { name: '#3ecf6e' }));
    tap('➕ Add player');
    await screen.findByRole('region', { name: "Pick Ava's picture code" });
    tap('Cancel');
    tap('➕ Add player');
    fake.family.mockResolvedValue(ok<Family>({ email: 'mum@example.com', grown_up: true, profiles: [ava] }));
    for (const p of ['Dog', 'Cat', 'Fox']) tap(p);
    await waitFor(() => {
      expect(fake.addProfile).toHaveBeenCalledWith('Ava', '#3ecf6e', [0, 1, 2]);
    });
    // Next comes setting up the new kid's tablet.
    await screen.findByRole('region', { name: "Set up Ava's tablet" });
    tap('Done');
    await screen.findByLabelText('Name for Ava');
    // Rename on blur (unchanged or blank names are left alone); a taken name is reported.
    const nameBox = screen.getByLabelText('Name for Ava');
    fireEvent.blur(nameBox);
    fireEvent.change(nameBox, { target: { value: '  ' } });
    fireEvent.blur(nameBox);
    expect(fake.editProfile).not.toHaveBeenCalled();
    fake.editProfile.mockResolvedValueOnce({ ok: false, why: 'taken' });
    fireEvent.change(nameBox, { target: { value: 'Leo' } });
    fireEvent.blur(nameBox);
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('already'),
    );
    // A new picture code.
    tap('New code');
    await screen.findByRole('region', { name: 'New picture code for Ava' });
    for (const p of ['Lion', 'Lion', 'Lion']) tap(p);
    await waitFor(() => {
      expect(fake.editProfile).toHaveBeenLastCalledWith('p1', { code: [8, 8, 8] });
    });
    // Remove only after confirming.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await screen.findByRole('button', { name: 'Remove Ava' });
    tap('Remove Ava');
    expect(fake.removeProfile).not.toHaveBeenCalled();
    // After removing, the family is re-read; if that fails, it's "can't connect".
    fake.family.mockResolvedValueOnce({ ok: false, why: 'offline' });
    tap('Remove Ava');
    await waitFor(() => {
      expect(fake.removeProfile).toHaveBeenCalledWith('p1');
    });
    confirm.mockRestore();
    await screen.findByRole('region', { name: "Can't connect" });
    fake.family.mockResolvedValue(ok<Family>({ email: 'mum@example.com', grown_up: true, profiles: [ava] }));
    tap('🔄 Try again');
    await screen.findByRole('region', { name: 'Grown-ups' });
    tap('Done');
    await screen.findByRole('region', { name: "Who's playing?" });
    tap('Grown-ups');
    await screen.findByRole('region', { name: 'Grown-ups' });
    tap('Sign this device out');
    await screen.findByRole('region', { name: 'Grown-ups: sign in' });
    expect(fake.signOut).toHaveBeenCalled();
  });
});

describe("The family's data", () => {
  const openGrownUps = async () => {
    const { api, fake } = fakeApi();
    render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    await screen.findByRole('region', { name: 'Grown-ups' });
    return fake;
  };

  it('links the privacy page and downloads everything', async () => {
    const fake = await openGrownUps();
    expect(screen.getByRole('link', { name: 'How we handle it' }).getAttribute('href')).toBe(PRIVACY_URL);
    fireEvent.click(screen.getByRole('button', { name: '⬇️ Download everything' }));
    await waitFor(() => {
      expect(downloadText).toHaveBeenCalledWith(
        'brainlings-family-data.json',
        '{"parent_email":"mum@example.com"}',
      );
    });
    fake.exportFamily.mockResolvedValue({ ok: false, why: 'offline' });
    fireEvent.click(screen.getByRole('button', { name: '⬇️ Download everything' }));
    expect((await screen.findByRole('alert')).textContent).toContain("Can't reach Brainlings");
  });

  it('deletes the family only after the email is typed, then signs out', async () => {
    const fake = await openGrownUps();
    fireEvent.click(screen.getByRole('button', { name: 'Delete our family…' }));
    const confirm = screen.getByLabelText("Type the family's email to confirm");
    expect(screen.getByRole('button', { name: 'Delete forever' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Keep everything' }));
    expect(screen.queryByRole('form', { name: 'Delete the family' })).toBeNull();
    expect(confirm.isConnected).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete our family…' }));
    fake.deleteFamily.mockResolvedValueOnce({ ok: false, why: 'wrong-email' });
    fireEvent.change(screen.getByLabelText("Type the family's email to confirm"), {
      target: { value: 'dad@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));
    expect((await screen.findByRole('alert')).textContent).toContain("isn't the email");
    fireEvent.change(screen.getByLabelText("Type the family's email to confirm"), {
      target: { value: 'mum@example.com' },
    });
    fake.me.mockResolvedValue(ok<Who>({ signedIn: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));
    expect(fake.deleteFamily).toHaveBeenLastCalledWith('mum@example.com');
    await screen.findByRole('region', { name: 'Grown-ups: sign in' });
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe(PRIVACY_URL);
  });
});

describe("Kids' tablets", () => {
  const grownUps = async () => {
    const { api, fake } = fakeApi();
    render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    await screen.findByRole('region', { name: 'Grown-ups' });
    return fake;
  };

  it('shows a QR code and a code for a kid, makes a new one, and plays as the kid here', async () => {
    const fake = await grownUps();
    tap("Set up Ava's tablet");
    await screen.findByRole('region', { name: "Set up Ava's tablet" });
    const qr = await screen.findByRole('img', { name: "QR code to set up Ava's tablet" });
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(screen.getByLabelText('Family code').textContent).toBe('K7M-3PX');
    expect(screen.getByText('Works once, for 10 minutes.')).toBeTruthy();
    expect(fake.tabletCode).toHaveBeenLastCalledWith('p1');
    fake.tabletCode.mockResolvedValueOnce({ ok: false, why: 'offline' });
    tap('🔄 New code');
    expect((await screen.findByRole('alert')).textContent).toContain("Can't reach");
    tap('▶️ Play now as Ava (on this device)');
    await screen.findByText('Playing as Ava');
    expect(fake.playAs).toHaveBeenCalledWith('p1');
    // From the game, the grown-up goes back to Grown-ups (ending Ava's game).
    const locks = fake.lock.mock.calls.length;
    tap('to grown-ups');
    await screen.findByRole('region', { name: 'Grown-ups' });
    expect(fake.lock.mock.calls.length).toBe(locks + 1);
  });

  it("shows each kid's Brainlings' IQ over time (#188)", async () => {
    await grownUps();
    const iq = await screen.findByRole('list', { name: 'IQ' });
    expect(iq.textContent).toContain('Blip🧠 IQ 40');
    expect(iq.textContent).toContain('ZipIQ not tested yet');
    expect(iq.querySelectorAll('svg')).toHaveLength(1); // one test isn't a line yet
    // Each Brainling's skills, as stars (#217).
    expect(screen.getByLabelText("Blip's skills").textContent).toBe(
      '🟩⭐⭐⭐ 🧱⭐⭐⭐ 👻⭐⭐ 🎨⭐ 🚪☆ 📦☆ 🔀☆ 🔁☆',
    );
  });

  it("turns each kid's switches on and off, behind ⚙️", async () => {
    const fake = await grownUps();
    expect(screen.queryByRole('button', { name: 'Ava can build courses' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'What can Ava use?' }));
    fireEvent.click(screen.getByRole('button', { name: 'What can Leo use?' }));
    expect(screen.queryByRole('list', { name: 'What can Ava use?' })).toBeNull(); // one at a time
    fireEvent.click(screen.getByRole('button', { name: 'What can Ava use?' }));
    for (const [name, change] of [
      ['Ava sees the Stop button', { canStop: true }],
      ['Ava sees the Camera button', { canCamera: true }],
      ['Ava sees the Sound button', { canSound: true }],
    ] as const) {
      expect(screen.getByRole('button', { name }).textContent).toContain('Off');
      fireEvent.click(screen.getByRole('button', { name }));
      expect(fake.editProfile).toHaveBeenLastCalledWith('p1', change);
    }
    // The joystick side: left to start with, a tap moves it right.
    expect(screen.getByRole('button', { name: "Ava's joystick is on the left" }).textContent).toContain(
      'Left',
    );
    fireEvent.click(screen.getByRole('button', { name: "Ava's joystick is on the left" }));
    expect(fake.editProfile).toHaveBeenLastCalledWith('p1', { joystickRight: true });
    fireEvent.click(screen.getByRole('button', { name: 'What can Ava use?' }));
    expect(screen.queryByRole('list', { name: 'What can Ava use?' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'What can Ava use?' }));
    const build = screen.getByRole('button', { name: 'Ava can build courses' });
    expect(build.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(build);
    expect(fake.editProfile).toHaveBeenLastCalledWith('p1', { canBuild: true });
    fireEvent.click(screen.getByRole('button', { name: 'What can Leo use?' }));
    expect(screen.getByRole('button', { name: 'Leo can use Teach' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Leo can use Teach' }).textContent).toContain('On');
    fireEvent.click(screen.getByRole('button', { name: 'Leo can use Teach' }));
    expect(fake.editProfile).toHaveBeenLastCalledWith('p2', { canTeach: false });
  });

  it('sets up a shared tablet, plays from the list, and recovers when Play now fails', async () => {
    const fake = await grownUps();
    tap('📱 Set up a shared tablet (kids pick themselves)');
    await screen.findByRole('region', { name: 'Set up a shared tablet' });
    await waitFor(() => {
      expect(fake.tabletCode).toHaveBeenLastCalledWith(null);
    });
    expect(screen.queryByRole('button', { name: /Play now/ })).toBeNull();
    tap('Done');
    await screen.findByRole('region', { name: 'Grown-ups' });
    fake.playAs.mockResolvedValueOnce({ ok: false, why: 'not-found' });
    fireEvent.click(await screen.findByRole('button', { name: 'Play as Leo' }));
    await screen.findByRole('region', { name: "Who's playing?" });
    fireEvent.click(await screen.findByRole('button', { name: 'Grown-ups' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Play as Leo' }));
    await screen.findByText('Playing as Leo');
  });

  it("a kid's tablet sees no grown-up buttons", async () => {
    const { api, fake } = fakeApi();
    fake.me.mockResolvedValue(ok<Who>({ signedIn: true, email: null, grown_up: false, profile: null }));
    fake.family.mockResolvedValue(ok<Family>({ email: null, grown_up: false, profiles: [] }));
    const { unmount } = render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    await screen.findByText('No players yet. Ask a grown-up to add you.');
    expect(screen.queryByRole('button', { name: '➕ Add a player' })).toBeNull();
    unmount();
    fake.family.mockResolvedValue(ok<Family>({ email: null, grown_up: false, profiles: [ava] }));
    render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    await screen.findByRole('button', { name: 'Ava' });
    expect(screen.queryByRole('button', { name: 'Grown-ups' })).toBeNull();
  });

  it('a tablet joins by typing the code from the sign-in screen', async () => {
    const { api, fake } = fakeApi();
    fake.me.mockResolvedValue(ok<Who>({ signedIn: false }));
    render(
      <AccountGate api={api} place={place()}>
        <Game />
      </AccountGate>,
    );
    fireEvent.click(await screen.findByRole('button', { name: "🔢 Kid's tablet? Enter a family code" }));
    await screen.findByRole('region', { name: 'Join your family' });
    expect(screen.getByText("Type the code from the grown-up's screen.")).toBeTruthy();
    tap('Back');
    fireEvent.click(await screen.findByRole('button', { name: "🔢 Kid's tablet? Enter a family code" }));
    fireEvent.change(await screen.findByLabelText('Family code'), { target: { value: 'k7m3px' } });
    fake.claimCode.mockResolvedValueOnce({ ok: false, why: 'bad-code' });
    tap('🚀 Join');
    expect((await screen.findByRole('alert')).textContent).toContain("That code didn't work");
    fake.me.mockResolvedValue(ok<Who>({ signedIn: true, email: null, grown_up: false, profile: ava }));
    tap('🚀 Join');
    await screen.findByText('Playing as Ava');
    expect(fake.claimCode).toHaveBeenLastCalledWith('k7m3px');
  });

  it("opens from the QR code's link with the code filled in", async () => {
    const { api, fake } = fakeApi();
    const where = place('/pair', '?code=K7M-3PX');
    fake.me.mockResolvedValue(ok<Who>({ signedIn: true, email: null, grown_up: false, profile: leo }));
    render(
      <AccountGate api={api} place={where}>
        <Game />
      </AccountGate>,
    );
    expect(screen.getByText('Tap Join to set this tablet up.')).toBeTruthy();
    expect(screen.getByLabelText('Family code')).toHaveProperty('value', 'K7M-3PX');
    expect(fake.me).not.toHaveBeenCalled();
    tap('🚀 Join');
    await screen.findByText('Playing as Leo');
    expect(where.replace).toHaveBeenCalledWith('/');
    render(
      <AccountGate api={api} place={place('/pair')}>
        <Game />
      </AccountGate>,
    );
    expect(screen.getAllByLabelText('Family code').at(-1)).toHaveProperty('value', '');
    expect(pairUrl('K7M-3PX', 'https://brainlings.example')).toBe(
      'https://brainlings.example/pair?code=K7M-3PX',
    );
  });
});

describe('AccountGate in the browser', () => {
  it('reads the sign-in link from the address bar and tidies it', async () => {
    window.history.replaceState(null, '', '/sign-in?token=from-the-email');
    const { api, fake } = fakeApi();
    render(
      <AccountGate api={api}>
        <Game />
      </AccountGate>,
    );
    tap('✅ Sign in');
    await screen.findByRole('region', { name: 'Grown-ups' });
    expect(fake.verify).toHaveBeenCalledWith('from-the-email');
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
  });
});
