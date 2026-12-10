import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PetCase } from '../src/lib/types';

const kv = new Map<string, unknown>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  getBlob: async () => null,
}));
vi.mock('../src/lib/identity', () => ({
  identity: async () => ({ pk: 'K' }),
  sign: async () => new Uint8Array([1]),
}));

let linked = false;
vi.mock('../src/lib/staff', () => ({
  cosign: async () => (linked ? { ak: 'A'.repeat(43), asig: 'S'.repeat(86) } : null),
}));

const { flushSightings, resendSighting, RESEND_GAP, getSentSighting, refreshSighting, ARCHIVE_AFTER } = await import('../src/lib/sightings');
const { siteConfig } = await import('../src/lib/publish');

const DAY = 86400000;
const seen = (id: string): PetCase => ({
  id, kind: 'S', st: 'A', sp: 'D', name: null, sex: 'U', size: 3, coat: 1, pat: null, colors: ['#8B4513'], breed: null,
  desc: 'Suelta', date: new Date().toISOString().slice(0, 10), state: 'Buenos Aires', city: 'La Plata', zone: null,
  lat: null, lng: null, photo: new Uint8Array([1, 2, 3]), pd: null, photoUrl: null, hd: null, hdd: null, hdUrl: null,
  ph: null, contact: null, url: null, v: 1, t: Date.now(), exp: Date.now() + 80 * DAY, au: 'K', sig: null,
  collar: 'N', collarHex: null, hops: 0, src: 'me', mine: 1, watch: 0, rx: 0,
});

let sent: string[];
let sightingsOn: boolean;
let gate: Promise<void> | null;
let reply: (() => Response) | null;

