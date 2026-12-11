import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PetCase } from '../src/lib/types';

const kv = new Map<string, unknown>();
const cases = new Map<string, Partial<PetCase>>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? structuredClone(kv.get(k)) : d), // like db.ts: a stored null stays null
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  changed: () => {},
  db: async () => ({ get: async (_s: string, id: string) => cases.get(id), getAll: async () => [...cases.values()] }),
}));
const SALT = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
vi.mock('../src/lib/publish', () => ({ siteConfig: async () => ({ stats: true, stats_salt: { id: '2026', s: SALT } }) }));
vi.mock('../src/lib/attest', () => ({ loadMyAtt: async () => null }));
vi.mock('../src/lib/contacts', () => ({ loadContacts: async () => ({ a: {}, b: {} }) }));
vi.mock('../src/lib/receipts', async () => ({ ...(await vi.importActual<object>('../src/lib/receipts')), loadMine: async () => ({ x: 1, y: 2 }) }));
vi.mock('../src/lib/version', () => ({ VERSION: '9.9.9' }));
vi.mock('../src/lib/mm', () => ({ MM_API: 'https://mm.test/api/v1' }));

const S = await import('../src/lib/stats');
const { fromB64url } = await import('../src/lib/bytes');

const c = (id: string, o: Partial<PetCase> = {}) => ({ id, kind: 'L', st: 'A', src: 'peer', mine: 0, watch: 0, rx: 1, lat: null, lng: null, state: null, url: null, ...o }) as PetCase;
const DAY1 = new Date(2026, 11, 10, 12).getTime();
const DAY2 = new Date(2026, 11, 11, 9).getTime();

