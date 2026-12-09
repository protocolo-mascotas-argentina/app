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

const { flushSightings } = await import('../src/lib/sightings');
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

beforeEach(() => {
  kv.clear();
  sent = [];
  sightingsOn = true;
  gate = null;
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/app-cases/config')) return Response.json({ accepting: true, sightings: sightingsOn });
    if (gate) await gate;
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
});
