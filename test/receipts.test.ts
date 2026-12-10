import { describe, expect, it, vi } from 'vitest';
import { toB64url } from '../src/lib/bytes';

const kv = new Map<string, unknown>();
const authors = new Set<string>();
vi.mock('../src/lib/db', () => ({
  kvGet: async (k: string, d: unknown) => (kv.has(k) ? kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void kv.set(k, v),
  db: async () => ({ getKeyFromIndex: async (_s: string, _i: string, au: string) => (authors.has(au) ? 'x' : undefined) }),
}));
const pair = async () => {
  const p = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { pk: toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', p.publicKey))), priv: p.privateKey };
};
const [A, B, C, D] = await Promise.all([pair(), pair(), pair(), pair()]);
let me = A;
vi.mock('../src/lib/identity', async () => {
  const real = await vi.importActual<typeof import('../src/lib/identity')>('../src/lib/identity');
  return {
    identity: async () => me,
    sign: async (d: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', me.priv, d as Uint8Array<ArrayBuffer>)),
    verify: real.verify,
  };
});
const R = await import('../src/lib/receipts');
const day = (s: string) => Date.parse(s + 'T12:00:00Z');
const NOW = day('2026-12-09');
const as = async (who: typeof A, subject: string, now = NOW) => ((me = who), R.makeReceipt(subject, now));

describe('iso week', () => {
  it('follows ISO 8601 at the year edges', () => {
    expect(R.isoWeek(day('2026-12-09'))).toBe('2026-W50');
    expect(R.isoWeek(day('2024-12-30'))).toBe('2025-W01');
    expect(R.isoWeek(day('2021-01-03'))).toBe('2020-W53');
    expect(R.isoWeek(day('2026-01-01'))).toBe('2026-W01');
    expect(R.isoWeek(day('2027-01-03'))).toBe('2026-W53');
  });
  it('counts whole weeks back, across years', () => {
    expect(R.weeksAgo('2026-W50', NOW)).toBe(0);
    expect(R.weeksAgo('2026-W49', NOW)).toBe(1);
    expect(R.weeksAgo('2025-W50', NOW)).toBe(52);
    expect(R.weeksAgo('2026-W51', NOW)).toBe(-1);
    expect(R.weeksAgo('bad', NOW)).toBe(Infinity);
  });
});

describe('receipts', () => {
  it('keeps the peer\'s receipt for me, only from that peer, about me, this week', async () => {
    kv.clear();
    expect(await R.acceptReceipt(await as(B, A.pk), C.pk, A.pk, NOW)).toBe(false); // not from the proven peer
    expect(await R.acceptReceipt(await as(B, C.pk), B.pk, A.pk, NOW)).toBe(false); // about someone else
    expect(await R.acceptReceipt(await as(B, A.pk, day('2026-11-01')), B.pk, A.pk, NOW)).toBe(false); // old
    expect(await R.acceptReceipt(await as(B, A.pk), B.pk, A.pk, NOW)).toBe(true);
    expect(await R.acceptReceipt(await as(B, A.pk), B.pk, A.pk, NOW)).toBe(false); // same week again
    expect(Object.keys(await R.loadMine())).toEqual([B.pk]);
  });
  it('refuses a changed receipt', async () => {
    const w = await as(B, A.pk);
    expect(await R.readReceipt([['m', 1, C.pk, A.pk, w[0][4]], w[1]], NOW)).toBeNull();
    expect(await R.readReceipt(w, NOW)).toMatchObject({ signer: B.pk, subject: A.pk, week: '2026-W50' });
  });
  it('my bundle carries the receipts about me', async () => {
    me = A;
    expect(await R.myBundle(NOW)).toEqual([A.pk, [expect.anything()]]);
  });
});

describe('bundles and who counts', () => {
  it('keeps a bundle only for authors held here, only receipts about its subject, one per signer', async () => {
    kv.clear();
    authors.clear();
    const b1 = await as(B, D.pk), b2 = await as(B, D.pk), c1 = await as(C, D.pk), x = await as(C, A.pk);
    expect(await R.applyBundles([[D.pk, [b1, c1]]], A.pk, NOW)).toBe(0); // no case of D here
    authors.add(D.pk);
    expect(await R.applyBundles([[D.pk, [b1, b2, c1, x]]], A.pk, NOW)).toBe(1);
    expect((await R.loadBundles())[D.pk].r).toHaveLength(2);
  });
  it('counts only signers I met or trust: a ring of strangers adds nothing', async () => {
    expect(await R.knownBy(D.pk, {}, A.pk, NOW)).toEqual({ known: [], attested: [] });
    const contacts = { [B.pk]: { name: '', trust: 0 as const, note: '', t: 1, met: 5 }, [C.pk]: { name: 'Ana', trust: 0 as const, note: '', t: 1 } };
    expect((await R.knownBy(D.pk, contacts, A.pk, NOW)).known).toEqual([B.pk]); // C only named: does not count
    expect(await R.knownBy(D.pk, contacts, A.pk, NOW, async (s) => s === C.pk)).toEqual({ known: [B.pk], attested: [C.pk] }); // C has a site attestation
    contacts[C.pk] = { ...contacts[C.pk], trust: 1 as never };
    expect((await R.knownBy(D.pk, contacts, A.pk, NOW)).known.sort()).toEqual([B.pk, C.pk].sort());
  });
  it('merges a backup\'s receipts about me, refusing ones about others', async () => {
    const mine = await as(B, A.pk);
    const other = await as(C, D.pk);
    const out = await R.mergeMine({}, { a: mine, b: other }, A.pk, NOW);
    expect(Object.keys(out)).toEqual([B.pk]);
  });
});
