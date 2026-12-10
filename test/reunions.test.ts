import { describe, expect, it, vi } from 'vitest';
import { toB64url } from '../src/lib/bytes';
import type { PetCase } from '../src/lib/types';

const kv = new Map<string, unknown>();
const cases = new Map<string, Partial<PetCase>>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  changed: () => {},
  db: async () => ({ get: async (_s: string, id: string) => cases.get(id) }),
}));
const pair = async () => {
  const p = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { pk: toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', p.publicKey))), priv: p.privateKey };
};
const [A, B, C] = await Promise.all([pair(), pair(), pair()]);
let me = A;
vi.mock('../src/lib/identity', async () => {
  const real = await vi.importActual<typeof import('../src/lib/identity')>('../src/lib/identity');
  return {
    identity: async () => me,
    sign: async (d: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', me.priv, d as Uint8Array<ArrayBuffer>)),
    verify: real.verify,
  };
});
const R = await import('../src/lib/reunions');
const LOST = '01JA0000000000000000000000', FOUND = '01JB0000000000000000000000';
const lost = { id: LOST, au: A.pk, kind: 'L' } as PetCase;
const found = { id: FOUND, au: B.pk, kind: 'F' } as PetCase;
const NOW = 1_765_000_000_000;

describe('co-signed reunions', () => {
  it('pairs a lost case with a found or seen one by someone else, never with a site post or myself', () => {
    expect(R.canPair(lost, found, A.pk, 'MM')).toBe(true);
    expect(R.canPair(lost, { ...found, kind: 'L' }, A.pk, 'MM')).toBe(false);
    expect(R.canPair(lost, { ...found, au: 'MM' }, A.pk, 'MM')).toBe(false);
    expect(R.canPair(lost, { ...found, au: A.pk }, A.pk, 'MM')).toBe(false);
  });

  it('starts half-signed, travels, and counts once the other side confirms', async () => {
    kv.clear();
    me = A;
    const r = await R.startReunion(lost, found, NOW);
    expect(R.confirmed(r)).toBe(false);
    expect(R.waitingForMe([r], B.pk, [])).toHaveLength(1);
    expect(R.waitingForMe([r], B.pk, [r.p])).toHaveLength(0); // said no
    expect(R.waitingForMe([r], A.pk, [])).toHaveLength(0); // already mine

    // On B's phone, which holds only the found case.
    const wire = r.w;
    kv.clear();
    cases.clear();
    cases.set(FOUND, found);
    expect(await R.applyReunions([wire], NOW)).toBe(1);
    me = B;
    const done = await R.confirmReunion(r.p, NOW);
    expect(done && R.confirmed(done)).toBe(true);
    expect(R.reunionsOf(A.pk, [done!])).toHaveLength(1);

    // Back on A's phone: the second signature merges into A's record.
    kv.clear();
    kv.set('reunions', { [r.p]: wire });
    cases.set(LOST, lost);
    expect(await R.applyReunions([done!.w], NOW)).toBe(1);
    expect(R.confirmed((await R.loadReunions(NOW))[0])).toBe(true);
    expect(await R.applyReunions([done!.w], NOW)).toBe(0); // nothing new
  });

  it('refuses a record whose held case was written by another key, or a forged signature', async () => {
    kv.clear();
    cases.clear();
    me = C; // C pretends to own the found case
    const t = R.reunionTuple({ a: LOST, b: FOUND, auA: A.pk, auB: C.pk, t: NOW });
    const { cborEncode } = await import('../src/lib/codec');
    const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', C.priv, cborEncode(t) as Uint8Array<ArrayBuffer>));
    cases.set(FOUND, found);
    expect(await R.applyReunions([[t, null, sig]], NOW)).toBe(0);
    expect(await R.readReunion([t, sig, null], NOW)).toBeNull(); // C's signature in A's place
  });

  it('credits "Puede ser" votes cast before a confirmed reunion', async () => {
    me = A;
    kv.clear();
    const r = await R.startReunion(lost, found, NOW);
    me = B;
    cases.set(LOST, lost);
    const done = (await R.confirmReunion(r.p, NOW))!;
    const v = (val: 1 | -1, t: number) => ({ p: r.p, a: r.a, b: r.b, val, t, au: C.pk, sig: new Uint8Array(64), mine: 0 as const, rx: t });
    expect(R.rightVotes(C.pk, [v(1, NOW - 1000), v(-1, NOW - 500), v(1, NOW + 1000)], [done])).toBe(1);
    expect(R.rightVotes(C.pk, [v(1, NOW - 1000)], [r])).toBe(0); // not confirmed yet
  });
});
