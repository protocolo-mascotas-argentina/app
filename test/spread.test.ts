import { describe, expect, it, vi } from 'vitest';
import { toB64url } from '../src/lib/bytes';
import type { PetCase } from '../src/lib/types';

const kv = new Map<string, unknown>();
const cases = new Map<string, Partial<PetCase>>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? structuredClone(kv.get(k)) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  changed: () => {},
  db: async () => ({ get: async (_s: string, id: string) => cases.get(id), getAll: async () => [...cases.values()] }),
}));
vi.mock('../src/lib/publish', () => ({ siteConfig: async () => ({ carries: true }) }));
const pair = async () => {
  const p = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { pk: toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', p.publicKey))), priv: p.privateKey };
};
const [ME, G, R, W] = await Promise.all([pair(), pair(), pair(), pair()]);
let me = G;
vi.mock('../src/lib/identity', async () => {
  const real = await vi.importActual<typeof import('../src/lib/identity')>('../src/lib/identity');
  return {
    identity: async () => me,
    sign: async (d: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', me.priv, d as Uint8Array<ArrayBuffer>)),
    verify: real.verify,
  };
});
const C = await import('../src/lib/carries');
const Rc = await import('../src/lib/receipts');
const S = await import('../src/lib/spread');
const MINE = '01JA0000000000000000000000', OTHER = 'mm:4242';
const mine = { id: MINE, au: ME.pk, kind: 'L', st: 'A', url: 'https://misionmascota.org/mascota/ficha/77', mine: 1 } as PetCase;
const other = { id: OTHER, au: 'misionmascota.org', kind: 'F', st: 'A', url: 'https://misionmascota.org/mascota/ficha/4242', mine: 0 } as PetCase;

/** G passes both cases to R; the records end on my phone, where W's meeting receipt about R travels in R's bundle. */
async function setup() {
  kv.clear();
  cases.clear();
  cases.set(MINE, mine);
  cases.set(OTHER, other);
  me = G;
  const offer = await C.makeOffer([mine, other], R.pk);
  me = R;
  const made = await C.acceptOffer(offer, [MINE, OTHER], G.pk);
  me = W;
  const met = await Rc.makeReceipt(R.pk);
  me = ME;
  kv.delete('carryReceipts');
  await C.applyCarries(made);
  kv.set('bundles', { [R.pk]: { r: [met], w: met[0][4] } });
}

describe('carry receipts to the site', () => {
  it('sends only receipts about my own cases with the setting off, all of them with it on, and the receivers meetings', async () => {
    await setup();
    const off = await S.pending(false, ME.pk);
    expect(off.carries.map((x) => x.c)).toEqual([MINE]);
    expect(off.meetings).toHaveLength(1); // W met R
    const on = await S.pending(true, ME.pk);
    expect(on.carries.map((x) => x.c).sort()).toEqual([OTHER, MINE].sort());
  });

  it('marks what the site took and does not send it again', async () => {
    await setup();
    const bodies: { carries: unknown[]; meetings: unknown[] }[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ done: [], rejected: 0, lit: 2 }), { status: 200 });
    });
    expect(await S.pushCarries(true, ME.pk)).toBe(2);
    expect(bodies[0].carries).toHaveLength(2);
    expect(bodies[0].meetings).toHaveLength(1);
    expect(await S.pending(true, ME.pk)).toEqual({ carries: [], meetings: [] });
    expect(await S.pushCarries(true, ME.pk)).toBe(0);
    expect(bodies).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('wires are the exact bytes both phones signed', async () => {
    await setup();
    const [x] = await C.loadCarries();
    const w = S.toSpreadWire(x);
    expect(w.g).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(w.r).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(w.t.length).toBeLessThan(400); // StoreAppCarriesRequest: carries.*.t max 400
  });
});

describe('what the network did on the wall', () => {
  it('asks only about posts I passed on, with no key, and counts those that went up', async () => {
    await setup();
    me = G; // G passed both cases to R
    let sent: unknown;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ pets: { '77': { lit: 3, bumped_at: '2026-12-10T12:00:00+00:00' }, '4242': { lit: 0, bumped_at: null } } }), { status: 200 });
    });
    const wall = await S.pullWall(G.pk);
    expect((sent as { pets: number[] }).pets.sort((a, b) => a - b)).toEqual([77, 4242]);
    expect(JSON.stringify(sent)).not.toContain(G.pk);
    expect(S.wentUp(wall)).toBe(1);
    expect(await S.loadWall()).toEqual(wall);
    expect(await S.pullWall(ME.pk)).toEqual({}); // I passed nothing on: no request
    vi.unstubAllGlobals();
  });
});
