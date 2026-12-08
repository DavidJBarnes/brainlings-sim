import { describe, expect, it, vi } from 'vitest';
import { AccountApi, FAILURE_TEXT, type FetchLike } from './api';

const res = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
const profile = {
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

/** An API whose fetch answers `status`/`body`, recording calls. */
function api(status: number, body?: unknown) {
  const fetcher = vi.fn<FetchLike>(() => Promise.resolve(res(status, body)));
  return { api: new AccountApi(fetcher), fetcher };
}
const offline = new AccountApi(() => Promise.reject(new Error('down')));

describe('AccountApi: IQ (#188)', () => {
  it("reads the family's IQ chart, and says when it can't", async () => {
    const chart = [
      { profile: 'p1', name: 'Blip', colour: '#3fa7ff', history: [{ iq: 3, lessons: 1, at: 'x' }] },
    ];
    const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
    const a = new AccountApi(fetcher);
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify(chart)));
    expect(await a.familyIq()).toEqual({ ok: true, value: chart });
    fetcher.mockResolvedValueOnce(new Response('nope'));
    expect((await a.familyIq()).ok).toBe(false);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect((await a.familyIq()).ok).toBe(false);
  });
});

describe('AccountApi', () => {
  it('asks who is here', async () => {
    expect(await api(401).api.me()).toEqual({ ok: true, value: { signedIn: false } });
    expect(await api(200, { email: 'a@b.c', grown_up: true, profile: null }).api.me()).toEqual({
      ok: true,
      value: { signedIn: true, email: 'a@b.c', grown_up: true, profile: null },
    });
    // A kid's tablet never gets the parent's email.
    expect(await api(200, { email: null, grown_up: false, profile }).api.me()).toEqual({
      ok: true,
      value: { signedIn: true, email: null, grown_up: false, profile },
    });
    expect(await api(500).api.me()).toEqual({ ok: false, why: 'offline' });
    expect(await offline.me()).toEqual({ ok: false, why: 'offline' });
  });

  it('reads the family', async () => {
    const { api: a, fetcher } = api(200, { email: 'a@b.c', grown_up: true, profiles: [profile] });
    expect(await a.family()).toEqual({
      ok: true,
      value: { email: 'a@b.c', grown_up: true, profiles: [profile] },
    });
    expect(fetcher).toHaveBeenCalledWith(
      '/api/family',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );
    expect(await api(401).api.family()).toEqual({ ok: false, why: 'not-found' });
    expect(await offline.family()).toEqual({ ok: false, why: 'offline' });
  });

  it('signs in with an email link', async () => {
    const { api: a, fetcher } = api(202);
    expect(await a.requestLink('a@b.c')).toEqual({ ok: true, value: null });
    expect(fetcher.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ email: 'a@b.c' }));
    expect(await api(400).api.requestLink('x')).toEqual({ ok: false, why: 'bad-email' });
    expect(await api(429).api.requestLink('x')).toEqual({ ok: false, why: 'too-many' });
    // The email couldn't go out: say so, not "can't reach Brainlings" (#127).
    expect(await api(503).api.requestLink('x')).toEqual({ ok: false, why: 'mail-failed' });
    expect(FAILURE_TEXT['mail-failed']).toContain("couldn't send the email");
    expect(await api(500).api.requestLink('x')).toEqual({ ok: false, why: 'offline' });
    expect(await offline.requestLink('x')).toEqual({ ok: false, why: 'offline' });
    expect(await api(204).api.verify('t')).toEqual({ ok: true, value: null });
    expect(await api(400).api.verify('t')).toEqual({ ok: false, why: 'bad-link' });
    expect(await api(500).api.verify('t')).toEqual({ ok: false, why: 'offline' });
    expect(await offline.verify('t')).toEqual({ ok: false, why: 'offline' });
    expect(await api(204).api.signOut()).toEqual({ ok: true, value: null });
    expect(await offline.signOut()).toEqual({ ok: false, why: 'offline' });
  });

  it('manages profiles and picture codes', async () => {
    expect(await api(201, profile).api.addProfile('Ava', '#3fa7ff', [1, 2, 3])).toEqual({
      ok: true,
      value: profile,
    });
    expect(await api(409).api.addProfile('Ava', '#3fa7ff', [1, 2, 3])).toEqual({ ok: false, why: 'taken' });
    expect(await api(400).api.addProfile('Ava', '#3fa7ff', [1])).toEqual({ ok: false, why: 'offline' });
    expect(await offline.addProfile('Ava', '#3fa7ff', [1])).toEqual({ ok: false, why: 'offline' });
    const { api: a, fetcher } = api(204);
    expect(await a.editProfile('p1', { name: 'Avery' })).toEqual({ ok: true, value: null });
    await a.editProfile('p1', {
      canBuild: true,
      canTeach: false,
      canStop: true,
      canCamera: false,
      canSound: true,
    });
    expect(fetcher).toHaveBeenLastCalledWith(
      '/api/profiles/p1',
      expect.objectContaining({
        body: JSON.stringify({
          can_build: true,
          can_teach: false,
          can_stop: true,
          can_camera: false,
          can_sound: true,
        }),
      }),
    );
    expect(fetcher).toHaveBeenCalledWith('/api/profiles/p1', expect.objectContaining({ method: 'PATCH' }));
    expect(await api(404).api.editProfile('p1', { code: [1, 2, 3] })).toEqual({ ok: false, why: 'taken' });
    expect(await api(500).api.editProfile('p1', {})).toEqual({ ok: false, why: 'offline' });
    expect(await offline.editProfile('p1', {})).toEqual({ ok: false, why: 'offline' });
    expect(await api(204).api.removeProfile('p1')).toEqual({ ok: true, value: null });
    expect(await api(404).api.removeProfile('p1')).toEqual({ ok: false, why: 'not-found' });
    expect(await api(500).api.removeProfile('p1')).toEqual({ ok: false, why: 'offline' });
    expect(await offline.removeProfile('p1')).toEqual({ ok: false, why: 'offline' });
    expect(await api(204).api.unlock('p1', [1, 2, 3])).toEqual({ ok: true, value: null });
    expect(await api(401).api.unlock('p1', [1, 2, 3])).toEqual({ ok: false, why: 'wrong-code' });
    expect(await api(500).api.unlock('p1', [1, 2, 3])).toEqual({ ok: false, why: 'offline' });
    expect(await offline.unlock('p1', [1, 2, 3])).toEqual({ ok: false, why: 'offline' });
    expect(await api(204).api.lock()).toEqual({ ok: true, value: null });
    expect(await offline.lock()).toEqual({ ok: false, why: 'offline' });
    expect(Object.keys(FAILURE_TEXT)).toHaveLength(10);
  });

  it("downloads and deletes the family's data", async () => {
    const download = api(200, { parent_email: 'mum@example.com' });
    expect(await download.api.exportFamily()).toEqual({
      ok: true,
      value: '{"parent_email":"mum@example.com"}',
    });
    expect(download.fetcher).toHaveBeenCalledWith(
      '/api/family/export',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(await api(401).api.exportFamily()).toEqual({ ok: false, why: 'offline' });
    expect(await offline.exportFamily()).toEqual({ ok: false, why: 'offline' });
    const del = api(204);
    expect(await del.api.deleteFamily('mum@example.com')).toEqual({ ok: true, value: null });
    expect(del.fetcher).toHaveBeenCalledWith(
      '/api/family/delete',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'mum@example.com' }) }),
    );
    expect(await api(400).api.deleteFamily('dad@example.com')).toEqual({ ok: false, why: 'wrong-email' });
    expect(await api(500).api.deleteFamily('mum@example.com')).toEqual({ ok: false, why: 'offline' });
    expect(await offline.deleteFamily('mum@example.com')).toEqual({ ok: false, why: 'offline' });
  });

  it("sets up kids' tablets and lets a grown-up play as a kid", async () => {
    const made = api(201, { code: 'K7M-3PX', minutes: 10 });
    expect(await made.api.tabletCode('p1')).toEqual({ ok: true, value: { code: 'K7M-3PX', minutes: 10 } });
    expect(made.fetcher).toHaveBeenCalledWith(
      '/api/pairings',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ profile_id: 'p1' }) }),
    );
    const shared = api(201, { code: 'AAA-BBB', minutes: 10 });
    await shared.api.tabletCode(null);
    expect(shared.fetcher).toHaveBeenCalledWith('/api/pairings', expect.objectContaining({ body: '{}' }));
    expect(await api(404).api.tabletCode('p9')).toEqual({ ok: false, why: 'not-found' });
    expect(await api(403).api.tabletCode('p1')).toEqual({ ok: false, why: 'offline' });
    expect(await offline.tabletCode('p1')).toEqual({ ok: false, why: 'offline' });
    const claim = api(204);
    expect(await claim.api.claimCode('k7m 3px')).toEqual({ ok: true, value: null });
    expect(claim.fetcher).toHaveBeenCalledWith(
      '/api/pairings/claim',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ code: 'k7m 3px' }) }),
    );
    expect(await api(400).api.claimCode('x')).toEqual({ ok: false, why: 'bad-code' });
    expect(await api(429).api.claimCode('x')).toEqual({ ok: false, why: 'too-many' });
    expect(await api(500).api.claimCode('x')).toEqual({ ok: false, why: 'offline' });
    expect(await offline.claimCode('x')).toEqual({ ok: false, why: 'offline' });
    const play = api(204);
    expect(await play.api.playAs('p1')).toEqual({ ok: true, value: null });
    expect(play.fetcher).toHaveBeenCalledWith(
      '/api/profiles/p1/play',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(await api(404).api.playAs('p9')).toEqual({ ok: false, why: 'not-found' });
    expect(await api(500).api.playAs('p1')).toEqual({ ok: false, why: 'offline' });
    expect(await offline.playAs('p1')).toEqual({ ok: false, why: 'offline' });
  });
});
