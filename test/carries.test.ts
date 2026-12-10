import { describe, expect, it, vi } from 'vitest';
import { toB64url } from '../src/lib/bytes';
import { cborEncode } from '../src/lib/codec';
import type { PetCase } from '../src/lib/types';

const kv = new Map<string, unknown>();
const cases = new Map<string, Partial<PetCase>>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  changed: () => {},
  db: async () => ({ get: async (_s: string, id: string) => cases.get(id), getAll: async () => [...cases.values()] }),
}));
const pair = async () => {
  const p = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { pk: toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', p.publicKey))), priv: p.privateKey };
};
const [AU, G, R, X] = await Promise.all([pair(), pair(), pair(), pair()]);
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
const ID = '01JA0000000000000000000000', ID2 = '01JB0000000000000000000000', MMID = 'mm:4242';
const lost = { id: ID, au: AU.pk, kind: 'L', st: 'A', url: 'https://misionmascota.org/mascota/ficha/77', mine: 0 } as PetCase;
const noPost = { id: ID2, au: AU.pk, kind: 'L', st: 'A', url: null, mine: 0 } as PetCase;
const imported = { id: MMID, au: 'misionmascota.org', kind: 'F', st: 'A', url: 'https://misionmascota.org/mascota/ficha/4242', mine: 0 } as PetCase;
const NOW = 1_765_000_000_000;

function reset(list: PetCase[]) {
  kv.clear();
  cases.clear();
  for (const c of list) cases.set(c.id, c);
}

describe('carry receipts', () => {
  it('reads the site post id of open lost and found cases only', () => {
    expect(C.sitePetId(lost)).toBe(77);
    expect(C.sitePetId(imported)).toBe(4242);
    expect(C.sitePetId({ ...lost, url: 'https://misionmascota.org/mascota/ficha/77?from=app' })).toBe(77);
    expect(C.sitePetId(noPost)).toBeNull();
    expect(C.sitePetId({ ...lost, kind: 'S' })).toBeNull();
    expect(C.sitePetId({ ...lost, st: 'R' } as PetCase)).toBeNull();
    expect(C.sitePetId({ ...lost, url: 'https://evil.example/mascota/ficha/77' })).toBeNull();
    expect(C.sitePetId({ ...lost, url: 'https://misionmascota.org.evil.example/mascota/ficha/77' })).toBeNull();
  });

  it('giver offers only site-linked cases, never to their author', async () => {
    me = G;
    const o = await C.makeOffer([lost, noPost, imported], R.pk, NOW);
    expect(o![1].map((x) => x[0])).toEqual([ID, MMID]);
    expect(await C.makeOffer([lost], AU.pk, NOW)).toBeNull(); // the receiver wrote it
    expect(await C.makeOffer([lost], G.pk, NOW)).toBeNull(); // myself
    expect((await C.makeOffer([lost, imported], R.pk, NOW, 1))![1]).toHaveLength(1);
  });

  it('receiver co-signs only cases new to it, and the record travels to holders', async () => {
    me = G;
    const offer = await C.makeOffer([lost, imported], R.pk, NOW);
    // R's phone: lost just arrived, imported was already there.
    reset([lost, imported]);
    me = R;
    const made = await C.acceptOffer(offer, [ID], G.pk, NOW);
    expect(made).toHaveLength(1);
    const x = (await C.readCarry(made[0], NOW))!;
    expect(x).toMatchObject({ c: ID, pet: 77, giver: G.pk, receiver: R.pk });
    expect(C.reachOf(ID, await C.loadCarries(NOW))).toBe(1);

    // Back on the giver's phone, which holds the case: kept; on a phone without the case: not.
    reset([lost]);
    me = G;
    expect(await C.applyCarries(made, NOW)).toBe(1);
    expect(await C.applyCarries(made, NOW)).toBe(0); // once
    expect(C.myTally(G.pk, await C.loadCarries(NOW))).toEqual({ cases: 1, phones: 1 });
    reset([]);
    expect(await C.applyCarries(made, NOW)).toBe(0);
  });

  it('refuses an offer from another key than the one that proved itself, or a forged half', async () => {
    me = G;
    const offer = (await C.makeOffer([lost], R.pk, NOW))!;
    reset([lost]);
    me = R;
    expect(await C.acceptOffer(offer, [ID], X.pk, NOW)).toHaveLength(0); // X claims G's half
    const forged: typeof offer = [offer[0], [[ID, new Uint8Array(64)]]];
    expect(await C.acceptOffer(forged, [ID], G.pk, NOW)).toHaveLength(0);
    expect(await C.acceptOffer(offer, [], G.pk, NOW)).toHaveLength(0); // not new to me
    expect(await C.acceptOffer(offer, [ID], G.pk, NOW + 21 * 86_400_000)).toHaveLength(0); // stale week
  });

  it('a receiver cannot name a giver who never signed', async () => {
    reset([lost]);
    me = R;
    const t = C.carryTuple({ c: ID, pet: 77, giver: G.pk, receiver: R.pk, week: '2025-W49' });
    const s = new Uint8Array(await crypto.subtle.sign('Ed25519', R.priv, cborEncode(t) as Uint8Array<ArrayBuffer>));
    expect(await C.readCarry([t, s, s], NOW)).toBeNull();
    expect(await C.applyCarries([[t, s, s]], NOW)).toBe(0);
  });

  it('drops records whose post changed or for blocked keys', async () => {
    me = G;
    const offer = await C.makeOffer([lost], R.pk, NOW);
    reset([lost]);
    me = R;
    const made = await C.acceptOffer(offer, [ID], G.pk, NOW);
    reset([{ ...lost, url: 'https://misionmascota.org/mascota/ficha/78' }]);
    me = AU;
    expect(await C.applyCarries(made, NOW)).toBe(0);
    reset([lost]);
    kv.set('blocked', [G.pk]);
    expect(await C.applyCarries(made, NOW)).toBe(0);
  });

  it('caps per case, keeping records near me first', () => {
    const mk = (i: number, c = ID, giver = 'g', receiver = `r${i}`): import('../src/lib/carries').Carry =>
      ({ k: `${c}|${receiver}`, c, pet: 1, giver, receiver, week: '2025-W40', w: [[], new Uint8Array(), new Uint8Array()] });
    const list = Array.from({ length: C.MAX_PER_CASE + 5 }, (_, i) => mk(i));
    list.push(mk(999, ID, 'ME'));
    const kept = C.capCarries(list, 'ME', new Set());
    expect(kept).toHaveLength(C.MAX_PER_CASE);
    expect(kept[0].giver).toBe('ME');
  });
});

describe('reunion credit', () => {
  it('tells me once about each case I passed on that went home', async () => {
    reset([]);
    const mk = (c: string, giver: string): import('../src/lib/carries').Carry =>
      ({ k: `${c}|r`, c, pet: 1, giver, receiver: 'r', week: '2025-W40', w: [[], new Uint8Array(), new Uint8Array()] });
    const list = [mk(ID, G.pk), mk(ID2, X.pk)];
    const home = [{ ...lost, st: 'R', name: 'Toby' }, { ...noPost, st: 'R' }] as PetCase[];
    expect(C.movedAndReunited(G.pk, list, home)).toEqual([ID]);
    expect(C.movedAndReunited(G.pk, list, [{ ...lost, st: 'R', mine: 1 }] as PetCase[])).toEqual([]); // my own case: not a credit
    const said: string[] = [];
    await Promise.all([
      C.creditReunions(G.pk, list, home, (t) => said.push(t)),
      C.creditReunions(G.pk, list, home, (t) => said.push(t)), // a burst of reloads
    ]);
    expect(said).toEqual(['Toby que ayudaste a mover volvió a casa. ¡Gracias por pasarlo!']);
  });
});
