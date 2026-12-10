import { describe, expect, it, vi } from 'vitest';
import { pack, unpack } from '../src/lib/codec';
import { toB64url } from '../src/lib/bytes';
import type { PetCase } from '../src/lib/types';

const kv = new Map<string, unknown>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  changed: () => {},
  db: async () => ({}),
  deleteCase: async () => {},
}));

// Two phones: "me" is whichever pair the mocked identity hands out.
const pair = async () => {
  const p = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { pk: toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', p.publicKey))), priv: p.privateKey };
};
const A = await pair();
const B = await pair();
let me = A;
vi.mock('../src/lib/identity', async () => {
  const real = await vi.importActual<typeof import('../src/lib/identity')>('../src/lib/identity');
  return {
    identity: async () => me,
    sign: async (d: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', me.priv, d as Uint8Array<ArrayBuffer>)),
    verify: real.verify,
  };
});

const { checkFile, checkProof, droppedKeys, makeProof, newNonce, pruneDropped, pruneSessions, signFile, summarize, MANY_NEW, SESSION_TTL } = await import('../src/lib/provenance');
const { fileBody } = await import('../src/lib/bundle');

describe('handshake proof', () => {
  it('proves the peer key over my nonce, addressed to me', async () => {
    const nA = newNonce();
    me = B;
    const ps = await makeProof(nA, A.pk); // B answers A's hello
    expect(await checkProof(ps, nA, B.pk, A.pk)).toBe(true);
  });
  it('refuses another nonce, a claimed key that did not sign, or a proof meant for someone else', async () => {
    const nA = newNonce();
    me = B;
    const ps = await makeProof(nA, A.pk);
    const C = await pair();
    expect(await checkProof(ps, newNonce(), B.pk, A.pk)).toBe(false); // replayed into another exchange
    expect(await checkProof(ps, nA, C.pk, A.pk)).toBe(false); // someone claiming to be C
    expect(await checkProof(ps, nA, B.pk, C.pk)).toBe(false); // B's proof for A, shown to C
    expect(await checkProof(ps, null, B.pk, A.pk)).toBe(false); // I sent no nonce (older flow)
    expect(await checkProof(new Uint8Array(10), nA, B.pk, A.pk)).toBe(false);
    expect(await checkProof(ps, nA, A.pk, A.pk)).toBe(false); // my own key as the peer
  });
});

describe('signed case files', () => {
  it('names the packer after a pack/unpack round trip, and nobody once altered', async () => {
    me = A;
    const data = { c: [[['c', 1, 'X', -34.705, -58.391, null], new Uint8Array([1, 2, 3]), 0, new Uint8Array([9]), null]], vt: [[['v', 1], new Uint8Array(64)]], f: ['X'] };
    const signed = { ...data, ...(await signFile(fileBody(data))) };
    const back = (await unpack(await pack(signed))) as typeof signed;
    expect(await checkFile(back.pk, back.ps, fileBody(back))).toBe(A.pk);
    const altered = { ...back, f: ['Y'] };
    expect(await checkFile(altered.pk, altered.ps, fileBody(altered))).toBeNull();
    expect(await checkFile(B.pk, back.ps, fileBody(back))).toBeNull(); // claims another packer
    expect(await checkFile(undefined, undefined, fileBody(back))).toBeNull(); // older app: unsigned
  });
});

const c = (id: string, au: string, s?: string, o: Partial<PetCase> = {}) =>
  ({ id, au, mine: 0, watch: 0, v: 1, exp: Date.now() + 1e9, ...(s ? { via: { s, p: null, k: 'anon' } } : {}), ...o }) as PetCase;

describe('summarize', () => {
  it('groups a session by author, flags new authors who brought many, skips mine and site posts', () => {
    const s = { s: 'S1', ids: [] as string[] };
    const cases = [
      ...Array.from({ length: MANY_NEW + 1 }, (_, i) => c(`N${i}`, 'new', 'S1')),
      c('K1', 'known', 'S1'),
      c('K0', 'known', 'S0'), // came before
      c('M1', 'me', 'S1'),
      c('mm:1', 'misionmascota.org', 'S1'),
      c('O1', 'other', 'S2'), // other session
    ];
    s.ids = cases.map((x) => x.id);
    const rows = summarize(s, cases, 'me');
    expect(rows.map((r) => r.au)).toEqual(['new', 'known']);
    expect(rows[0]).toMatchObject({ isNew: true, many: true });
    expect(rows[0].ids).toHaveLength(MANY_NEW + 1);
    expect(rows[1]).toMatchObject({ isNew: false, many: false, ids: ['K1'] });
  });
  it('ignores a case listed in the session that a later session took over', () => {
    expect(summarize({ s: 'S1', ids: ['X'] }, [c('X', 'a', 'S2')])).toEqual([]);
  });
});

describe('pruning', () => {
  it('keeps recent sessions with cases, newest first', () => {
    const now = Date.now();
    const list = [
      { s: 'old', t: now - SESSION_TTL - 1, p: null, k: 'anon' as const, how: '', ids: ['a'] },
      { s: 'empty', t: now, p: null, k: 'anon' as const, how: '', ids: [] },
      { s: 'x', t: now - 10, p: null, k: 'anon' as const, how: '', ids: ['b'] },
      { s: 'y', t: now, p: null, k: 'anon' as const, how: '', ids: ['c'] },
    ];
    expect(pruneSessions(list, now).map((x) => x.s)).toEqual(['y', 'x']);
  });
  it('forgets dropped cases once they would have expired, and lists them for the Bloom filter', () => {
    const now = Date.now();
    const d = pruneDropped({ A: { v: 2, exp: now + 1 }, B: { v: 1, exp: now - 1 } }, now);
    expect(Object.keys(d)).toEqual(['A']);
    expect(droppedKeys(d)).toEqual(['A@2']);
  });
});

describe('backup merge', async () => {
  const { mergeSessions, mergeDropped, mergeCarriers } = await import('../src/lib/provenance');
  it('joins sessions by id and ignores junk', () => {
    const now = Date.now();
    const mine = [{ s: 'a', t: now, p: null, k: 'anon' as const, how: 'QR', ids: ['1'] }];
    const out = mergeSessions(mine, [{ s: 'a', t: now, ids: ['2', 3] }, { s: 'b', t: now - 5, p: 'P', k: 'peer', how: 'x', ids: ['9'] }, { s: 'c' }, 'junk'], now);
    expect(out.map((x) => [x.s, x.ids])).toEqual([['a', ['1', '2']], ['b', ['9']]]);
    expect(out[1]).toMatchObject({ p: 'P', k: 'peer' });
  });
  it('keeps the higher version and later expiry of an undone case', () => {
    const now = Date.now();
    const out = mergeDropped({ X: { v: 1, exp: now + 10 } }, { X: { v: 3, exp: now + 5 }, Y: { v: 1, exp: now - 1 }, Z: { v: 'x' } }, now);
    expect(out).toEqual({ X: { v: 3, exp: now + 10 } });
  });
  it('never doubles carrier counts when restoring on the same phone', () => {
    expect(mergeCarriers({ P: { n: 5, x: 1 } }, { P: { n: 5, x: 2 }, Q: { n: 1, x: 0 }, R: { n: -1, x: 0 } })).toEqual({ P: { n: 5, x: 2 }, Q: { n: 1, x: 0 } });
  });
});