beforeEach(() => {
  kv.clear();
  linked = false;
  sent = [];
  sightingsOn = true;
  gate = null;
  reply = null;
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/app-cases/config')) return Response.json({ accepting: true, sightings: sightingsOn });
    if (gate) await gate;
    if (reply) return reply();
    sent.push(JSON.parse((init!.body as FormData).get('case') as string).id);
    return Response.json({ id: sent.length }, { status: 201 });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('flushing sightings', () => {
  it('sends a case saved while another run is busy, right after it', async () => {
    let open!: () => void;
    gate = new Promise((r) => (open = r));
    const first = flushSightings([seen('A')], true);
    await new Promise((r) => setTimeout(r, 0));
    const second = flushSightings([seen('B')], true); // saved mid-run: not in the first run's list
    open();
    expect(await first).toBe(2);
    expect(await second).toBe(2);
    expect(sent).toEqual(['A', 'B']);
  });

  it('asks the site again once its answer is old', async () => {
    const t = Date.now() + 365 * DAY; // past any earlier test's cache
    sightingsOn = false;
    expect((await siteConfig(t))?.sightings).toBe(false);
    sightingsOn = true;
    expect((await siteConfig(t + 60_000))?.sightings).toBe(false); // still fresh
    expect((await siteConfig(t + 11 * 60_000))?.sightings).toBe(true);
  });

  it('sends by hand once, then says it is already there without asking the site again', async () => {
    const r1 = await resendSighting(seen('C'), true);
    expect(r1).toMatchObject({ ok: true, already: false });
    const r2 = await resendSighting(seen('C'), true);
    expect(r2).toMatchObject({ ok: true, already: true });
    expect(sent).toEqual(['C']);
  });

  it('waits a minute between tries by hand and returns every reason the site gives', async () => {
    reply = () => Response.json({ message: 'x', errors: { photos: ['La foto es muy chica.'], 'case.date': ['Fecha inválida.'] } }, { status: 422 });
    const t = Date.now();
    const r1 = await resendSighting(seen('D'), true, t);
    expect(r1).toEqual({ ok: false, reasons: ['La foto es muy chica.', 'Fecha inválida.'] });
    const r2 = await resendSighting(seen('D'), true, t + 5_000);
    expect(r2).toMatchObject({ ok: false, wait: 55 });
    reply = null;
    const r3 = await resendSighting(seen('D'), true, t + RESEND_GAP);
    expect(r3).toMatchObject({ ok: true, already: false });
  });

  it('says what keeps a case from going, without asking the site', async () => {
    const r = await resendSighting({ ...seen('E'), photo: null, lat: null, city: null }, true);
    expect(r).toEqual({ ok: false, reasons: ['Agregá una foto del animal.', 'Marcá el lugar en el mapa o escribí la localidad.'] });
    expect(await resendSighting(seen('E'), false)).toMatchObject({ ok: false });
    expect(sent).toEqual([]);
  });

  it('waits for a flush on the same case instead of sending it twice', async () => {
    let open!: () => void;
    gate = new Promise((r) => (open = r));
    const run = flushSightings([seen('F')], true);
    await new Promise((r) => setTimeout(r, 0));
    const byHand = resendSighting(seen('F'), true);
    open();
    await run;
    expect(await byHand).toMatchObject({ ok: true, already: true });
    expect(sent).toEqual(['F']);
  });

  it('a linked phone co-signs with its account key and keeps where the site put it', async () => {
    linked = true;
    let form: FormData | null = null;
    reply = () => Response.json({ id: 9, status: 'received', review: 'trusted' }, { status: 201 });
    const realFetch = fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/app-sightings')) form = init!.body as FormData;
      return realFetch(url, init);
    });
    expect(await resendSighting(seen('G'), true)).toMatchObject({ ok: true, sent: { id: 9, review: 'trusted' } });
    expect(form!.get('ak')).toBe('A'.repeat(43));
    expect(form!.get('asig')).toBe('S'.repeat(86));
  });

  it('a refused account signature is tried again later, not kept as a refusal', async () => {
    linked = true;
    reply = () => Response.json({ message: 'x', errors: { asig: ['La firma de tu cuenta no coincide.'] } }, { status: 422 });
    expect(await flushSightings([seen('H')], true)).toBe(0);
    expect(await getSentSighting('H')).toBeNull();
  });

  it('asks where a pending sighting stands, at most every few minutes', async () => {
    reply = () => Response.json({ id: 5, review: 'pending' }, { status: 201 });
    await resendSighting(seen('I'), true);
    let asked = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/app-sightings/status')) asked++;
      return Response.json({ sightings: [{ id: 5, review: 'approved' }] });
    });
    expect((await refreshSighting('I'))?.review).toBe('pending'); // just sent: too soon
    expect(asked).toBe(0);
    expect((await refreshSighting('I', Date.now() + 11 * 60_000))?.review).toBe('approved');
    expect(asked).toBe(1);
    expect((await refreshSighting('I', Date.now() + 60 * 60_000))?.review).toBe('approved'); // settled: not asked again
    expect(asked).toBe(1);
  });

  it('learns once a settled sighting is archived, only when it is old enough, and stops asking', async () => {
    reply = () => Response.json({ id: 6, review: 'trusted' }, { status: 201 });
    await resendSighting(seen('J'), true);
    let asked = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/app-sightings/status')) asked++;
      return Response.json({ sightings: [{ id: 6, status: 'archived', review: null }] });
    });
    const t = Date.now();
    expect((await refreshSighting('J', t + 10 * DAY))?.archived).toBeUndefined(); // too young to be pruned
    expect(asked).toBe(0);
    const r = await refreshSighting('J', t + ARCHIVE_AFTER + DAY);
    expect(r).toMatchObject({ archived: true, review: 'trusted' });
    expect(asked).toBe(1);
    await refreshSighting('J', t + ARCHIVE_AFTER + 10 * DAY);
    expect(asked).toBe(1);
  });

  it('a case the site already archived answers archived when sent again', async () => {
    reply = () => Response.json({ id: 7, status: 'archived', review: null }, { status: 200 });
    const r = await resendSighting(seen('K'), true);
    expect(r).toMatchObject({ ok: true, sent: { id: 7, archived: true } });
    expect((await getSentSighting('K'))?.archived).toBe(true);
  });
});