describe('stats helpers', () => {
  it('encodes geohashes', () => {
    expect(S.geohash(57.64911, 10.40744, 6)).toBe('u4pruy');
    expect(S.geohash(-34.6037, -58.3816)).toBe('69y7');
  });

  it('locates from the zone, else my cases, else what I hold, else nowhere', () => {
    const zone = { mode: 'radius' as const, lat: -34.6, lng: -58.38, r: 30, state: 'Buenos Aires' };
    expect(S.locate(zone, [])).toEqual({ p: 'Buenos Aires', c: '69y7', s: 'zone' });
    expect(S.locate({ mode: 'province', state: 'Córdoba', r: 50 }, [])).toEqual({ p: 'Córdoba', c: null, s: 'zone' });
    const all = { mode: 'all' as const, r: 50 };
    const held = [c('1', { lat: -31.4, lng: -64.18, state: 'Córdoba' }), c('2', { lat: -31.5, lng: -64.2, state: 'Córdoba' })];
    expect(S.locate(all, held)?.s).toBe('derived');
    expect(S.locate(all, [...held, c('3', { mine: 1, lat: -34.6, lng: -58.38, state: 'CABA' })])).toEqual({ p: 'CABA', c: '69y7', s: 'own' });
    expect(S.locate(all, [c('4')])).toBeNull();
  });

  it('tells platforms apart and nothing finer', () => {
    expect(S.osOf('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('android');
    expect(S.osOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('ios');
    expect(S.osOf('Mozilla/5.0 (X11; Linux x86_64)')).toBe('desktop');
  });

  it('hashes case IDs with the salt, 8 bytes', async () => {
    const salt = fromB64url(SALT);
    const h = await S.hashId(salt, '01JA0000000000000000000000');
    expect(fromB64url(h)).toHaveLength(8);
    expect(await S.hashId(salt, 'mm:4242')).toBe('YPS7JyW46tc'); // same in AppStatsTest (site)
    expect(await S.hashId(salt, '01JA0000000000000000000000')).toBe(h);
    expect(await S.hashId(new Uint8Array(32), '01JA0000000000000000000000')).not.toBe(h);
  });

  it('builds a report from the day and a picture of the phone', () => {
    const d = S.blankDay('2026-12-10');
    d.peers = ['k1', 'k2'];
    d.a = [['x', 'peer', 'F', 'rtc'], ['y', 'me', 'L', 'me']];
    const cs = [c('x', { kind: 'F' }), c('y', { src: 'me', mine: 1, url: 'https://misionmascota.org/mascota/ficha/1', watch: 1 }), c('z', { st: 'R' })];
    const r = S.buildReport(d, { cases: cs, area: { mode: 'all', r: 50 }, volunteer: true, contacts: 3, att: false, met: true, full: true, ua: 'Android', pwa: 1, notif: 'granted' });
    expect(r.n).toMatchObject({ peers: 2, contacts: 3, att: 0, met: 1, pub: 1 });
    expect(r.c.held).toEqual({ peer: { F: 1 }, me: { L: 1 } });
    expect(r.c.received).toBe(1);
    expect(r.e).toMatchObject({ followed: 1, volunteer: 1, family: 1, keeper: 0 });
    expect(r.w?.map((x) => x[0]).sort()).toEqual(['x', 'y']);
    expect(r).not.toHaveProperty('g');
  });
});

describe('daily reports', () => {
  beforeEach(async () => {
    kv.clear();
    cases.clear();
    await S.setStatsOn(true);
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  it('counts through the day, closes it on the next, and sends hashed IDs once told', async () => {
    vi.setSystemTime(DAY1);
    cases.set('a', c('a'));
    await S.countOpen(DAY1);
    await S.countSync('conexión directa', 4, 'peerkey');
    await S.countArrivals([cases.get('a') as PetCase], 'rtc');
    await S.countArrivals([cases.get('a') as PetCase], 'rtc'); // same case twice in a day: once
    await S.countVote();

    vi.setSystemTime(DAY2);
    const fetch = vi.fn(async (_u: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ done: body.reports.map((r: { d: string }) => r.d) }));
    });
    vi.stubGlobal('fetch', fetch);
    expect(await S.pushStats(DAY2)).toBe(0); // not told yet: nothing leaves
    expect(fetch).not.toHaveBeenCalled();

    await S.markTold();
    expect(await S.pushStats(DAY2)).toBe(1);
    const body = JSON.parse(fetch.mock.calls[0][1].body as string);
    expect(body.salt).toBe('2026');
    expect(body.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const r = body.reports[0];
    expect(r.d).toBe('2026-12-10');
    expect(r.n.sync).toEqual({ qr: 0, rtc: 1, file: 0, link: 0 });
    expect(r.n.peers).toBe(1);
    expect(r.c.sent).toBe(4);
    expect(r.e.votes).toBe(1);
    expect(r.a).toHaveLength(1);
    expect(r.a[0][0]).toBe(await S.hashId(fromB64url(SALT), 'a'));
    expect(r.a[0].slice(1)).toEqual(['peer', 'L', 'rtc']);
    expect(r.w).toHaveLength(1); // first report of the week carries the full set
    expect(JSON.stringify(body)).not.toContain('peerkey');
    expect((await S.preview()).queued).toHaveLength(0);
  });

  it('keeps 30 days at most while offline', async () => {
    for (let i = 0; i < 35; i++) await S.countOpen(DAY1 + i * 86_400_000);
    expect((await S.preview()).queued).toHaveLength(S.MAX_QUEUE);
  });

  it('off counts nothing and forgets what it had', async () => {
    await S.countOpen(DAY1);
    await S.countOpen(DAY2);
    await S.setStatsOn(false);
    await S.countVote();
    const p = await S.preview();
    expect(p.queued).toHaveLength(0);
    expect(p.today).toBeNull();
    expect(kv.get('stats:id') ?? null).toBeNull();

    // On again: starts clean, with a new ID.
    await S.setStatsOn(true);
    await S.countOpen(DAY1);
    await S.countOpen(DAY2);
    expect((await S.preview()).queued).toHaveLength(1);
  });
});
